import { mutationPaths } from './FileMutationEvidence';
import { fileReport, type FileReport } from '../association/ReplyMetadata';
import type { BackendMessage } from '../transport/protocol/BackendContract';
import { childFileInputPrefix, childFileInputs, nativeFileTurns, readChildFileRecords, type ChildFileInvocation } from './NativeChildFileRanges';
import type { V2Backend } from '../transport/protocol/V2Backend';

export interface PromptChangeProof {
    records: readonly BackendMessage[];
    taskIds?: ReadonlySet<string>;
    declaredOwners?: ReadonlyMap<string,string>;
    reports?: readonly {report:FileReport;messageId:string;at:number}[];
    owners: ReadonlyMap<string,string>;
    children: readonly ChildFileInvocation[];
}
export interface NativePromptFileList { files:string[];shared:string[];unverified?:string[];settlementPending?:boolean;evidencePending?:boolean;commitHead?:string;commitBase?:string }
export interface PromptFileClaim extends NativePromptFileList { rootId:string; predecessors?:Record<string,Array<{rootId:string;before:number}>>;supersededFiles?:string[] }
const directoryKey=(value:unknown)=>{if(typeof value!=='string')return '';const key=value.replace(/\\/g,'/').replace(/\/+$/,'');return /^[a-z]:/i.test(key)?key.toLowerCase():key;};
/** File provenance uses native ranges and original invocation ownership, never the visible turn. */
export async function readPromptFileClaims(backend:V2Backend,sessionId:string,proof:PromptChangeProof,
    normalize:(paths:string[])=>string[],_legacyPreview?:(claims:PromptFileClaim[])=>Promise<void>):Promise<PromptFileClaim[]> {
    const claims=new Map<string,Set<string>>();
    const add=(root:string,paths:string[])=>{
        let set=claims.get(root);if(!set){set=new Set();claims.set(root,set);}
        for(const path of normalize(paths))set.add(path);
        if(set.size>10000)throw Error('Prompt file claim bound exceeded');
    };
    const pathKey=(file:string)=>process.platform==='win32'?file.toLowerCase():file;
    const intervals=new Map<string,Map<string,Array<{start:number;end:number}>>>();
    let rangeFiles=0;
    const pending=new Set<string>(),unknownFiles=new Map<string,Array<{root:string;start:number;end:number}>>();
    const addRange=(root:string,paths:string[],start:number,end:number)=>{
        const files=normalize(paths);if((rangeFiles+=files.length)>50000)throw Error('Prompt file evidence bound exceeded');add(root,files);
        const byFile=intervals.get(root)||new Map<string,Array<{start:number;end:number}>>();intervals.set(root,byFile);
        for(const file of files){const key=pathKey(file),spans=byFile.get(key)||[];spans.push({start,end});byFile.set(key,spans);}
    };
    const reports=[...(proof.reports||[])];
    const hints=()=>{
        const result=new Map<string,Set<string>>();
        for(const {report,at} of reports){
            if(report.sessionId!==sessionId||!proof.taskIds?.has(report.taskId))continue;
            const start=proof.records.find(r=>r.id===report.taskId)?.createdAt;if(start===undefined)continue;
            if(at<start)continue;
            const files=normalize([...report.added,...report.modified,...report.deleted]);
            const paths=result.get(report.taskId)||new Set<string>();for(const file of files)paths.add(file);result.set(report.taskId,paths);
            if(paths.size>10000)throw Error('Reported file hint bound exceeded');
        }
        return result;
    };
    // Native mutation tools establish rollback ranges; reports establish display paths.
    for(const row of proof.records){
        const root=proof.owners.get(row.id);
        if(row.kind==='user'&&root)add(root,[]);
        const declared=proof.declaredOwners?.get(row.id);
        if(row.kind!=='assistant'||!root&&(!declared||!proof.taskIds?.has(declared)))continue;
        const end=(row.native.time as {completed?:number}|undefined)?.completed;
        const files=row.tools.flatMap(mutationPaths);
        if(root)addRange(root,files,row.createdAt,end??Infinity);else add(declared!,files);
    }
    const children=new Map<string,ChildFileInvocation[]>();
    for(const call of proof.children){const calls=children.get(call.childId)||[];calls.push(call);children.set(call.childId,calls);add(call.rootId,[]);}
    if(children.size>128)throw Error('Prompt child change bound exceeded');
    for(const [id,calls] of children){
        const child=await backend.sessions.getSession(id);
        if(child.parentId!==sessionId||!directoryKey(child.location.directory)||directoryKey(child.location.directory)!==directoryKey(backend.transport.connection.directory))throw Error('Child change ancestry mismatch');
        const records=await readChildFileRecords(backend,id),completeOwners=childFileInputs(records,calls);
        const prefix=completeOwners?undefined:childFileInputPrefix(records,calls);
        const owners=completeOwners||prefix?.owners,cutoff=prefix?.cutoff??Infinity;
        for(const row of records)if(row.kind==='assistant'){
            const text=Array.isArray(row.native.content)?row.native.content.filter(p=>p.type==='text').map(p=>p.text).join('\n\n'):'';
            const report=fileReport(text),at=(row.native.time as {completed?:number}|undefined)?.completed;
            if(report&&at&&calls.some(call=>call.rootId===report.taskId)&&proof.taskIds?.has(report.taskId)&&report.sessionId===sessionId)reports.push({report,messageId:row.id,at});
        }
        if(!completeOwners)for(const root of new Set(calls.map(c=>c.rootId)))pending.add(root);
        for(const turn of nativeFileTurns(records)){
            const steps=records.filter(r=>r.kind==='assistant'&&r.createdAt>=turn.start&&r.createdAt<=turn.end);
            const provenUsers=turn.users.filter(user=>user.createdAt<cutoff);
            const roots=new Set(provenUsers.map(user=>owners?.get(user.id)).filter((root):root is string=>!!root));
            const provenSteps=steps.filter(row=>{
                const end=(row.native.time as {completed?:number}|undefined)?.completed;
                return row.createdAt<cutoff&&(cutoff===Infinity||typeof end==='number'&&end<cutoff);
            });
            const trusted=roots.size===1&&provenUsers.length>0&&provenUsers.every(user=>owners?.has(user.id));
            if(trusted)addRange([...roots][0],provenSteps.flatMap(row=>row.tools.flatMap(mutationPaths)),turn.start,Math.min(turn.end,cutoff));
            // Unknown suffix writes (including a mutation spanning its first input)
            // fence the affected paths; unrelated proven earlier files remain usable.
            for(const row of trusted?steps.filter(row=>!provenSteps.includes(row)):steps){
                const end=(row.native.time as {completed?:number}|undefined)?.completed??Infinity;
                for(const file of normalize(row.tools.flatMap(mutationPaths))){
                    const key=pathKey(file),ranges=unknownFiles.get(key)||[];
                    ranges.push({root:'',start:row.createdAt,end});unknownFiles.set(key,ranges);
                }
            }
        }
    }
    for(const [root,paths] of hints())add(root,[...paths]);
    const unverified=new Map<string,string[]>();
    for(const [root,files] of claims){
        const missing=[...files].filter(file=>!intervals.get(root)?.has(pathKey(file)));
        if(missing.length)unverified.set(root,missing);
    }
    const overlaps=(a:{start:number;end:number},b:{start:number;end:number})=>a.start<=b.end&&b.start<=a.end;
    return [...claims].map(([rootId,files])=>{
        const shared:string[]=[],supersededFiles:string[]=[],predecessors:NonNullable<PromptFileClaim['predecessors']>={};
        for(const file of files){
            const own=intervals.get(rootId)?.get(pathKey(file))||[];
            if(!own.length)continue; // Report-only candidates have no native ordering proof.
            let uncertain=(unknownFiles.get(pathKey(file))||[]).some(span=>span.root!==rootId&&own.some(a=>span.end>=a.start));
            for(const [other,byFile] of intervals){
                if(other===rootId)continue;const spans=byFile.get(pathKey(file))||[];if(!spans.length)continue;
                if(own.some(a=>spans.some(b=>overlaps(a,b))))uncertain=true;
                else if(spans.every(b=>own.every(a=>b.end<a.start))){
                    (predecessors[file]??=[]).push({rootId:other,before:Math.min(...own.map(a=>a.start))});
                }else if(spans.some(b=>own.some(a=>b.start>a.end)))supersededFiles.push(file);
            }
            if(uncertain)shared.push(file);
        }
        return {rootId,files:[...files].sort(),shared:shared.sort(),...(unverified.has(rootId)?{unverified:unverified.get(rootId)!.sort()}:{}),
            ...(Object.keys(predecessors).length?{predecessors}:{}),
            ...(supersededFiles.length?{supersededFiles:[...new Set(supersededFiles)].sort()}:{}),
            ...(pending.has(rootId)?{evidencePending:true}:{})};
    });
}
