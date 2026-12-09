import { BackendOperationError, type BackendMessage } from '../transport/protocol/BackendContract';
import type { V2Backend } from '../transport/protocol/V2Backend';

export interface PromptChangeProof {
    records: readonly BackendMessage[];
    owners: ReadonlyMap<string,string>;
    children: readonly {childId:string;rootId:string;ambiguous:boolean}[];
}
export interface PromptFileClaim { rootId:string; files:string[]; shared:string[] }
/** File provenance uses native ranges and original invocation ownership, never the visible turn. */
export async function readPromptFileClaims(backend:V2Backend,sessionId:string,proof:PromptChangeProof,
    normalize:(paths:string[])=>string[]):Promise<PromptFileClaim[]> {
    const claims=new Map<string,Set<string>>();
    const add=(root:string,paths:string[])=>{
        let set=claims.get(root);if(!set){set=new Set();claims.set(root,set);}
        for(const path of normalize(paths))set.add(path);
        if(set.size>10000)throw Error('Prompt file claim bound exceeded');
    };
    // Split at every delivered input. A late A notification cannot consume B's range.
    let span:{root:string;from:string;to?:string}|undefined;
    const ranges:Array<{root:string;from:string;to:string}>=[];
    const flush=()=>{if(span?.to)ranges.push({...span,to:span.to});span=undefined;};
    for(const row of proof.records){
        if(row.kind==='user'||row.kind==='synthetic'){
            flush();const root=proof.owners.get(row.id);if(root)span={root,from:row.id};
        }else if(row.kind==='assistant'&&span&&proof.owners.get(row.id)===span.root)span.to=row.id;
    }
    flush();if(ranges.length>256)throw Error('Prompt change range bound exceeded');
    for(const range of ranges)add(range.root,await backend.controls.changedFiles(sessionId,range.from,range.to));
    const children=new Map<string,Set<string>>();
    for(const call of proof.children){
        if(call.ambiguous)throw Error('Ambiguous child change ownership');
        const roots=children.get(call.childId)||new Set<string>();roots.add(call.rootId);children.set(call.childId,roots);
    }
    if(children.size>128)throw Error('Prompt child change bound exceeded');
    for(const [id,roots] of children){
        // Native reports lack per-attempt boundaries for reused child sessions.
        if(roots.size!==1)throw Error('Reused child change ownership unavailable');
        const child=await backend.sessions.getSession(id);
        if(child.parentId!==sessionId||child.location.directory!==backend.transport.connection.directory)throw Error('Child change ancestry mismatch');
        let from:string|undefined,cursor:string|undefined,count=0;
        do{
            let limit=6,page;
            for(;;)try{page=await backend.sessions.messages(id,{order:'asc',limit,cursor});break;}
            catch(error){if(!(error instanceof BackendOperationError)||error.operation!=='V2 response bound'||limit===1)throw error;limit=Math.max(1,Math.floor(limit/2));}
            from=page.items.find(r=>r.sessionId===id&&r.kind==='user')?.id;
            if(page.items.some(r=>r.sessionId!==id)||++count>128||page.next&&page.next===cursor)throw Error('Child change prefix unavailable');
            cursor=page.next;
        }while(!from&&cursor);
        const end=await backend.sessions.messages(id,{order:'desc',limit:1});
        if(!from||end.items.length!==1||end.items[0].sessionId!==id)throw Error('Child change range unavailable');
        add([...roots][0],await backend.controls.changedFiles(id,from,end.items[0].id));
    }
    return partitionPromptFileClaims(claims);
}

export function partitionPromptFileClaims(claims:ReadonlyMap<string,ReadonlySet<string>>):PromptFileClaim[]{
    const owners=new Map<string,Set<string>>();
    // normalizeTouchedFiles has already normalized separators; Windows is case insensitive.
    const key=(path:string)=>process.platform==='win32'?path.toLowerCase():path;
    for(const [root,files] of claims)for(const file of files){const set=owners.get(key(file))||new Set<string>();set.add(root);owners.set(key(file),set);}
    return [...claims].map(([rootId,files])=>({rootId,files:[...files].sort(),shared:[...files].filter(f=>owners.get(key(f))!.size>1).sort()}));
}
