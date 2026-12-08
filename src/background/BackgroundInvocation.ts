import type { BackendMessage, BackendTool } from '../transport/protocol/BackendContract';

export function backgroundChild(tool:BackendTool):string|undefined {
    const state=tool.native?.state as Record<string,unknown>|undefined;
    const input=state?.input as Record<string,unknown>|undefined,meta=state?.metadata as Record<string,unknown>|undefined;
    let child=tool.name==='subagent'?(meta?.sessionID||input?.sessionID):undefined;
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
/** A native continuation's source may precede the earliest requested user turn. */
export function backgroundPrefixProven(records:readonly BackendMessage[]):boolean {
    const known=new Set<string>();
    for(const record of records){
        const meta=record.native.metadata as Record<string,unknown>|undefined;
        if(record.kind==='synthetic'&&meta?.source==='subagent'&&typeof meta.childID==='string'&&
            ['completed','failed','cancelled','succeeded','interrupted'].includes(String(meta.state)))known.add(meta.childID);
        for(const tool of record.tools){
            const child=backgroundChild(tool);if(!child)continue;
            if(explicitBackgroundFollowup(tool,child)&&!known.has(child))return false;
            known.add(child);
        }
    }
    return true;
}
