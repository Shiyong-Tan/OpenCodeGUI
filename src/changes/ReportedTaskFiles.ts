import type { PromptChangeProof } from '../background/NativePromptChanges';
import { fileReport, replyTaskId, taskFromInput, type FileReport } from '../association/ReplyMetadata';
import { backgroundChild, completedLegacyChild } from '../background/BackgroundInvocation';
import { BackendOperationError } from '../transport/protocol/BackendContract';
import type { V2Backend } from '../transport/protocol/V2Backend';

/** All declarations for a registered task contribute; a later empty report cannot erase earlier work. */
export function reportedTaskFiles(proof:PromptChangeProof,sessionId:string,rootId:string,
    normalize:(paths:string[])=>string[]):string[]|undefined{
    if(!proof.taskIds?.has(rootId))return;
    const reports=(proof.reports||[]).filter(row=>row.report.sessionId===sessionId&&row.report.taskId===rootId);
    return reports.length?normalize([...new Set(reports.flatMap(({report})=>[...report.added,...report.modified,...report.deleted]))]):undefined;
}

/** One final collection of private reports, not mutation tools, execution ranges or file ownership guesses. */
export async function collectReportedTaskFiles(backend:V2Backend,proof:PromptChangeProof,sessionId:string,rootId:string,
    normalize:(paths:string[])=>string[],isCurrent:()=>boolean):Promise<{files:string[]|undefined;complete:boolean}>{
    if(!proof.taskIds?.has(rootId))return {files:undefined,complete:true};
    let found=false,complete=true;
    const paths=new Set<string>();
    const add=(report:FileReport|undefined)=>{
        if(!report||report.sessionId!==sessionId||report.taskId!==rootId)return;
        found=true;
        for(const path of [...report.added,...report.modified,...report.deleted]){
            if(paths.size>=10000&&!paths.has(path))throw Error('Reported file count bound exceeded');
            paths.add(path);
        }
    };
    for(const row of proof.reports||[])add(row.report);
    const queue:Array<{id:string;parent:string}>=[],queued=new Set<string>();
    const enqueue=(id:string|undefined,parent:string)=>{
        if(!id||queued.has(id))return;
        if(id===sessionId||id===parent||queued.size>=128)throw Error('Reported child ancestry or count bound exceeded');
        queued.add(id);queue.push({id,parent});
    };
    for(const child of proof.children)if(child.rootId===rootId)enqueue(child.childId,sessionId);
    for(const row of proof.records){
        if((proof.owners.get(row.id)||proof.declaredOwners?.get(row.id))!==rootId)continue;
        for(const tool of row.tools)enqueue(backgroundChild(tool)||completedLegacyChild(tool),sessionId);
    }
    const directoryKey=(value:string)=>{const key=value.replace(/\\/g,'/').replace(/\/+$/,'');return /^[a-z]:/i.test(key)?key.toLowerCase():key;};
    const startedAt=proof.records.find(row=>row.id===rootId)?.createdAt;
    for(let index=0;index<queue.length;index++){
        if(!isCurrent())throw Error('Reported file collection superseded');
        const {id,parent}=queue[index];
        try{
            const child=await backend.sessions.getSession(id);
            if(child.id!==id||child.parentId!==parent||typeof child.location.directory!=='string'||
                directoryKey(child.location.directory)!==directoryKey(backend.transport.connection.directory))throw Error('Reported child ancestry mismatch');
            let cursor:string|undefined,limit=8;
            const seen=new Set<string>(),cursors=new Set<string>();
            for(;;){
                if(!isCurrent())throw Error('Reported file collection superseded');
                let page;
                for(;;)try{page=await backend.sessions.messages(id,{order:'desc',limit,cursor});break;}
                catch(error){if(!(error instanceof BackendOperationError)||error.operation!=='V2 response bound'||limit===1)throw error;limit=Math.max(1,Math.floor(limit/2));}
                for(const row of page.items){
                    if(row.sessionId!==id||seen.has(row.id)||seen.size>=4096)throw Error('Reported child message identity or count bound exceeded');
                    seen.add(row.id);
                    if(startedAt!==undefined&&row.createdAt<startedAt||row.kind!=='assistant')continue;
                    const text=Array.isArray(row.native.content)?row.native.content.filter(part=>part.type==='text'&&typeof part.text==='string').map(part=>part.text).join('\n\n'):'';
                    add(fileReport(text));
                    for(const tool of row.tools){
                        const prompt=(tool.native.state as {input?:{prompt?:unknown}}|undefined)?.input?.prompt;
                        const task=taskFromInput(typeof prompt==='string'?prompt:'');
                        if(replyTaskId(text)===rootId||task?.sessionId===sessionId&&task.taskId===rootId)
                            enqueue(backgroundChild(tool)||completedLegacyChild(tool),id);
                    }
                }
                if(!page.next||startedAt!==undefined&&page.items.length>0&&page.items.every(row=>row.createdAt<startedAt))break;
                if(cursors.has(page.next))throw Error('Reported child cursor did not advance');
                cursors.add(page.next);cursor=page.next;
            }
        }catch{complete=false;}
    }
    if(!isCurrent())throw Error('Reported file collection superseded');
    return {files:found?normalize([...paths]):undefined,complete};
}
