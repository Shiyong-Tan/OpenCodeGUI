import { applyBackgroundRound, preserveBackgroundRounds, retryBackgroundPublication, canonicalBackgroundAnchor, backgroundAppendRoots, recordBackgroundAppend } from '../background/BackgroundSnapshot';
import { preserveGoalReplySuffix } from '../goal/GoalReplySnapshot';
import { SnapshotStore } from '../history/SnapshotStore';
import type { BackgroundRound } from '../background/BackgroundProtocol';
import * as fs from 'fs';import * as path from 'path';
const round:BackgroundRound={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA',replyId:'msg_resultA',parentId:'msg_reportA',phase:'complete',text:'PPT ready',createdAt:300,completedAt:400,observedAt:500,
    version:'a'.repeat(64),childIds:['ses_childA'],children:[],orderedIds:['msg_A','msg_anchorA','msg_B','msg_resultB','msg_reportA','msg_resultA','msg_idleA']};
const snapshot=()=>({sessionId:'ses_A',sessionData:{messages:[{id:'msg_A',role:'user',text:'Make PPT'},{id:'msg_anchorA',role:'assistant',text:'Working in background',meta:{isThinking:false}},
    {id:'msg_B',role:'user',text:'Another task'},{id:'msg_resultB',role:'assistant',text:'B final'}],segments:[{stableId:'unrelated-undo'}],meta:{timelineMessageIds:['msg_A','msg_anchorA','msg_B','msg_resultB']}}});

test('an older display-order inversion cannot block a new final or reorder the authoritative prefix',()=>{
    const base=snapshot(),prefix=[{id:'msg_old_later',role:'assistant',text:'Old display order'}, {id:'msg_old_earlier',role:'user',text:'Old prompt'}];
    const old={...base,sessionData:{...base.sessionData,messages:[...prefix,...base.sessionData.messages],meta:{timelineMessageIds:[...prefix.map(m=>m.id),...base.sessionData.meta.timelineMessageIds]}}};
    const final={...round,orderedIds:['msg_old_earlier','msg_old_later',...round.orderedIds]};
    const next=applyBackgroundRound(old,final) as typeof old;
    expect(next).not.toBe(old);
    expect(next.sessionData.messages.slice(0,-1)).toEqual(old.sessionData.messages);
    expect(next.sessionData.meta.timelineMessageIds).toEqual([...old.sessionData.meta.timelineMessageIds,round.replyId]);
    expect(next.sessionData.segments).toBe(old.sessionData.segments);
});

test('order conflicts within the current task still reject publication',()=>{
    const base=snapshot(),old={...base,sessionData:{...base.sessionData,meta:{timelineMessageIds:['msg_A','msg_B','msg_anchorA','msg_resultB']}}};
    expect(applyBackgroundRound(old,round)).toBe(old);
    expect(retryBackgroundPublication(old,round)).toBe(true);
});

test('a trailing changed-files card does not reject a verified background final or move existing messages',()=>{
    const base=snapshot(),card={id:'system:changeList:commitB',role:'system',text:'',meta:{kind:'changeList',files:['q15_maps.py']}};
    const old={...base,sessionData:{...base.sessionData,messages:[...base.sessionData.messages,card],meta:{timelineMessageIds:[...base.sessionData.meta.timelineMessageIds,card.id]}}};
    const next=applyBackgroundRound(old,round) as typeof old;
    expect(next).not.toBe(old);expect(next.sessionData.messages.slice(0,-1)).toEqual(old.sessionData.messages);
    expect(next.sessionData.meta.timelineMessageIds).toEqual([...old.sessionData.meta.timelineMessageIds,round.replyId]);
});

test('a visible owner with an unknown native suffix retries without weakening ordering or hidden-root fences',()=>{
    const old=snapshot();old.sessionData.meta.timelineMessageIds.push('msg_unproven');
    expect(applyBackgroundRound(old,round)).toBe(old);expect(retryBackgroundPublication(old,round)).toBe(true);
    expect(retryBackgroundPublication({...old,sessionData:{...old.sessionData,segments:[{stableId:'msg_anchorA'}]}},round)).toBe(false);
    expect(retryBackgroundPublication({...old,sessionData:{...old.sessionData,segments:[{stableId:round.replyId}]}},round)).toBe(false);
});

