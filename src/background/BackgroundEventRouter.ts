import type { BackendEvent } from '../transport/protocol/V2EventAdapter';
import type { BackendMessage } from '../transport/protocol/BackendContract';
interface Owner { rootId?:string; background:boolean; inputId:string; notification?:boolean }
/** Routes native notification executions without borrowing the foreground prompt's identity. */
export class BackgroundEventRouter {
    private epoch=0;
    private readonly inputs=new Map<string,Owner>();
    private readonly messages=new Map<string,Owner>();
    constructor(private readonly host:{
        message(sessionId:string,id:string):Promise<BackendMessage>;
        reportRoot(sessionId:string,childId:string):string|undefined;
        messageRoot(sessionId:string,id:string):string|undefined;
        foregroundRoot(sessionId:string):string|undefined;
        alertRoot?(sessionId:string,id:string):Promise<string|undefined>;
        inputRoot?(sessionId:string,id:string):Promise<string|undefined>;
        assistantRoot?(sessionId:string,id:string):Promise<string|undefined>;
    }){}
    private background(session:string,owner:Owner){return owner.rootId?owner.rootId!==this.host.foregroundRoot(session):owner.background;}
    async accepts(event:BackendEvent):Promise<boolean>{
        const session=event.sessionId;if(!session)return true;
        if(event.type==='session.inbox.delivered'){
            const id=event.payload.inboxID;if(typeof id!=='string')return true;
            const epoch=this.epoch,record=await this.host.message(session,id);if(epoch!==this.epoch)return false;
            const meta=record.native.metadata as Record<string,unknown>|undefined;
            const alert=record.kind==='synthetic'&&meta?.source==='supervisor';
            const report=record.kind==='synthetic'&&meta?.source==='subagent';
            const root=record.kind==='user'?(this.host.messageRoot(session,id)||record.id):alert?await this.host.alertRoot?.(session,id):report&&typeof meta?.childID==='string'?(this.host.messageRoot(session,id)||await this.host.inputRoot?.(session,id)||this.host.reportRoot(session,meta.childID)):undefined;
            if(epoch!==this.epoch)return false;
            const owner={rootId:root,background:(alert||report)&&!root,inputId:id,notification:alert||report};
            this.inputs.set(session,owner);this.bound(this.inputs,128);return record.kind==='user'&&root===record.id||!this.background(session,owner);
        }
        if(event.assistantMessageId){
            const key=session+':'+event.assistantMessageId;
            let owner=this.messages.get(key);
            if(!owner&&this.inputs.get(session)?.notification&&this.host.assistantRoot){
                const epoch=this.epoch;
                const resolved=await this.host.assistantRoot(session,event.assistantMessageId);
                if(epoch!==this.epoch)return false;
                owner={rootId:resolved,background:!resolved,inputId:this.inputs.get(session)!.inputId};
                this.messages.set(key,owner);this.bound(this.messages,4096);
            }
            const root=this.host.messageRoot(session,event.assistantMessageId);
            // A late tool event after reload cannot acquire the latest input's
            // identity merely because its original step has not been observed.
            if(!owner&&!root&&event.category==='tool')return false;
            if(!owner||root&&root!==owner.rootId){
                owner=root?{rootId:root,background:root!==this.host.foregroundRoot(session),inputId:''}:this.inputs.get(session);
                if(owner){this.messages.set(key,owner);this.bound(this.messages,4096);}
            }
            if(owner&&this.background(session,owner)&&['text','reasoning','step','tool'].includes(event.category))return false;
        }
        if(event.category==='execution'&&this.isBackgroundExecution(session))return false;
        return true;
    }
    isBackgroundExecution(session:string):boolean{const owner=this.inputs.get(session);return !!owner&&this.background(session,owner);}
    messageRoot(session:string,id:string){return this.host.messageRoot(session,id)||this.messages.get(session+':'+id)?.rootId;}
    clear(){this.epoch++;this.inputs.clear();this.messages.clear();}
    private bound<T>(map:Map<string,T>,limit:number){while(map.size>limit)map.delete(map.keys().next().value!);}
}
