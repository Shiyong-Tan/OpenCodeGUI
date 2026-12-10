import { BackendOperationError, type BackendMessage } from '../transport/protocol/BackendContract';
import type { V2Backend } from '../transport/protocol/V2Backend';

export interface PromptChangeProof {
    records: readonly BackendMessage[];
    owners: ReadonlyMap<string,string>;
    children: readonly {childId:string;rootId:string;ambiguous:boolean}[];
}
export interface NativePromptFileList { files:string[];shared:string[];unverified?:string[];settlementPending?:boolean;commitHead?:string;commitBase?:string }
export interface PromptFileClaim extends NativePromptFileList { rootId:string }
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
    // V2 /diff accepts USER boundaries, inclusively. Assistant/idle/synthetic
    // records are not valid endpoints, even when they close an owned execution.
    const ranges:Array<{root:string;from:string}>=[];
    for(const row of proof.records){
        if(row.kind==='user'){const root=proof.owners.get(row.id);if(root)ranges.push({root,from:row.id});}
    }
    if(ranges.length>256)throw Error('Prompt change range bound exceeded');
    for(const range of ranges)add(range.root,await backend.controls.changedFiles(sessionId,range.from));
    const children=new Map<string,{roots:Set<string>;uncertain:boolean}>();
    const unverified=new Map<string,Set<string>>();
    for(const call of proof.children){
        const entry=children.get(call.childId)||{roots:new Set<string>(),uncertain:false};entry.roots.add(call.rootId);entry.uncertain ||= call.ambiguous;children.set(call.childId,entry);
    }
    if(children.size>128)throw Error('Prompt child change bound exceeded');
    for(const [id,{roots,uncertain}] of children){
        // Full-session files from a reused child are related evidence, never an
        // exclusive per-prompt change range. Keep them visible behind Undo fences.
        const child=await backend.sessions.getSession(id);
        if(child.parentId!==sessionId||!directoryKey(child.location.directory)||directoryKey(child.location.directory)!==directoryKey(backend.transport.connection.directory))throw Error('Child change ancestry mismatch');
        const boundary=async(order:'asc'|'desc')=>{
            let cursor:string|undefined,count=0,limit=6;
            for(;;){
                let page;
                for(;;)try{page=await backend.sessions.messages(id,{order,limit,cursor});break;}
                catch(error){if(!(error instanceof BackendOperationError)||error.operation!=='V2 response bound'||limit===1)throw error;limit=Math.max(1,Math.floor(limit/2));}
                if(page.items.some(r=>r.sessionId!==id)||(count+=page.items.length)>4096||page.next&&page.next===cursor)throw Error('Child user boundary unavailable');
                const user=page.items.find(r=>r.kind==='user');if(user)return user.id;
                if(!page.next)throw Error('Child user boundary unavailable');cursor=page.next;
            }
        };
        const files=normalize(await backend.controls.changedFiles(id,await boundary('asc'),await boundary('desc')));
        for(const root of roots){
            add(root,files);
            if(uncertain||roots.size!==1){const paths=unverified.get(root)||new Set<string>();for(const file of files)paths.add(file);unverified.set(root,paths);}
        }
    }
    return partitionPromptFileClaims(claims).map(claim=>{
        const paths=[...(unverified.get(claim.rootId)||[])].sort();
        return paths.length?{...claim,unverified:paths,shared:[...new Set([...claim.shared,...paths])].sort()}:claim;
    });
}

export function partitionPromptFileClaims(claims:ReadonlyMap<string,ReadonlySet<string>>):PromptFileClaim[]{
    const owners=new Map<string,Set<string>>();
    // normalizeTouchedFiles has already normalized separators; Windows is case insensitive.
    const key=(path:string)=>process.platform==='win32'?path.toLowerCase():path;
    for(const [root,files] of claims)for(const file of files){const set=owners.get(key(file))||new Set<string>();set.add(root);owners.set(key(file),set);}
    return [...claims].map(([rootId,files])=>({rootId,files:[...files].sort(),shared:[...files].filter(f=>owners.get(key(f))!.size>1).sort()}));
}
