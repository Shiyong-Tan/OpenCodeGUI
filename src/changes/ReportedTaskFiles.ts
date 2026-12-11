import type { PromptChangeProof } from '../background/NativePromptChanges';

/** A scoped model report owns the displayed list; native provenance owns Undo only. */
export function reportedTaskFiles(proof:PromptChangeProof,sessionId:string,rootId:string,
    normalize:(paths:string[])=>string[]):string[]|undefined{
    if(!proof.taskIds?.has(rootId))return;
    const report=[...(proof.reports||[])].filter(row=>row.report.sessionId===sessionId&&row.report.taskId===rootId)
        .sort((a,b)=>b.at-a.at)[0]?.report;
    return report?normalize([...report.added,...report.modified,...report.deleted]):undefined;
}
