import { taskFromInput, type ReplyTask } from '../association/ReplyMetadata';
import { BackendOperationError, type BackendMessage, type BackendTool } from '../transport/protocol/BackendContract';
import type { V2Backend } from '../transport/protocol/V2Backend';
import { compactMutation } from './FileMutationEvidence';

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
export interface NativeFileTurn {users:BackendMessage[];start:number;end:number}
/** Native idle boundaries, rather than assistant completion or visible bubbles. */
export function nativeFileTurns(records:readonly BackendMessage[]):NativeFileTurn[]{
    const turns:NativeFileTurn[]=[];
    if(!records.some(r=>r.kind==='idle')){
        const users=records.filter(r=>r.kind==='user');
        return users.map((user,index)=>({users:[user],start:user.createdAt,end:users[index+1]?.createdAt??Infinity}));
    }
    let users:BackendMessage[]=[];
    for(const row of records){
        if(row.kind==='user')users.push(row);
        if(row.kind==='idle'&&users.length){turns.push({users,start:users[0].createdAt,end:row.createdAt});users=[];}
    }
    if(users.length)turns.push({users,start:users[0].createdAt,end:Infinity});
    return turns;
}
export async function readChildFileRecords(backend:V2Backend,id:string):Promise<BackendMessage[]>{
    const rows:BackendMessage[]=[],seen=new Set<string>(),cursors=new Set<string>();let cursor:string|undefined,limit=8,pages=0;
    for(;;){
        if(++pages>4096)throw Error('Child file page bound exceeded');
        let page;
        for(;;)try{page=await backend.sessions.messages(id,{order:'asc',limit,cursor});break;}
        catch(error){if(!(error instanceof BackendOperationError)||error.operation!=='V2 response bound'||limit===1)throw error;limit=Math.max(1,Math.floor(limit/2));}
        for(const row of page.items){
            if(row.sessionId!==id||seen.has(row.id)||seen.size>=4096)throw Error('Child file transcript identity or bound mismatch');
            seen.add(row.id);
            if(row.kind==='user'||row.kind==='idle'){
                const task=row.kind==='user'?taskFromInput(typeof row.native.text==='string'?row.native.text:'',row.native.metadata):undefined;
                rows.push({...row,native:task?{metadata:{ocUiTask:task}}:{},tools:[]});
            }
            // Retain only bounded report/snapshot evidence, never the child's tool payloads.
            else if(row.kind==='assistant'){
                const content=Array.isArray(row.native.content)?row.native.content.filter(p=>p.type==='text'&&typeof p.text==='string').map(p=>({type:'text',text:p.text})):[];
                rows.push({...row,tools:row.tools.flatMap(tool=>{const evidence=compactMutation(tool);return evidence?[evidence]:[];}),native:{content,snapshot:row.native.snapshot,time:row.native.time}});
            }
        }
        if(!page.next)return rows;
        if(cursors.has(page.next))throw Error('Child file cursor did not advance');cursors.add(page.next);cursor=page.next;
    }
}
/** A complete one-to-one dispatch/admission receipt. No wording or nearest-time guessing. */
export function childFileInputs(records:readonly BackendMessage[],calls:readonly ChildFileInvocation[]):Map<string,string>|undefined{
    const users=records.filter(r=>r.kind==='user');
    if(!users.length||users.length!==calls.length||calls.some(c=>c.ambiguous&&!c.declaredTask))return;
    // Without a confirmed creation call, earlier child inputs may be outside the parent proof.
    if(calls.length>1&&!calls.some(c=>c.fresh===true))return;
    const owners=new Map<string,string>();
    for(const call of calls){
        const candidates=calls.length===1&&call.fresh?users:users.filter(user=>
            Number.isFinite(call.startedAt)&&Number.isFinite(call.completedAt)&&
            user.createdAt>=call.startedAt!&&user.createdAt<=call.completedAt!);
        if(candidates.length!==1||owners.has(candidates[0].id))return;
        if(call.declaredTask){
            const admitted=taskFromInput('',candidates[0].native.metadata);
            if(call.declaredTask.taskId!==call.rootId||admitted?.taskId!==call.rootId||admitted.sessionId!==call.declaredTask.sessionId)return;
        }
        owners.set(candidates[0].id,call.rootId);
    }
    return owners;
}

/** An uncertain later admission cannot erase receipts proven before that input arrived.
 * Only a contiguous one-to-one prefix is accepted; the unmatched suffix stays unknown.
 */
export function childFileInputPrefix(records: readonly BackendMessage[], calls: readonly ChildFileInvocation[]):
    { owners: Map<string,string>; cutoff: number } | undefined {
    const users = records.filter(row => row.kind === 'user');
    if (users.length > 4096 || calls.length > 4096) return;
    let prefix: { owners: Map<string,string>; cutoff: number } | undefined;
    // Prefix recovery requires a native creation receipt and finite admission windows.
    if (!calls[0]?.fresh) return;
    for (let count = 1; count <= Math.min(users.length, calls.length); count++) {
        const call = calls[count - 1];
        if (!Number.isFinite(call.startedAt) || !Number.isFinite(call.completedAt)) break;
        if (users[count - 1].createdAt < call.startedAt! || users[count - 1].createdAt > call.completedAt!) break;
        const cutoff = users[count]?.createdAt ?? Infinity;
        if (cutoff <= users[count - 1].createdAt) break;
        const owners = childFileInputs(users.slice(0, count), calls.slice(0, count));
        if (!owners) break;
        prefix = { owners, cutoff };
    }
    return prefix;
}
