interface Message {id:string;role?:string;text?:string;meta?:Record<string,unknown>}
interface Phase {id:string;text:string}
interface RecordView {phases:Phase[];statusBoundary:boolean;closed:boolean}
/** Window-local presentation, keyed by proven session/message and backend generation IDs. */
export class TemporaryHistory {
    private readonly records=new Map<string,RecordView>();
    private key(sessionId:string,id:string){return JSON.stringify([sessionId,id]);}
    record(sessionId:string,id:string,phaseId:string,text:unknown){
        if(!sessionId||!id||!phaseId||typeof text!=='string'||!text.trim()||text==='Thinking...')return;
        const key=this.key(sessionId,id);let r=this.records.get(key);
        if(r?.closed)return;if(!r){r={phases:[],statusBoundary:false,closed:false};this.records.set(key,r);}
        const last=r.phases.at(-1);
        if(last?.id===phaseId&&last.text===text)return;
        if(last?.id===phaseId&&(!r.statusBoundary||text===last.text||text.startsWith(last.text)))last.text=text;
        else r.phases.push({id:phaseId,text});
        r.statusBoundary=false;
        while(this.records.size>256)this.records.delete(this.records.keys().next().value!);
    }
    status(sessionId:string,id:string){const r=this.records.get(this.key(sessionId,id));if(r&&!r.closed)r.statusBoundary=true;}
    finish(sessionId:string,id:string){if(!sessionId||!id)return;this.records.set(this.key(sessionId,id),{phases:[],statusBoundary:false,closed:true});while(this.records.size>256)this.records.delete(this.records.keys().next().value!);}
    rekey(sessionId:string,oldId:string,newId:string){const old=this.key(sessionId,oldId),next=this.key(sessionId,newId),r=this.records.get(old);if(!r||old===next)return;
        const existing=this.records.get(next);if(!existing||r.closed)this.records.set(next,r);this.records.delete(old);
    }
    project<T extends Message>(sessionId:string,message:T,keep:boolean):T {
        if(message.role!=='assistant'||message.meta?.isThinking!==true||message.meta?.formalAnswerDisplay===true)return message;
        const r=this.records.get(this.key(sessionId,message.meta?.backgroundDisplay?'background:'+message.id:message.id));if(!r||r.closed||!r.phases.length)return message;
        const text=keep?r.phases.map(p=>p.text).join('\n\n'):r.phases.at(-1)!.text;
        return {...message,text,meta:{...message.meta,currentSegment:text,textSegments:[]}};
    }
}