test('an accepted final survives a stale export with a newly admitted suffix without guessing its display order',()=>{
    const old=snapshot(),accepted=applyBackgroundRound(old,round);
    const newer={...old,sessionData:{...old.sessionData,messages:[...old.sessionData.messages,{id:'msg_new',role:'user',text:'New task'}],
        meta:{timelineMessageIds:[...old.sessionData.meta.timelineMessageIds,'msg_new','tmp:new']}}};
    const restored=preserveBackgroundRounds(accepted,newer) as any;
    expect(restored.sessionData.meta.timelineMessageIds).toEqual(newer.sessionData.meta.timelineMessageIds);
    expect(restored.sessionData.messages).toEqual(newer.sessionData.messages);
    expect(restored.sessionData.meta.backgroundRounds).toEqual([round]);
    const inverted={...newer,sessionData:{...newer.sessionData,meta:{timelineMessageIds:['msg_A','msg_B','msg_anchorA','msg_resultB','msg_new']}}};
    const projection=applyBackgroundRound(inverted,round,true) as any;
    expect(projection.sessionData.meta.backgroundRounds).toEqual([round]);
    expect(projection.sessionData.meta.timelineMessageIds).toEqual(inverted.sessionData.meta.timelineMessageIds);
    const reversed={...inverted,sessionData:{...inverted.sessionData,meta:{timelineMessageIds:['msg_anchorA','msg_A','msg_B']}}};
    expect(applyBackgroundRound(reversed,round,true)).toBe(reversed);
    const hidden={...newer,sessionData:{...newer.sessionData,segments:[{memberMsgIds:[round.replyId]}]}};
    expect(applyBackgroundRound(hidden,round,true)).toBe(hidden);
});

test('canonical anchor hints require the persisted user parent and reject hidden or foreign bindings',()=>{
    const old=snapshot(),scope={sessionId:round.sessionId,rootId:round.rootId,anchorId:round.anchorId};
    expect(canonicalBackgroundAnchor(old,scope)).toBe(false);
    const owned={...old,sessionData:{...old.sessionData,messages:old.sessionData.messages.map(m=>m.id===scope.anchorId?{...m,meta:{...m.meta,parentID:scope.rootId}}:m)}};
    expect(canonicalBackgroundAnchor(owned,scope)).toBe(true);
    expect(canonicalBackgroundAnchor({...owned,sessionData:{...owned.sessionData,segments:[{stableId:scope.rootId}]}},scope)).toBe(false);
    expect(canonicalBackgroundAnchor(owned,{...scope,rootId:'msg_B'})).toBe(false);
});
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

test('append ownership is explicit, bounded to a visible root, and conflicting receipts cannot join unrelated prompts',()=>{
 const doc={sessionData:{messages:[{id:'msg_A',role:'user',meta:{appendedPrompts:[{appendUserMsgId:'msg_append'},{inboxId:'msg_queued'},{appendUserMsgId:'msg_failed',status:'failed'}]}},{id:'msg_B',role:'user',meta:{appendedPrompts:[{appendUserMsgId:'msg_append'}]}}]}};
 expect([...backgroundAppendRoots(doc)]).toEqual([['msg_queued','msg_A']]);
 expect([...backgroundAppendRoots({...doc,sessionData:{...doc.sessionData,segments:[{ids:['msg_A']}]}})]).toEqual([['msg_append','msg_B']]);
});

