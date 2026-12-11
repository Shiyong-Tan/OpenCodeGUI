import { replyTask, type ReplyTask } from '../association/ReplyMetadata';
/** GUI-authored internal inputs have durable scope and an idempotent operation ID. */
export function reviewTask(id:string,sessionId:string,metadata:unknown):ReplyTask|undefined {
    const m=metadata as {ocUiTask?:unknown;ocUiReview?:{id?:unknown;attempt?:unknown}}|undefined;
    const task=replyTask(m?.ocUiTask),review=m?.ocUiReview;
    if(task?.sessionId===sessionId&&/^msg_ui_review_[a-f0-9]{32}$/.test(id)&&review?.id===id&&(review.attempt===1||review.attempt===2))return task;
}
interface Scope {sessionId:string;rootId:string}
interface Entry extends Scope {key?:string;at:number;checks:number}
/** One local liveness owner; polling and progress tracking never invoke a model. */
export class PromptWatchdog {
    private readonly entries=new Map<string,Entry>();
    private readonly pending=new Set<string>();
    private timer:ReturnType<typeof setTimeout>|undefined;
    private epoch=0;private disposed=false;
    constructor(private readonly host:{review(scope:Scope):Promise<'sent'|'unknown'|'wait'|'terminal'>;log(message:string):void;now?:()=>number}){}
    private now(){return this.host.now?.()??Date.now();}
    private key(s:Scope){return s.sessionId+':'+s.rootId;}
    watch(scope:Scope){if(this.disposed)return;const key=this.key(scope);if(!this.entries.has(key))this.entries.set(key,{...scope,at:this.now(),checks:0});while(this.entries.size>128)this.entries.delete(this.entries.keys().next().value!);this.schedule();}
    progress(scope:Scope,key?:string){const e=this.entries.get(this.key(scope));if(e&&(key===undefined||e.key!==key)){e.at=this.now();e.key=key;}}
    stop(scope:Scope){this.entries.delete(this.key(scope));}
    private schedule(){if(!this.disposed&&!this.timer&&this.entries.size){this.timer=setTimeout(()=>{this.timer=undefined;void this.tick().finally(()=>this.schedule());},10000);this.timer.unref?.();}}
    async tick(){const epoch=this.epoch;await Promise.allSettled([...this.entries].map(async([key,e])=>{
        if(this.disposed||this.pending.has(key)||e.checks>=2||this.now()-e.at<300000)return;
        this.pending.add(key);try{
            const outcome=await this.host.review(e);if(this.disposed||epoch!==this.epoch||this.entries.get(key)!==e)return;
            if(outcome==='terminal')this.entries.delete(key);
            else{e.at=this.now();if(outcome==='sent'||outcome==='unknown')e.checks++;}
            this.host.log(`EXT: prompt.watchdog | sessionId=${e.sessionId} | rootId=${e.rootId} | outcome=${outcome} | checks=${e.checks}`);
        }catch{if(epoch===this.epoch&&this.entries.get(key)===e)e.at=this.now();}
        finally{this.pending.delete(key);}
    }));}
    clear(){this.epoch++;this.entries.clear();if(this.timer)clearTimeout(this.timer);this.timer=undefined;}
    dispose(){this.disposed=true;this.clear();}
}
