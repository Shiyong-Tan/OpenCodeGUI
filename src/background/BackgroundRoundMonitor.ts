import { backgroundKey, sameBackgroundScope, parseBackgroundScope, parseBackgroundRound, type BackgroundScope, type BackgroundRound } from './BackgroundProtocol';
export type BackgroundSettlement = BackgroundScope & {replyId?:string};
interface Checkpoint {
    scope:BackgroundScope; version?:string; pending:boolean; notified?:string; observed?:boolean; anchorVerified?:boolean;
    settlement?:{replyId?:string};
}
export interface BackgroundMonitorHost {
    read(scopes:BackgroundScope[],canonicalAnchors?:ReadonlyMap<string,string>):Promise<BackgroundRound[]>;
    isFinal?(scope:BackgroundScope):Promise<boolean>;
    publish(round:BackgroundRound):Promise<boolean|'unread'|'retry'>;
    load():unknown; save(value:Checkpoint[]):Promise<void>;
    notify(round:BackgroundRound):void;
    settle?(round:BackgroundSettlement):Promise<boolean>;
    settleScope?(scope:BackgroundSettlement):Promise<boolean>;
    log(message:string):void;
}
/** Delivery and file settlement have separate mailboxes. Neither owns the composer. */
export class BackgroundRoundMonitor {
    private readonly entries=new Map<string,Checkpoint>();
    private readonly retryAfter=new Map<string,number>();
    // Limit concurrent work, never the number of durable ownership records.
    private readonly deliveries=new Set<string>();
    private readonly lastPoll=new WeakMap<Checkpoint,number>();
    private readonly foreground=new WeakSet<Checkpoint>();
    private pollSequence=0;
    private timer:ReturnType<typeof setTimeout>|undefined;
    private saveTail:Promise<void>=Promise.resolve();
    private readonly errors=new Map<string,string>();
    private readonly blocked=new Map<string,string>();
    private disposed=false;
    constructor(private readonly host:BackgroundMonitorHost){
        const stored=host.load();if(Array.isArray(stored))for(const v of stored)try{
            const scope=parseBackgroundScope(v.scope);
            const settlement=v.settlement?{replyId:v.settlement.replyId===undefined?undefined:parseBackgroundScope({...scope,waitingReplyId:v.settlement.replyId}).waitingReplyId}:undefined;
            this.entries.set(backgroundKey(scope),{scope,pending:v.pending===true,notified:typeof v.notified==='string'?v.notified:undefined,
                observed:v.observed===true||typeof v.version==='string'&&/^[a-f0-9]{64}$/.test(v.version),anchorVerified:v.anchorVerified===true||v.pending===true,settlement});
        }catch{/* Checkpoints are routing hints, not native ownership proof. */}
        if(this.entries.size)this.schedule();
    }
    async track(scope:BackgroundScope,pending=true,observation?:BackgroundRound):Promise<void>{
        scope=parseBackgroundScope(scope);const key=backgroundKey(scope),previous=this.entries.get(key);
        if(previous){
            if(!sameBackgroundScope(previous.scope,scope))throw Error('Background anchor already belongs to another prompt');
            if(!observation||!previous.settlement?.replyId||observation.replyId===previous.settlement.replyId)return;
            const next=parseBackgroundRound(observation),oldPosition=next.orderedIds.indexOf(previous.settlement.replyId);
            if(!sameBackgroundScope(next,scope)||oldPosition<0||next.orderedIds.indexOf(next.replyId)<=oldPosition)return;
            // A later, verified summary supersedes a missing-summary settlement.
            // Replace the checkpoint so an old in-flight settlement cannot retire it.
        }
        const entry={scope,pending,anchorVerified:pending||previous?.anchorVerified};
        if(pending&&!observation)this.foreground.add(entry);
        this.entries.set(key,entry);
        try{await this.persist();}finally{this.schedule(0);}
    }
    /** Only after the snapshot and the collected change record agree on the terminal reply. */
    async retireSettled(value:BackgroundRound):Promise<void>{
        const round=parseBackgroundRound(value),key=backgroundKey(round),entry=this.entries.get(key);
        if(!entry||!sameBackgroundScope(entry.scope,round)||entry.settlement||round.completionNotice||
            !['complete','failed'].includes(round.phase)||round.children.length||entry.version&&entry.version!==round.version)return;
        const waiting=entry.scope.waitingReplyId;
        if(waiting&&(round.orderedIds.indexOf(waiting)<0||round.orderedIds.indexOf(waiting)>=round.orderedIds.indexOf(round.replyId)))return;
        this.entries.delete(key);this.retryAfter.delete(key);this.blocked.delete(key);this.errors.delete(key);
        await this.persist();
    }
    hasSession(sessionId:string){return [...this.entries.values()].some(e=>e.scope.sessionId===sessionId);}
    private schedule(delay=3000){if(this.disposed||this.timer)return;this.timer=setTimeout(()=>{this.timer=undefined;void this.tick();},delay);this.timer.unref?.();}
    async tick():Promise<void>{
        if(this.disposed)return;
        const jobs:Promise<void>[]=[];
        // A slow or oversized history must not own the session's delivery slot.
        // First poll newly handed-off prompts promptly. Rotate all other
        // checkpoints in least-recently-polled order, including after reload.
        const priority=(entry:Checkpoint)=>this.lastPoll.get(entry)??(this.foreground.has(entry)?-1:0);
        const candidates=[...this.entries].sort((a,b)=>priority(a[1])-priority(b[1]));
        for(const [key,entry] of candidates){
            if(this.deliveries.size>=32)break;
            // Leave four slots available when slow historical reads overlap ticks.
            if(this.deliveries.size>=28&&!this.foreground.has(entry))continue;
            if(this.deliveries.has(key)||(this.retryAfter.get(key)??0)>Date.now())continue;
            this.lastPoll.set(entry,++this.pollSequence);
            this.deliveries.add(key);
            jobs.push(this.deliver(entry).then(round=>this.settleEntry(entry,round)).finally(()=>{
                this.deliveries.delete(key);
                if(!this.entries.has(key))this.retryAfter.delete(key);
                if(this.entries.size)this.schedule();
            }));
        }
        if(this.entries.size)this.schedule();
        await Promise.allSettled(jobs);
    }
    private async deliver(entry:Checkpoint):Promise<BackgroundRound|undefined>{
        let published:BackgroundRound|undefined;
        if(entry.settlement||this.disposed)return published;
        const {sessionId,anchorId,rootId}=entry.scope,key=backgroundKey(entry.scope);
        try{
            const anchors=new Map<string,string>();
            if(entry.anchorVerified)anchors.set(anchorId,rootId);
            const rounds=await this.host.read([entry.scope],anchors);
            if(this.disposed||this.entries.get(key)!==entry)return published;
            this.errors.delete(key);
            this.retryAfter.delete(key);
            const round=rounds.find(r=>sameBackgroundScope(r,entry.scope));
            try{
                if(!round){
                    if(entry.observed||entry.pending&&!await this.host.isFinal?.(entry.scope)){this.defer(key,sessionId,entry.observed?'previously-observed-round-missing':'pending-round-not-yet-proven');return published;}
                    entry.settlement={};await this.persist();return published;
                }
                const complete=round.phase==='complete'||round.phase==='failed';let unread=false;
                if(entry.version!==round.version){
                    const accepted=await this.host.publish(round);unread=accepted==='unread';
                    if(accepted==='retry'){entry.observed=true;this.defer(key,sessionId,'snapshot-publication-deferred');await this.persist();return published;}
                    if(!accepted){this.entries.delete(key);await this.persist();return published;}
                    this.blocked.delete(key);entry.observed=true;entry.anchorVerified=true;
                    if(this.disposed)return published;
                    this.host.log(`EXT: background.round | sessionId=${sessionId} | anchorId=${round.anchorId} | replyId=${round.replyId} | phase=${round.phase}`);
                    entry.version=round.version;
                }
                if(complete){
                    // This checkpoint is written only AFTER snapshot acceptance.
                    // It cannot reopen delivery or depend on a later native read.
                    entry.settlement={replyId:round.replyId};published=round;
                    if(round.replyId!==round.anchorId&&(entry.pending||unread)&&entry.notified!==round.version){entry.notified=round.version;await this.persist();if(!this.disposed)this.host.notify(round);}
                }else{entry.pending=true;if(round.children.length&&round.replySealed)entry.scope={...entry.scope,waitingReplyId:round.replyId};}
                this.errors.delete('delivery:'+key);
            }catch(error){this.entryFailure(key,sessionId,'delivery',error);}
            await this.persist();
        }catch(error){
            const value=String(error);
            // Keep the checkpoint for recovery, without fetching thousands of
            // records again on every 3-second tick.
            if(/Background (transcript|retained proof) bound/.test(value))this.retryAfter.set(key,Date.now()+300_000);
            if(this.errors.get(key)!==value){
                this.errors.set(key,value);
                this.host.log(`EXT: background.read.failed | sessionId=${sessionId} | rootId=${rootId} | error=${value}`);
            }
        }
        return published;
    }
    private async settleEntry(entry:Checkpoint,round?:BackgroundRound):Promise<void>{
        const key=backgroundKey(entry.scope),sessionId=entry.scope.sessionId;
        if(this.disposed||!entry.settlement||this.entries.get(key)!==entry)return;
        try{
            const checkpoint={...entry.scope,...entry.settlement};
            if(round)await this.host.settle?.(round);
            else if(this.host.settleScope)await this.host.settleScope(checkpoint);
            else await this.host.settle?.(checkpoint);
            this.errors.delete('settlement:'+key);
        }catch(error){this.entryFailure(key,sessionId,'settlement',error);}
        if(this.disposed)return;
        if(this.entries.get(key)===entry){this.entries.delete(key);this.blocked.delete(key);}
        await this.persist();
    }
    private persist(){const value=[...this.entries.values()].map(e=>({...e,scope:{...e.scope}}));const write=this.saveTail.catch(()=>undefined).then(()=>this.host.save(value));this.saveTail=write;return write;}
    private defer(key:string,sessionId:string,reason:string){if(this.blocked.get(key)===reason)return;this.blocked.set(key,reason);this.host.log(`EXT: background.delivery.deferred | sessionId=${sessionId} | scope=${key} | reason=${reason}`);}
    private entryFailure(key:string,sessionId:string,stage:string,error:unknown){const id=stage+':'+key,value=String(error);if(this.errors.get(id)===value)return;this.errors.set(id,value);this.host.log(`EXT: background.entry.failed | sessionId=${sessionId} | scope=${key} | stage=${stage} | error=${value}`);}
    dispose(){this.disposed=true;if(this.timer)clearTimeout(this.timer);this.timer=undefined;}
}
