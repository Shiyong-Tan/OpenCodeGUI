import { backgroundKey, parseBackgroundScope, type BackgroundScope, type BackgroundRound } from './BackgroundProtocol';
interface Checkpoint { scope:BackgroundScope; version?:string; pending:boolean; notified?:string; observed?:boolean; anchorVerified?:boolean }
export interface BackgroundMonitorHost {
    read(scopes:BackgroundScope[],canonicalAnchors?:ReadonlyMap<string,string>):Promise<BackgroundRound[]>;
    isFinal?(scope:BackgroundScope):Promise<boolean>;
    publish(round:BackgroundRound):Promise<boolean|'unread'|'retry'>;
    load():unknown; save(value:Checkpoint[]):Promise<void>;
    notify(round:BackgroundRound):void;
    settle?(round:BackgroundRound):Promise<boolean>;
    settleScope?(scope:BackgroundScope):Promise<boolean>;
    log(message:string):void;
}
/** Workspace-scoped read monitor. Independent of composer and foreground turn ownership. */
export class BackgroundRoundMonitor {
    private readonly entries=new Map<string,Checkpoint>();
    private timer:ReturnType<typeof setTimeout>|undefined;
    private saveTail:Promise<void>=Promise.resolve();
    private readonly errors=new Map<string,string>();
    private readonly blocked=new Map<string,string>();
    private running=false;private disposed=false;
    constructor(private readonly host:BackgroundMonitorHost){
        const stored=host.load();if(Array.isArray(stored))for(const v of stored.slice(-32))try{
            const scope=parseBackgroundScope(v.scope);this.entries.set(backgroundKey(scope),{scope,pending:v.pending===true,notified:typeof v.notified==='string'?v.notified:undefined,
                observed:v.observed===true||typeof v.version==='string'&&/^[a-f0-9]{64}$/.test(v.version),anchorVerified:v.anchorVerified===true||v.pending===true});
        }catch{/* Restore routing hints only; reads must re-prove native ownership. */}
        if(this.entries.size)this.schedule();
    }
    async track(scope:BackgroundScope,pending=true):Promise<void>{
        scope=parseBackgroundScope(scope);const key=backgroundKey(scope);
        if(this.entries.has(key))return;
        if(this.entries.size>=32){this.host.log('EXT: background.track.blocked | reason=capacity');return;}
        this.entries.set(key,{scope,pending,anchorVerified:pending});try{await this.persist();}finally{this.schedule(0);}
    }
    hasSession(sessionId:string){return [...this.entries.values()].some(e=>e.scope.sessionId===sessionId);}
    private schedule(delay=3000){if(this.disposed||this.timer)return;this.timer=setTimeout(()=>{this.timer=undefined;void this.tick();},delay);this.timer.unref?.();}
    async tick():Promise<void>{
        if(this.running||this.disposed)return;this.running=true;
        try{
            const sessions=[...new Set([...this.entries.values()].map(e=>e.scope.sessionId))];
            for(const sessionId of sessions){
                if(this.disposed)return;
                const entries=[...this.entries.values()].filter(e=>e.scope.sessionId===sessionId);
                try{
                    const anchors=new Map(entries.filter(e=>e.anchorVerified).map(e=>[e.scope.anchorId,e.scope.rootId]));
                    const rounds=await this.host.read(entries.map(e=>e.scope),anchors);if(this.disposed)return;this.errors.delete(sessionId);
                    const settlements:Array<{entry:Checkpoint;round?:BackgroundRound}>=[];
                    for(const entry of entries){
                        const key=backgroundKey(entry.scope),round=rounds.find(r=>backgroundKey(r)===key);
                        try{
                        if(!round){
                            if(entry.observed||entry.pending&&!await this.host.isFinal?.(entry.scope)){this.defer(key,sessionId,entry.observed?'previously-observed-round-missing':'pending-round-not-yet-proven');continue;}
                            settlements.push({entry});continue;
                        }
                        const complete=round.phase==='complete'||round.phase==='failed';
                        let unread=false;
                        if(entry.version!==round.version){
                            const published=await this.host.publish(round);unread=published==='unread';
                            if(published==='retry'){entry.observed=true;this.defer(key,sessionId,'snapshot-publication-deferred');continue;}
                            if(!published) {this.entries.delete(key);continue;}
                            this.blocked.delete(key);entry.observed=true;entry.anchorVerified=true;
                            if(this.disposed)return;
                            this.host.log(`EXT: background.round | sessionId=${sessionId} | anchorId=${round.anchorId} | replyId=${round.replyId} | phase=${round.phase}`);
                            entry.version=round.version;
                        }
                        if(complete){
                            // Rendering can finish immediately; file provenance may
                            // need to wait until other workspace writers are idle.
                            // A follow-up-only bubble closes with its original sealed
                            // reply; only the result-owning bubble announces new output.
                            if(round.replyId!==round.anchorId&&(entry.pending||unread)&&entry.notified!==round.version){entry.notified=round.version;await this.persist();if(!this.disposed)this.host.notify(round);}
                            settlements.push({entry,round});
                        }else {entry.pending=true;if(round.children.length&&round.replySealed)entry.scope={...entry.scope,waitingReplyId:round.replyId};}
                        this.errors.delete('delivery:'+key);
                        }catch(error){this.entryFailure(key,sessionId,'delivery',error);}
                    }
                    // Publish EVERY task result before any Git/diff settlement.
                    // One old task's file failure must not suppress newer finals.
                    await this.persist();
                    for(const {entry,round} of settlements){
                        if(this.disposed)return;const key=backgroundKey(entry.scope);
                        try{
                            const done=round?(!this.host.settle||await this.host.settle(round)):(!this.host.settleScope||await this.host.settleScope(entry.scope));
                            if(done){this.entries.delete(key);this.blocked.delete(key);}
                            this.errors.delete('settlement:'+key);
                        }catch(error){this.entryFailure(key,sessionId,'settlement',error);}
                    }
                    await this.persist();
                }catch(e){const error=String(e);if(this.errors.get(sessionId)!==error){this.errors.set(sessionId,error);this.host.log(`EXT: background.read.failed | sessionId=${sessionId} | error=${error}`);}}
            }
        }finally{this.running=false;if(this.entries.size)this.schedule();}
    }
    private persist(){const value=[...this.entries.values()].map(e=>({...e,scope:{...e.scope}}));const write=this.saveTail.catch(()=>undefined).then(()=>this.host.save(value));this.saveTail=write;return write;}
    private defer(key:string,sessionId:string,reason:string){if(this.blocked.get(key)===reason)return;this.blocked.set(key,reason);this.host.log(`EXT: background.delivery.deferred | sessionId=${sessionId} | scope=${key} | reason=${reason}`);}
    private entryFailure(key:string,sessionId:string,stage:string,error:unknown){const id=stage+':'+key,value=String(error);if(this.errors.get(id)===value)return;this.errors.set(id,value);this.host.log(`EXT: background.entry.failed | sessionId=${sessionId} | scope=${key} | stage=${stage} | error=${value}`);}
    dispose(){this.disposed=true;if(this.timer)clearTimeout(this.timer);this.timer=undefined;}
}
