import { applyBackgroundRootRepair, preserveBackgroundRootRepairs } from '../background/BackgroundRootRepair';
import { applyBackgroundRound } from '../background/BackgroundSnapshot';
import type { BackgroundRound } from '../background/BackgroundProtocol';

const ids=['msg_A','msg_anchorA','msg_C','msg_anchorC','msg_ownA','msg_B','msg_anchorB','msg_reportB','msg_resultB','msg_later','msg_laterAnswer'];
const old:BackgroundRound={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA',replyId:'msg_resultB',parentId:'msg_reportB',text:'B findings',phase:'complete',createdAt:100,completedAt:110,observedAt:120,version:'a'.repeat(64),orderedIds:ids,childIds:['ses_B'],children:[]};
const source:BackgroundRound={...old,ownershipRevision:2,replyId:'msg_ownA',parentId:'msg_A',text:'A findings',observedAt:200,version:'b'.repeat(64)};
const recovered:BackgroundRound={...old,ownershipRevision:2,rootId:'msg_B',anchorId:'msg_anchorB',observedAt:200,version:'c'.repeat(64)};
const proof={sessionId:'ses_A',rootId:'msg_B',anchorId:'msg_anchorB',sourceRootId:'msg_A',sourceAnchorId:'msg_anchorA',sourceVersion:old.version,
    claimedReplyId:old.replyId,replyText:old.text,parentId:old.parentId,rootText:'B request',anchorText:'B underway',rootCreatedAt:90,anchorCreatedAt:95,orderedIds:ids};
function snapshot(){const messages=[{id:'msg_A',role:'user',text:'A request'}, {id:'msg_anchorA',role:'assistant',text:'A underway'},
    {id:'msg_C',role:'user',text:'C request'}, {id:'msg_anchorC',role:'assistant',text:'C answer'},
    {id:'msg_resultB',role:'assistant',text:'B findings',meta:{parentID:'msg_reportB',backgroundReply:{rootId:'msg_A',anchorId:'msg_anchorA'}}},
    {id:'msg_later',role:'user',text:'Later request'},{id:'msg_laterAnswer',role:'assistant',text:'Later answer'}];
    return {sessionId:'ses_A',sessionData:{messages,segments:[] as unknown[],meta:{timelineMessageIds:messages.map(m=>m.id),backgroundRounds:[old]}}};}

test('repair inserts only the lost root/anchor, moves metadata and preserves all original bodies/order',()=>{
    const before=snapshot(),next=applyBackgroundRootRepair(before,proof,source,recovered) as any;
    expect(next).not.toBe(before);
    expect(next.sessionData.meta.timelineMessageIds).toEqual(ids.filter(id=>id!=='msg_reportB'));
    for(const message of before.sessionData.messages)expect(next.sessionData.messages.find((m:any)=>m.id===message.id).text).toBe(message.text);
    expect(next.sessionData.messages.find((m:any)=>m.id===old.replyId).meta.backgroundReply).toEqual({rootId:'msg_B',anchorId:'msg_anchorB'});
    expect(next.sessionData.segments).toBe(before.sessionData.segments);
    expect(applyBackgroundRootRepair(next,proof,source,recovered)).toBe(next);
});
test('accepted repair survives stale exports, and old ownership cannot return with a newer timestamp',()=>{
    const before=snapshot(),fixed=applyBackgroundRootRepair(before,proof,source,recovered) as any;
    const restored=preserveBackgroundRootRepairs(JSON.parse(JSON.stringify(fixed)),before) as any;
    expect(restored.sessionData.meta.timelineMessageIds).toEqual(fixed.sessionData.meta.timelineMessageIds);
    expect(applyBackgroundRound(restored,{...old,observedAt:999})).toBe(restored);
});
test.each(['root','reply','source'])('hidden %s and Undo state block repair',kind=>{
    const before=snapshot();before.sessionData.segments=[{memberMsgIds:[kind==='root'?proof.rootId:kind==='reply'?proof.claimedReplyId:proof.sourceRootId]}];
    expect(applyBackgroundRootRepair(before,proof,source,recovered)).toBe(before);
});
test('stale, malformed and foreign proof cannot mutate a snapshot',()=>{
    const before=snapshot();
    for(const p of [{...proof,sourceVersion:'d'.repeat(64)},{...proof,sessionId:'ses_foreign'},{...proof,orderedIds:[]},{...proof,rootText:undefined}])
        expect(applyBackgroundRootRepair(before,p as any,source,recovered)).toBe(before);
    before.sessionData.segments=[{memberMsgIds:[source.replyId]}];
    expect(applyBackgroundRootRepair(before,proof,source,recovered)).toBe(before);
});

test('a newly appended prompt outside the old repair window stays untouched during stale-export preservation',()=>{
 const before=snapshot(),fixed=applyBackgroundRootRepair(before,proof,source,recovered) as any;
 const later={id:'msg_future',role:'user',text:'New prompt after recovery'};
 const stale={...before,sessionData:{...before.sessionData,messages:[...before.sessionData.messages,later],meta:{...before.sessionData.meta,timelineMessageIds:[...before.sessionData.meta.timelineMessageIds,later.id]}}};
 const restored=preserveBackgroundRootRepairs(fixed,stale) as any;
 expect(restored.sessionData.meta.timelineMessageIds).toContain(proof.rootId);
 expect(restored.sessionData.meta.timelineMessageIds.at(-1)).toBe(later.id);
 expect(restored.sessionData.messages.find((m:any)=>m.id===later.id)).toBe(later);
});
test('malformed stored repair hints do not prevent subsequent history writes',()=>{
 const before=snapshot(),bad={...before,sessionData:{...before.sessionData,meta:{...before.sessionData.meta,backgroundRootRepairs:[null,{bad:true}]}}};
 expect(preserveBackgroundRootRepairs(bad,before)).toBe(before);
});
