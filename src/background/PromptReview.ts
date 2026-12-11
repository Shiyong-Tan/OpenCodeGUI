import { createHash } from 'crypto';
import { BackendOperationError } from '../transport/protocol/BackendContract';
import type { ProtocolBinding } from '../transport/protocol/ProtocolConnectionOwner';
import { internalTaskPrompt, taskFromInput } from '../association/ReplyMetadata';
import { reviewTask } from './PromptWatchdog';
export interface ReviewScope {sessionId:string;rootId:string}
export const reviewId=(scope:ReviewScope,attempt:number)=>'msg_ui_review_'+createHash('sha256').update(JSON.stringify([scope.sessionId,scope.rootId,attempt])).digest('hex').slice(0,32);
/** Read-only eligibility checks precede one idempotent native admission. */
export class PromptReview {
    constructor(private readonly host:{binding():ProtocolBinding|undefined;eligible(scope:ReviewScope):boolean;
        visible(scope:ReviewScope):Promise<boolean>;healthy(scope:ReviewScope):Promise<boolean>;children(scope:ReviewScope):string[];
        register(scope:ReviewScope,id:string):()=>void;foreground(scope:ReviewScope):boolean;mutate<T>(work:()=>Promise<T>):Promise<T>}){}
    async run(scope:ReviewScope):Promise<'sent'|'unknown'|'wait'|'terminal'>{
        const binding=this.host.binding(),api=binding?.native;
        if(!api||!binding?.isCurrent()||!this.host.eligible(scope)||!await this.host.visible(scope))return 'terminal';
        const current=()=>binding===this.host.binding()&&binding.isCurrent()&&this.host.eligible(scope);
        const root=await api.sessions.message(scope.sessionId,scope.rootId);
        const task=taskFromInput(typeof root.native.text==='string'?root.native.text:'',root.native.metadata);
        if(root.kind!=='user'||root.sessionId!==scope.sessionId||task?.taskId!==scope.rootId||task.sessionId!==scope.sessionId)return 'wait';
        const ids=[reviewId(scope,1),reviewId(scope,2)],inbox=await api.sessions.inbox(scope.sessionId);
        if(inbox.some(item=>ids.includes(item.id)))return 'wait';
        const children=this.host.children(scope).slice(0,128);
        for(const id of [scope.sessionId,...children]){
            if((await api.interactions.permissions(id)).length||(await api.interactions.forms(id)).some(f=>!f.state||f.state.status==='pending'))return 'wait';
        }
        if(await this.host.healthy(scope))return 'wait';
        let attempt=0;
        for(let i=0;i<ids.length;i++)try{
            const old=await api.sessions.message(scope.sessionId,ids[i]);
            if(reviewTask(old.id,scope.sessionId,old.native.metadata)?.taskId!==scope.rootId)return 'terminal';
        }catch(error){if(error instanceof BackendOperationError&&error.status===404){attempt=i+1;break;}throw error;}
        if(!attempt)return 'terminal'; // Durable native receipts preserve the two-check limit across reload.
        const id=ids[attempt-1];
        return this.host.mutate(async()=>{
            if(!await this.host.visible(scope)||!current())return 'terminal';
            const undo=this.host.register(scope,id),prompt=internalTaskPrompt('Internal status review: inspect ONLY this original task and its existing child reports/results. Explain its current state and any blocker; provide a final summary if it is finished. Do not redispatch, restart, repeat calculations, change files, bypass permission requests or interrupt unrelated tasks. Preserve the original task ID. This is a read-only status check, not new work.',scope.sessionId,scope.rootId);
            try{await api.sessions.admit(scope.sessionId,{id,...prompt,metadata:{...prompt.metadata,ocUiReview:{id,attempt}},delivery:this.host.foreground(scope)?'steer':'queue'});}
            catch(error){if(error instanceof BackendOperationError&&error.reason==='ambiguous')return 'unknown';undo();throw error;}
            return current()?'sent':'unknown';
        });
    }
}
