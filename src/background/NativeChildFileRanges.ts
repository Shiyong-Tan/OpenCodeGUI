import { taskFromInput, type ReplyTask } from '../association/ReplyMetadata';
import { type BackendTool } from '../transport/protocol/BackendContract';

export interface ChildFileInvocation {
    childId:string; rootId:string; ambiguous:boolean;
    declaredTask?:ReplyTask;
    fresh?:boolean; startedAt?:number; completedAt?:number;
}
/** Only a confirmed native admission can use a private declaration as extra evidence. */
export function declaredChildFileTask(tool:BackendTool,sessionId:string,rootId:string,childId:string):ReplyTask|undefined{
    const state=tool.native.state as {input?:{prompt?:unknown;sessionID?:unknown};metadata?:{sessionID?:unknown}}|undefined;
    if(tool.name!=='subagent'||tool.status!=='completed'||state?.input?.sessionID!==childId||state.metadata?.sessionID!==childId)return;
    const task=taskFromInput(typeof state.input.prompt==='string'?state.input.prompt:'');
    return task?.sessionId===sessionId&&task.taskId===rootId?task:undefined;
}