test('background append receipt survives reload without replacing original messages, changelists or undo segments',()=>{
 const base=snapshot(),receipt={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA',clientMessageId:'append-client',appendUserMsgId:'msg_queued',text:'Visualize masks',generation:3};
 const after=recordBackgroundAppend(base,receipt) as any;
 expect(after.sessionData.messages.find((m:any)=>m.id==='msg_A').meta.appendedPrompts).toEqual([expect.objectContaining({appendUserMsgId:'msg_queued',status:'queued',text:'Visualize masks'})]);
 expect(after.sessionData.messages.filter((m:any)=>m.id!=='msg_A')).toEqual(base.sessionData.messages.filter(m=>m.id!=='msg_A'));
 expect(after.sessionData.segments).toBe(base.sessionData.segments);expect(after.sessionData.meta).toBe(base.sessionData.meta);
 expect([...backgroundAppendRoots(JSON.parse(JSON.stringify(after)))]).toEqual([['msg_queued','msg_A']]);
 expect((recordBackgroundAppend(after,receipt) as any).sessionData.messages[0].meta.appendedPrompts).toHaveLength(1);
 expect(()=>recordBackgroundAppend(base,{...receipt,rootId:'msg_foreign'})).toThrow('no longer visible');
});

test('formal answer receipts survive stale export/reload without changing canonical bodies or Undo state',()=>{
 const base=snapshot(),combined={...round,finalAnswers:[{messageId:round.anchorId,text:'Main explanation'},{messageId:round.replyId,text:'PPT ready'}]};
 const saved=applyBackgroundRound(base,combined) as any;
 expect(saved.sessionData.messages.find((m:any)=>m.id===round.replyId).text).toBe(round.text);
 const restored=preserveBackgroundRounds(JSON.parse(JSON.stringify(saved)),base) as any;
 expect(restored.sessionData.meta.backgroundRounds[0].finalAnswers).toEqual(combined.finalAnswers);
 expect(restored.sessionData.messages.find((m:any)=>m.id===round.anchorId)).toEqual(base.sessionData.messages[1]);
 expect(restored.sessionData.segments).toEqual(base.sessionData.segments);
 const hidden={...base,sessionData:{...base.sessionData,segments:[{memberMsgIds:[round.rootId,round.anchorId]}]}};
 expect(applyBackgroundRound(hidden,combined)).toBe(hidden);
});

test('later observation cannot retarget one anchor to another root or move its native reply backwards',()=>{
 const original=applyBackgroundRound(snapshot(),round);
 expect(applyBackgroundRound(original,{...round,rootId:'msg_B',orderedIds:['msg_B',round.anchorId,round.replyId],observedAt:600,version:'b'.repeat(64)})).toBe(original);
 expect(applyBackgroundRound(original,{...round,replyId:round.anchorId,text:'Old waiting text',observedAt:600,version:'c'.repeat(64)})).toBe(original);
});

test('segment backing fences and an explicit foreign parent block both working and terminal projections',()=>{
 for(const variant of [
  {...snapshot(),sessionData:{...snapshot().sessionData,meta:{...snapshot().sessionData.meta,segmentBackingMessageIds:[round.anchorId]}}},
  {...snapshot(),sessionData:{...snapshot().sessionData,messages:snapshot().sessionData.messages.map(m=>m.id===round.anchorId?{...m,meta:{parentID:'msg_B'}}:m)}}
 ])expect(applyBackgroundRound(variant,round)).toBe(variant);
});

test('explicit cancelled append receipts do not keep an absent input queued after reload',()=>{
 const doc={sessionData:{messages:[{id:'msg_A',role:'user',meta:{appendedPrompts:[{appendUserMsgId:'msg_cancelled',status:'cancelled'},{appendUserMsgId:'msg_canceled',status:'canceled'},{appendUserMsgId:'msg_active',status:'queued'}]}}]}};
 expect([...backgroundAppendRoots(JSON.parse(JSON.stringify(doc)))]).toEqual([['msg_active','msg_A']]);
});

test.each(['queued','failed','rejected','cancelled','conflict','missing','hidden'])('persisted append parent admission %s',status=>{
 const base=snapshot(),receipt={appendUserMsgId:'msg_append',status:status==='conflict'?'queued':status};
 const messages=[
    {...base.sessionData.messages[0],meta:{appendedPrompts:status==='missing'?[]:[receipt]}},
    {role:'user',id:'msg_append',text:'Extra instruction'},
    {...base.sessionData.messages[1],meta:{parentID:'msg_append'}},
    {...base.sessionData.messages[2],meta:{appendedPrompts:status==='conflict'?[receipt]:[]}}
 ];
 const doc={...base,sessionData:{messages,segments:status==='hidden'?[{ids:['msg_A']}]:[],meta:{timelineMessageIds:messages.map(m=>m.id)}}};
 const observation={...round,orderedIds:['msg_A','msg_append',...round.orderedIds.slice(1)]};
 expect(canonicalBackgroundAnchor(doc,observation)).toBe(status==='queued');
 expect(retryBackgroundPublication(doc,observation)).toBe(status==='queued');
 expect(applyBackgroundRound(doc,observation,true)===doc).toBe(status!=='queued');
 expect(messages[2]).toMatchObject({meta:{parentID:'msg_append'}});
});
