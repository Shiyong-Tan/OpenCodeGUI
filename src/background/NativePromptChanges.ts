import type { BackendMessage } from '../transport/protocol/BackendContract';
import { childFileInputs, nativeFileTurns, readChildFileRecords, type ChildFileInvocation } from './NativeChildFileRanges';
import type { V2Backend } from '../transport/protocol/V2Backend';

export interface PromptChangeProof {
    records: readonly BackendMessage[];
    owners: ReadonlyMap<string,string>;
    children: readonly ChildFileInvocation[];
}
export interface NativePromptFileList { files:string[];shared:string[];unverified?:string[];settlementPending?:boolean;evidencePending?:boolean;commitHead?:string;commitBase?:string }
export interface PromptFileClaim extends NativePromptFileList { rootId:string; predecessors?:Record<string,Array<{rootId:string;before:number}>>;supersededFiles?:string[] }
const directoryKey=(value:unknown)=>{if(typeof value!=='string')return '';const key=value.replace(/\\/g,'/').replace(/\/+$/,'');return /^[a-z]:/i.test(key)?key.toLowerCase():key;};
/** File provenance uses native ranges and original invocation ownership, never the visible turn. */
export async function readPromptFileClaims(backend:V2Backend,sessionId:string,proof:PromptChangeProof,
    normalize:(paths:string[])=>string[]):Promise<PromptFileClaim[]> {
    const claims=new Map<string,Set<string>>();
    const add=(root:string,paths:string[])=>{
        let set=claims.get(root);if(!set){set=new Set();claims.set(root,set);}
        for(const path of normalize(paths))set.add(path);
        if(set.size>10000)throw Error('Prompt file claim bound exceeded');
    };
    const pathKey=(file:string)=>process.platform==='win32'?file.toLowerCase():file;
    const intervals=new Map<string,Map<string,Array<{start:number;end:number}>>>();
    let rangeFiles=0;
    const pending=new Set<string>(),unknownRanges=new Map<string,Array<{start:number;end:number}>>();
    const addRange=(root:string,paths:string[],start:number,end:number)=>{
        const files=normalize(paths);if((rangeFiles+=files.length)>50000)throw Error('Prompt file evidence bound exceeded');add(root,files);
        const byFile=intervals.get(root)||new Map<string,Array<{start:number;end:number}>>();intervals.set(root,byFile);
        for(const file of files){const key=pathKey(file),spans=byFile.get(key)||[];spans.push({start,end});byFile.set(key,spans);}
    };
    const parentTurns=nativeFileTurns(proof.records);
    let rangeCount=0;
    for(const turn of parentTurns)for(const user of turn.users){
        const root=proof.owners.get(user.id);if(!root)continue;
        if(++rangeCount>256)throw Error('Prompt change range bound exceeded');
        addRange(root,await backend.controls.changedFiles(sessionId,user.id),turn.start,turn.end);
    }
    // Resumed synthetic work can follow the original user's idle boundary.
    // Its own persisted step file record remains scoped by native ancestry.
    for(const row of proof.records)if(row.kind==='assistant'){
        const root=proof.owners.get(row.id),snapshot=row.native.snapshot as {files?:unknown}|undefined;
        if(root&&Array.isArray(snapshot?.files)){
            const end=(row.native.time as {completed?:unknown}|undefined)?.completed;
            addRange(root,snapshot.files.filter((p):p is string=>typeof p==='string'),row.createdAt,typeof end==='number'&&Number.isFinite(end)&&end>=row.createdAt?end:Infinity);
        }
    }
    const children=new Map<string,ChildFileInvocation[]>();
    for(const call of proof.children){const calls=children.get(call.childId)||[];calls.push(call);children.set(call.childId,calls);add(call.rootId,[]);}
    if(children.size>128)throw Error('Prompt child change bound exceeded');
    for(const [id,calls] of children){
        const child=await backend.sessions.getSession(id);
        if(child.parentId!==sessionId||!directoryKey(child.location.directory)||directoryKey(child.location.directory)!==directoryKey(backend.transport.connection.directory))throw Error('Child change ancestry mismatch');
        const records=await readChildFileRecords(backend,id),owners=childFileInputs(records,calls);
        if(!owners){for(const call of calls){pending.add(call.rootId);unknownRanges.set(call.rootId,nativeFileTurns(records));}continue;}
        for(const turn of nativeFileTurns(records)){
            const roots=new Set(turn.users.map(user=>owners.get(user.id)).filter((root):root is string=>!!root));
            if(!roots.size)continue;
            const files=await backend.controls.changedFiles(id,turn.users[0].id);
            for(const root of roots)addRange(root,files,turn.start,turn.end);
        }
    }
    const overlaps=(a:{start:number;end:number},b:{start:number;end:number})=>a.start<=b.end&&b.start<=a.end;
    return [...claims].map(([rootId,files])=>{
        const shared:string[]=[],supersededFiles:string[]=[],predecessors:NonNullable<PromptFileClaim['predecessors']>={};
        for(const file of files){
            const own=intervals.get(rootId)?.get(pathKey(file))||[];
            let uncertain=[...unknownRanges].some(([other,spans])=>other!==rootId&&own.some(a=>spans.some(b=>overlaps(a,b))));
            for(const [other,byFile] of intervals){
                if(other===rootId)continue;const spans=byFile.get(pathKey(file))||[];if(!spans.length)continue;
                if(own.some(a=>spans.some(b=>overlaps(a,b))))uncertain=true;
                else if(spans.every(b=>own.every(a=>b.end<a.start))){
                    (predecessors[file]??=[]).push({rootId:other,before:Math.min(...own.map(a=>a.start))});
                }else if(spans.some(b=>own.some(a=>b.start>a.end)))supersededFiles.push(file);
            }
            if(uncertain)shared.push(file);
        }
        return {rootId,files:[...files].sort(),shared:shared.sort(),
            ...(Object.keys(predecessors).length?{predecessors}:{}),
            ...(supersededFiles.length?{supersededFiles:[...new Set(supersededFiles)].sort()}:{}),
            ...(pending.has(rootId)?{evidencePending:true}:{})};
    });
}
