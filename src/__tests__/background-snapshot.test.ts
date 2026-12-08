import { applyBackgroundRound, preserveBackgroundRounds } from '../background/BackgroundSnapshot';
import { preserveGoalReplySuffix } from '../goal/GoalReplySnapshot';
import { SnapshotStore } from '../history/SnapshotStore';
import type { BackgroundRound } from '../background/BackgroundProtocol';
import * as fs from 'fs';import * as path from 'path';
const round:BackgroundRound={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA',replyId:'msg_resultA',parentId:'msg_reportA',phase:'complete',text:'PPT ready',createdAt:300,completedAt:400,observedAt:500,
    version:'a'.repeat(64),childIds:['ses_childA'],children:[],orderedIds:['msg_A','msg_anchorA','msg_B','msg_resultB','msg_reportA','msg_resultA','msg_idleA']};
const snapshot=()=>({sessionId:'ses_A',sessionData:{messages:[{id:'msg_A',role:'user',text:'Make PPT'},{id:'msg_anchorA',role:'assistant',text:'Working in background',meta:{isThinking:false}},
    {id:'msg_B',role:'user',text:'Another task'},{id:'msg_resultB',role:'assistant',text:'B final'}],segments:[{stableId:'unrelated-undo'}],meta:{timelineMessageIds:['msg_A','msg_anchorA','msg_B','msg_resultB']}}});
test('a verified later final is a separate backing record; sealed text, newer prompts and undo remain unchanged',()=>{
    const old=snapshot(),next=applyBackgroundRound(old,round) as ReturnType<typeof snapshot>;
    expect(next.sessionData.messages.slice(0,4)).toEqual(old.sessionData.messages);expect(next.sessionData.segments).toBe(old.sessionData.segments);
    expect(next.sessionData.messages.at(-1)).toMatchObject({id:'msg_resultA',text:'PPT ready',meta:{isThinking:false,parentID:'msg_reportA'}});
    expect(next.sessionData.meta.timelineMessageIds).toEqual(['msg_A','msg_anchorA','msg_B','msg_resultB','msg_resultA']);
    const undone={...old,sessionData:{...old.sessionData,segments:[{memberMsgIds:['msg_anchorA']}]}};
    expect(applyBackgroundRound(undone,round)).toBe(undone);
    expect(applyBackgroundRound({...old,sessionId:'ses_other'},round)).toEqual({...old,sessionId:'ses_other'});
});
test('stale writes retain the committed background final; failure leaves the prefix usable and reload is equivalent',async()=>{
    const base=path.resolve('.lab/background/snapshot-tests');fs.mkdirSync(base,{recursive:true});const dir=fs.mkdtempSync(path.join(base,'case-'));
    try{
        const store=()=>new SnapshotStore({getDirectory:()=>dir,ensureDir:async()=>{},preserveBeforeWrite:preserveGoalReplySuffix}),s=store(),old=snapshot();
        await s.writeAtomic('ses_A',old);
        await expect(s.updateAtomic('ses_A',()=>{throw Error('Export failed');})).rejects.toThrow('Export failed');
        await s.updateAtomic('ses_A',doc=>applyBackgroundRound(doc,round));await s.writeAtomic('ses_A',old);
        const restored=(await store().read('ses_A'))!.obj;
        expect(restored.sessionData.messages.at(-1).text).toBe('PPT ready');expect(restored.sessionData.messages.slice(0,4)).toEqual(old.sessionData.messages);
        expect(restored.sessionData.segments).toEqual(old.sessionData.segments);
        expect(preserveBackgroundRounds(restored,old)).toMatchObject({sessionData:{messages:restored.sessionData.messages}});
    }finally{if(!path.resolve(dir).startsWith(base+path.sep))throw Error('Fixture escaped');fs.rmSync(dir,{recursive:true,force:true});}
});

test('completion of a follow-up-only bubble preserves its sealed text and survives a stale export',()=>{
    const old=snapshot(),followup:BackgroundRound={...round,rootId:'msg_B',anchorId:'msg_resultB',replyId:'msg_resultB',parentId:'msg_B',text:'B final'};
    const working={...followup,phase:'working' as const,completedAt:undefined,version:'b'.repeat(64)};
    const waiting=applyBackgroundRound(old,working);
    const complete=applyBackgroundRound(waiting,followup) as ReturnType<typeof snapshot>;
    expect(complete.sessionData.messages).toEqual(old.sessionData.messages);
    expect(complete.sessionData.meta.timelineMessageIds).toEqual(old.sessionData.meta.timelineMessageIds);
    const restored=preserveBackgroundRounds(complete,old) as {sessionData:{meta:{backgroundRounds:BackgroundRound[]}}};
    expect(restored.sessionData.meta.backgroundRounds).toMatchObject([{anchorId:'msg_resultB',phase:'complete',completedAt:400}]);
});
