import type { BackendMessage } from './BackendContract';
/** Never cache an unfinished dispatch behind a later text/idle record. */
export function stableTranscriptPrefixEnd(records:readonly BackendMessage[]):number {
    let end=-1;
    for(let index=0;index<records.length;index++){
        const record=records[index],time=record.native?.time as {completed?:unknown}|undefined;
        if(record.kind==='assistant'&&(typeof time?.completed!=='number'||!Number.isFinite(time.completed)||
            record.tools.some(tool=>tool.status==='running'||tool.status==='streaming')))break;
        if(record.kind==='idle'&&record.outcome)end=index;
    }
    return end;
}
