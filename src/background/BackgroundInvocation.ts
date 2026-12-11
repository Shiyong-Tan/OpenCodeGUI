import type { BackendMessage, BackendTool } from '../transport/protocol/BackendContract';
import { reviewTask } from './PromptWatchdog';

export function completedLegacyChild(tool:BackendTool):string|undefined{
    const state=tool.native?.state as Record<string,unknown>|undefined;
    if(tool.name!=='supervisor_dispatch'||tool.status!=='completed'||!Array.isArray(state?.content))return;
    for(const part of state.content)if(part?.type==='text'&&typeof part.text==='string')try{
        const result=JSON.parse(part.text);
        if(result?.event==='completed'&&result.phase==='terminal'&&typeof result.childSessionId==='string'&&/^ses_[\w-]{1,252}$/.test(result.childSessionId))return result.childSessionId;
    }catch{/* Only a structured terminal dispatch is completion evidence. */}
}

export function backgroundChild(tool:BackendTool):string|undefined {
    if(completedLegacyChild(tool))return;
    const state=tool.native?.state as Record<string,unknown>|undefined;
    const meta=state?.metadata as Record<string,unknown>|undefined;
    // Requested reuse is not dispatch evidence: validation can reject the call
    // before the native executor runs. Retain even error results when they do
    // contain a confirmed child, rather than assuming every error means stopped.
    let child=tool.name==='subagent'?meta?.sessionID:undefined;
    if(tool.name==='supervisor_dispatch'&&Array.isArray(state?.content))for(const part of state.content){
        if(part?.type==='text'&&typeof part.text==='string')try{child=JSON.parse(part.text).childSessionId;}catch{/* Only structured child identity counts. */}
    }
    return typeof child==='string'&&/^ses_[\w-]{1,252}$/.test(child)?child:undefined;
}
export function explicitBackgroundFollowup(tool:BackendTool,child:string):boolean {
    const state=tool.native?.state as Record<string,unknown>|undefined;
    return tool.name==='subagent'&&(state?.input as Record<string,unknown>|undefined)?.sessionID===child&&
        (state?.metadata as Record<string,unknown>|undefined)?.sessionID===child;
}
/** A confirmed follow-up joins pending work; it does not acquire the child's result owner. */
export function retainsBackgroundInvocation(tool:BackendTool,previous:{rootId?:string;pending:boolean}|undefined,child:string):boolean {
    return !!previous?.rootId&&previous.pending&&explicitBackgroundFollowup(tool,child);
}
/** A native continuation's source may precede the earliest requested user turn. */
export function backgroundPrefixProven(records:readonly BackendMessage[], fromIndex=0):boolean {
    const known=new Set<string>();
    const users=new Set<string>();
    for(const [index,record] of records.entries()){
        if(record.kind==='user'){
            const review=reviewTask(record.id,record.sessionId,record.native.metadata);
            if(index>=fromIndex&&review&&!users.has(review.taskId))return false;
            users.add(record.id);
        }
        const meta=record.native.metadata as Record<string,unknown>|undefined;
        if(record.kind==='synthetic'&&meta?.source==='subagent'&&typeof meta.childID==='string'&&
            ['completed','failed','cancelled','succeeded','interrupted'].includes(String(meta.state)))known.add(meta.childID);
        for(const tool of record.tools){
            const completed=completedLegacyChild(tool);if(completed)known.add(completed);
            const child=backgroundChild(tool);if(!child)continue;
            if(index>=fromIndex&&explicitBackgroundFollowup(tool,child)&&!known.has(child))return false;
            known.add(child);
        }
    }
    return true;
}
