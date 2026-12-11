import { backgroundKey, parseBackgroundScope, supersedesBackgroundRound, type BackgroundRound, type BackgroundScope } from './BackgroundProtocol';

interface Delivery { round:BackgroundRound; attempts:number; timer?:ReturnType<typeof setTimeout>; reason:string }
interface Host {
    send(round:BackgroundRound):void;
    failed(scope:BackgroundScope):void;
    log(line:string):void;
}
/** Bounded delivery of already-persisted receipts. Never reads native history or writes a snapshot. */
export class BackgroundProjectionDelivery {
    private readonly pending=new Map<string,Delivery>();
    private disposed=false;
    constructor(private readonly host:Host){}
    publish(round:BackgroundRound):void {
        if(this.disposed)return;
        const key=backgroundKey(round),old=this.pending.get(key);
        if(old?.round.version===round.version)return;
        if(old&&!supersedesBackgroundRound(old.round,round))return;
        if(old?.timer)clearTimeout(old.timer);
        if(!['complete','failed'].includes(round.phase)){this.pending.delete(key);this.host.send(round);return;}
        if(!old&&this.pending.size>=32){this.host.log(`EXT: background.projection.failed | sessionId=${round.sessionId} | anchorId=${round.anchorId} | reason=capacity`);return;}
        const delivery:Delivery={round,attempts:0,reason:'ack-timeout'};
        this.pending.set(key,delivery);this.send(key,delivery);
    }
    acknowledge(value:unknown):void {
        try{
            const ack=value as BackgroundScope&{version?:unknown;replyId?:unknown;accepted?:unknown;reason?:unknown};
            const scope=parseBackgroundScope(ack),key=backgroundKey(scope),entry=this.pending.get(key);
            if(!entry||entry.round.rootId!==scope.rootId||entry.round.version!==ack.version||entry.round.replyId!==ack.replyId)return;
            if(ack.accepted===true){if(entry.timer)clearTimeout(entry.timer);this.pending.delete(key);return;}
            entry.reason=typeof ack.reason==='string'&&/^[a-z-]{1,64}$/.test(ack.reason)?ack.reason:'projection-rejected';
        }catch{/* Malformed or stale acknowledgments cannot retire another delivery. */}
    }
    private send(key:string,entry:Delivery):void {
        if(this.disposed||this.pending.get(key)!==entry)return;
        if(entry.attempts>=3){
            this.pending.delete(key);
            this.host.log(`EXT: background.projection.failed | sessionId=${entry.round.sessionId} | anchorId=${entry.round.anchorId} | replyId=${entry.round.replyId} | reason=${entry.reason} | attempts=${entry.attempts}`);
            this.host.failed(entry.round);return;
        }
        entry.attempts++;
        entry.timer=setTimeout(()=>this.send(key,entry),1500);entry.timer.unref?.();
        try{this.host.send(entry.round);}catch{entry.reason='post-failed';}
    }
    dispose():void {this.disposed=true;for(const entry of this.pending.values())if(entry.timer)clearTimeout(entry.timer);this.pending.clear();}
}
