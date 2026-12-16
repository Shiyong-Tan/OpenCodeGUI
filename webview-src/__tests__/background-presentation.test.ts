import { acceptBackgroundRootRepair, acceptForegroundHandoff, settleForegroundHandoff, acceptBackgroundRound, hydrateBackgroundRounds, projectBackgroundMessage, isBackgroundBacking, discoverBackgroundScopes } from '../continuation/background-presentation';
import type { BackgroundRound } from '../../src/background/BackgroundProtocol';
const working:BackgroundRound={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA',replyId:'msg_anchorA',parentId:'msg_A',phase:'working',text:'Working in background',createdAt:100,observedAt:200,
    version:'a'.repeat(64),orderedIds:['msg_A','msg_anchorA','msg_B','msg_replyB'],childIds:['ses_childA'],children:[{sessionId:'ses_childA',title:'Make PPT',text:'Writing slides',tools:[]}]};
function fixture(){
    const messages=[{id:'msg_A',role:'user',text:'Make PPT'}, {id:'msg_anchorA',role:'assistant',text:'Working in background',meta:{isThinking:false,timeCreated:100}},
        {id:'msg_B',role:'user',text:'New task'}, {id:'msg_replyB',role:'assistant',text:'B progress',meta:{isThinking:true}}];
    const s={timeline:messages.map(m=>m.id),messagesById:new Map(messages.map(m=>[m.id,m])),hiddenSet:new Set<string>(),segmentsByNoticeKey:new Map(),backgroundRounds:[] as BackgroundRound[],inFlight:true,thinkingId:'msg_replyB'};
    const write=jest.fn((m:any,after?:string)=>{s.messagesById.set(m.id,m);s.timeline.splice(after?s.timeline.indexOf(after):s.timeline.length,0,m.id);});
    return {s,write};
}
test('one original bubble keeps background cards while a new foreground prompt and send state remain independent',()=>{
    const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!,foreground=f.s.messagesById.get('msg_replyB')!;
    expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({id:'msg_anchorA',text:working.text,meta:{isThinking:true,subagents:[{agentSessionId:'ses_childA'}]}});
    expect(anchor.meta!.isThinking).toBe(false);expect(projectBackgroundMessage(f.s,foreground)).toBe(foreground);expect(f.s.thinkingId).toBe('msg_replyB');expect(f.s.inFlight).toBe(true);
    const final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',parentId:'msg_reportA',text:'[Download PPT](Reports/result.pptx)',completedAt:350,observedAt:400,
        version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_reportA','msg_resultA'],children:[]};
    expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({id:'msg_anchorA',text:final.text,meta:{isThinking:false,subagents:[]}});
    expect(isBackgroundBacking(f.s,f.s.messagesById.get('msg_resultA')!)).toBe(true);expect(f.s.messagesById.get('msg_replyB')).toBe(foreground);
    expect(anchor.text).toBe('Working in background');expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(false);
});

test('a published final replaces progress while a newly submitted optimistic prompt is outside its native read',()=>{
    const f=fixture(),anchor=f.s.messagesById.get(working.anchorId)!;
    expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(true);
    const local={id:'local-new',role:'user',text:'Next task'},thinking={id:'tmp:new',role:'assistant',text:'',meta:{isThinking:true}};
    for(const m of [local,thinking]){f.s.messagesById.set(m.id,m as any);f.s.timeline.push(m.id);}
    const before=[...f.s.timeline];
    const final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',parentId:'msg_reportA',text:'Tutorial ready',completedAt:350,observedAt:400,
        version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_reportA','msg_resultA'],children:[]};
    expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);
    expect(f.s.timeline).toEqual(before); // No guessed position relative to the new command.
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({text:'Tutorial ready',meta:{isThinking:false,statusText:''}});
    expect(f.s.inFlight).toBe(true);expect(f.s.thinkingId).toBe('msg_replyB');
    expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(false);
    const restored=fixture();restored.s.timeline=[...before];
    for(const m of [local,thinking])restored.s.messagesById.set(m.id,m as any);
    hydrateBackgroundRounds('ses_A',restored.s,JSON.parse(JSON.stringify(f.s.backgroundRounds)));
    expect(projectBackgroundMessage(restored.s,restored.s.messagesById.get(anchor.id)!)).toMatchObject({text:'Tutorial ready',meta:{isThinking:false}});
});

test('durably accepted final projects despite a different local display order without moving existing history',()=>{
 const f=fixture();expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(true);
 f.s.timeline=['msg_A','msg_anchorA','msg_replyB','msg_B'];
 const before=[...f.s.timeline];
 const final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',text:'Verified final',completedAt:350,observedAt:400,
  version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_resultA'],children:[]};
 expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);
 expect(f.s.timeline).toEqual(before);expect(f.write).not.toHaveBeenCalled();
 expect(projectBackgroundMessage(f.s,f.s.messagesById.get('msg_anchorA')!)).toMatchObject({text:'Verified final',meta:{isThinking:false}});
});

test('a persisted receipt cannot acquire a foreign backing record or hidden reply despite a projection-only fallback',()=>{
 for(const variant of ['foreign','hidden','segment','reversed','own-reversed']){
  const f=fixture(),final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',text:'Final',completedAt:350,observedAt:400,
   version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_resultA'],children:[]};
  if(variant==='foreign')f.s.messagesById.set('msg_resultA',{id:'msg_resultA',role:'assistant',text:'Other task',meta:{parentID:'msg_B'}} as any);
  if(variant==='hidden')f.s.hiddenSet.add('msg_resultA');
  if(variant==='segment')f.s.segmentsByNoticeKey.set('undo',{memberMsgIds:['msg_resultA']});
  if(variant==='reversed')f.s.timeline=['msg_anchorA','msg_A','msg_B','msg_replyB'];
  if(variant==='own-reversed'){
   f.s.messagesById.set('msg_middle',{id:'msg_middle',role:'assistant',text:'Earlier formal answer'});
   f.s.timeline=['msg_A','msg_middle','msg_anchorA','msg_B','msg_replyB'];
   final.orderedIds.splice(2,0,'msg_middle');
   final.finalAnswers=[{messageId:'msg_anchorA',text:'Plan'},{messageId:'msg_middle',text:'Earlier formal answer'},{messageId:'msg_resultA',text:'Final'}];
  }
  const deny=jest.fn();expect(acceptBackgroundRound('ses_A',f.s,final,f.write,deny)).toBe(false);
  expect(deny).toHaveBeenCalled();expect(f.s.backgroundRounds).toEqual([]);expect(f.write).not.toHaveBeenCalled();
 }
});

test('migration discovers only visible explicit native user-parent bindings',()=>{
    const f=fixture();f.s.messagesById.get('msg_anchorA')!.meta= {isThinking:false,parentID:'msg_A'} as any;
    expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([{sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA'}]);
    f.s.hiddenSet.add('msg_A');expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([]);
    f.s.hiddenSet.clear();f.s.messagesById.get('msg_anchorA')!.meta={backgroundReply:{anchorId:'msg_old'},parentID:'msg_A'} as any;
    expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([]);
});
test('reload restores the same projection and hidden anchors never acquire updates',()=>{
    const f=fixture();hydrateBackgroundRounds('ses_A',f.s,[working]);
    expect(projectBackgroundMessage(f.s,f.s.messagesById.get('msg_anchorA')!).meta!.isThinking).toBe(true);
    f.s.hiddenSet.add('msg_anchorA');expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(false);
    expect(projectBackgroundMessage(f.s,f.s.messagesById.get('msg_anchorA')!).meta!.isThinking).toBe(false);
    const other=fixture();hydrateBackgroundRounds('ses_other',other.s,[working]);expect(projectBackgroundMessage(other.s,other.s.messagesById.get('msg_anchorA')!).meta!.isThinking).toBe(false);
});

test('a follow-up bubble shares completion time without duplicating the original report or clearing foreground work',()=>{
    const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!,followup=f.s.messagesById.get('msg_replyB')!;
    followup.meta!.isThinking=false;
    const alias:BackgroundRound={...working,rootId:'msg_B',anchorId:'msg_replyB',replyId:'msg_replyB',parentId:'msg_B',text:'B progress'};
    expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(true);
    expect(acceptBackgroundRound('ses_A',f.s,alias,f.write)).toBe(true);
    const final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',parentId:'msg_reportA',text:'Notebook ready',completedAt:450,observedAt:500,
        version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_reportA','msg_resultA'],children:[]};
    const aliasFinal:BackgroundRound={...alias,phase:'complete',completedAt:450,observedAt:500,version:'c'.repeat(64),children:[],orderedIds:final.orderedIds};
    expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);expect(acceptBackgroundRound('ses_A',f.s,aliasFinal,f.write)).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({text:'Notebook ready',meta:{isThinking:false,statusText:'',timeCompleted:450}});
    expect(projectBackgroundMessage(f.s,followup)).toMatchObject({text:'B progress',meta:{isThinking:false,statusText:'',timeCompleted:450}});
    expect(f.write).toHaveBeenCalledTimes(1);expect(isBackgroundBacking(f.s,followup)).toBe(false);
    expect(f.s.inFlight).toBe(true);expect(f.s.thinkingId).toBe('msg_replyB');
    const restored=fixture();restored.s.messagesById.get('msg_replyB')!.meta!.isThinking=false;
    hydrateBackgroundRounds('ses_A',restored.s,JSON.parse(JSON.stringify(f.s.backgroundRounds)));
    expect(projectBackgroundMessage(restored.s,restored.s.messagesById.get('msg_replyB')!)).toMatchObject({meta:{isThinking:false,timeCompleted:450}});
});

test('reload discovers a folded steer reply through the explicit original append root',()=>{
 const f=fixture();f.s.messagesById.get('msg_A')!.meta={appendedPrompts:[{appendUserMsgId:'msg_append',status:'applied'}]} as any;
 f.s.messagesById.get('msg_anchorA')!.meta={parentID:'msg_append'} as any;
 expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([{sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA'}]);
 f.s.hiddenSet.add('msg_A');expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([]);
});


test('chatDone handoff renders pending on the first frame, then replaces text only with persisted result',()=>{
    const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!,other=f.s.messagesById.get('msg_replyB')!;
    expect(acceptForegroundHandoff('ses_A',f.s,anchor.id,{...working,round:working})).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({meta:{isThinking:true,subagents:[{agentSessionId:'ses_childA'}]}});
    expect(anchor.meta!.isThinking).toBe(false);expect(projectBackgroundMessage(f.s,other)).toBe(other);
    const final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',parentId:'msg_reportA',text:'Final answer',completedAt:350,observedAt:400,version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_reportA','msg_resultA'],children:[]};
    expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({text:'Final answer',meta:{isThinking:false}});
    expect(acceptForegroundHandoff('ses_A',f.s,anchor.id,working)).toBe(false);
    expect(f.s.thinkingId).toBe('msg_replyB');expect(f.s.inFlight).toBe(true);
    const restored=fixture();hydrateBackgroundRounds('ses_A',restored.s,JSON.parse(JSON.stringify(f.s.backgroundRounds)));
    expect(projectBackgroundMessage(restored.s,restored.s.messagesById.get(anchor.id)!)).toMatchObject({text:'Final answer',meta:{isThinking:false}});
});
test('unknown background status keeps the bubble checking without mutating its sealed main turn',()=>{
    const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!;
    expect(acceptForegroundHandoff('ses_A',f.s,anchor.id,working)).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({meta:{isThinking:true,statusText:'Confirming background task status'}});
    expect(settleForegroundHandoff('ses_A',f.s,{...working,rootId:'msg_B',terminal:true})).toBe(false);
    expect(settleForegroundHandoff('ses_A',f.s,{...working,sessionId:'ses_B',terminal:true})).toBe(false);
    expect(settleForegroundHandoff('ses_A',f.s,{...working,terminal:true})).toBe(true);
    expect(projectBackgroundMessage(f.s,anchor)).toBe(anchor);
    f.s.hiddenSet.add(anchor.id);expect(acceptForegroundHandoff('ses_A',f.s,anchor.id,working)).toBe(false);
});

test('an invalid or foreign handoff round cannot partially mutate a sealed bubble',()=>{
 const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!,before=JSON.stringify(anchor);
 expect(acceptForegroundHandoff('ses_A',f.s,anchor.id,{...working,round:{...working,rootId:'msg_foreign'}})).toBe(false);
 expect(acceptForegroundHandoff('ses_A',f.s,anchor.id,{...working,round:{invalid:true}})).toBe(false);
 expect(JSON.stringify(anchor)).toBe(before);
});

test('latest formal answer renders with earlier answers folded while history and foreground stay independent',()=>{
 const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!,raw=anchor.text,other=f.s.messagesById.get('msg_replyB')!;
 const final:BackgroundRound={...working,phase:'complete',replyId:'msg_resultA',parentId:'msg_reportA',text:'Supplement',completedAt:350,observedAt:400,version:'b'.repeat(64),orderedIds:[...working.orderedIds,'msg_reportA','msg_resultA'],children:[],finalAnswers:[{messageId:anchor.id,text:'Complete explanation'},{messageId:'msg_resultA',text:'Supplement'}]};
 expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);
 expect(projectBackgroundMessage(f.s,anchor)).toMatchObject({text:'Supplement',meta:{isThinking:false,previousAnswers:[{messageId:anchor.id,text:'Complete explanation'}]}});
 expect(f.s.messagesById.get('msg_resultA')!.text).toBe('Supplement');expect(anchor.text).toBe(raw);expect(projectBackgroundMessage(f.s,other)).toBe(other);
 expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);expect(f.write).toHaveBeenCalledTimes(1);
 const restored=fixture();hydrateBackgroundRounds('ses_A',restored.s,JSON.parse(JSON.stringify(f.s.backgroundRounds)));
 expect(projectBackgroundMessage(restored.s,restored.s.messagesById.get(anchor.id)!)).toMatchObject({text:'Supplement',meta:{previousAnswers:[{messageId:anchor.id,text:'Complete explanation'}]}});
 expect(isBackgroundBacking(f.s,{id:'msg_resultA'})).toBe(true);
});
test('formal answer receipts reject duplicates, foreign IDs and inverted ordering',()=>{
 const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!;
 for(const ids of [['msg_foreign'],['msg_anchorA','msg_anchorA'],['msg_B','msg_anchorA']]){
  expect(()=>acceptBackgroundRound('ses_A',f.s,{...working,finalAnswers:ids.map(messageId=>({messageId,text:'formal'}))},f.write)).toThrow();
 }
 expect(projectBackgroundMessage(f.s,anchor)).toBe(anchor);
});

test('reload rechecks an old completed round even when the snapshot anchor has no parentID',()=>{
 const f=fixture();f.s.backgroundRounds=[{...working,phase:'complete',completedAt:300}];
 expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([{sessionId:'ses_A',rootId:working.rootId,anchorId:working.anchorId}]);
 f.s.hiddenSet.add(working.rootId);expect(discoverBackgroundScopes('ses_A',f.s)).toEqual([]);
 f.s.hiddenSet.clear();expect(discoverBackgroundScopes('ses_B',f.s)).toEqual([]);
});

test('a persisted root repair updates only its own idle session, without changing foreground bindings',()=>{
 const f=fixture(),ids=['msg_A','msg_anchorA','msg_B','msg_replyB','msg_ownA','msg_newB','msg_newAnchor','msg_reportNew','msg_finalNew'];
 const old:BackgroundRound={...working,phase:'complete',replyId:'msg_finalNew',parentId:'msg_reportNew',text:'New findings',completedAt:350,observedAt:400,orderedIds:ids};
 const wrong={id:old.replyId,role:'assistant',text:old.text,meta:{backgroundReply:{rootId:old.rootId,anchorId:old.anchorId},parentID:old.parentId}};
 f.s.messagesById.set(wrong.id,wrong as any);f.s.timeline.push(wrong.id);f.s.backgroundRounds=[old];
 const source:BackgroundRound={...old,ownershipRevision:2,replyId:'msg_ownA',parentId:'msg_A',text:'A findings',observedAt:500,version:'b'.repeat(64)};
 const recovered:BackgroundRound={...old,ownershipRevision:2,rootId:'msg_newB',anchorId:'msg_newAnchor',observedAt:500,version:'c'.repeat(64)};
 const proof={sessionId:'ses_A',rootId:'msg_newB',anchorId:'msg_newAnchor',sourceRootId:'msg_A',sourceAnchorId:'msg_anchorA',sourceVersion:old.version,claimedReplyId:old.replyId,replyText:old.text,parentId:old.parentId,rootText:'New request',anchorText:'New underway',rootCreatedAt:200,anchorCreatedAt:250,orderedIds:ids};
 const write=(m:any)=>f.s.messagesById.set(m.id,m);
 expect(acceptBackgroundRootRepair('ses_B',f.s,proof,source,recovered,write)).toBe(false);
 (f.s as any).backendTurnInFlight=true;expect(acceptBackgroundRootRepair('ses_A',f.s,proof,source,recovered,write)).toBe(false);
 (f.s as any).backendTurnInFlight=false;
 expect(acceptBackgroundRootRepair('ses_A',f.s,proof,source,recovered,write)).toBe(true);
 expect(f.s.messagesById.get('msg_newB')?.text).toBe('New request');expect(f.s.thinkingId).toBe('msg_replyB');
 expect(projectBackgroundMessage(f.s,f.s.messagesById.get('msg_anchorA')!).text).toBe('A findings');
 expect(projectBackgroundMessage(f.s,f.s.messagesById.get('msg_newAnchor')!).text).toBe('New findings');
});

test('missing-summary completion stops animation, retains child evidence and survives reload without replacing canonical text',()=>{
 const f=fixture(),anchor=f.s.messagesById.get('msg_anchorA')!;
 const missing:BackgroundRound={...working,phase:'complete',completionNotice:'missing_summary',children:[],completedAt:350,reports:[{messageId:'msg_reportA',sessionId:'ses_childA',title:'PPT task',text:'Actual child report',outcome:'completed'}],orderedIds:[...working.orderedIds,'msg_reportA']};
 expect(acceptBackgroundRound('ses_A',f.s,missing,f.write)).toBe(true);
 const shown=projectBackgroundMessage(f.s,anchor);expect(shown).toMatchObject({text:'Subtasks finished. The main agent did not provide a final summary.',meta:{isThinking:false,backgroundReports:[{text:'Actual child report'}]}});
 expect(anchor.text).toBe('Working in background');
 const restored=fixture();hydrateBackgroundRounds('ses_A',restored.s,JSON.parse(JSON.stringify(f.s.backgroundRounds)));
 expect(projectBackgroundMessage(restored.s,restored.s.messagesById.get('msg_anchorA')!)).toMatchObject({meta:{isThinking:false,backgroundReports:[{text:'Actual child report'}]}});
});

test.each(['complete','failed','working'] as const)('verified foreground reuse after a %s round respects invocation ownership',phase=>{
    const f=fixture();
    const session={...f.s,lastTurnUserId:'msg_B',backgroundRounds:[{...working,phase,completedAt:phase==='working'?undefined:190}]};
    const agent={agentSessionId:'ses_childA',ownerUserMsgId:'msg_B',startedAt:110,state:'running'};
    const foreground={id:'msg_replyB',role:'assistant',meta:{isThinking:true,subagents:[agent]}};
    expect(projectBackgroundMessage(session,foreground).meta?.subagents).toEqual(phase==='working'?[]:[agent]);
    expect(projectBackgroundMessage({...session,lastTurnUserId:'msg_other'},foreground).meta?.subagents).toEqual([]);
});

test('a completed background task cannot hide a newer foreground invocation reusing its child',()=>{
    const f=fixture();
    const terminal:BackgroundRound={...working,phase:'complete',children:[],completedAt:190};
    expect(acceptBackgroundRound('ses_A',f.s,terminal,f.write)).toBe(true);
    const agent={agentSessionId:'ses_childA',startedAt:220,title:'New task'};
    const foreground={id:'msg_replyB',role:'assistant',meta:{parentID:'msg_B',subagents:[agent]}};
    expect(projectBackgroundMessage(f.s,foreground).meta?.subagents).toEqual([agent]);
    expect(projectBackgroundMessage(f.s,{...foreground,meta:{subagents:[{...agent,startedAt:110}]}}).meta?.subagents).toEqual([]);
});

test('a persisted append user and its original prompt share one live and restored final',()=>{
    const setup=()=>{
        const f=fixture();
        f.s.messagesById.get('msg_A')!.meta={appendedPrompts:[{appendUserMsgId:'msg_append',status:'queued'}]} as any;
        f.s.messagesById.set('msg_append',{id:'msg_append',role:'user',text:'Extra instruction'});
        f.s.timeline.splice(1,0,'msg_append');
        f.s.messagesById.get('msg_anchorA')!.meta={parentID:'msg_append'} as any;
        return f;
    };
    const f=setup(),orderedIds=['msg_A','msg_append','msg_anchorA','msg_B','msg_replyB','msg_report','msg_final'];
    const pending={...working,parentId:'msg_append',orderedIds};
    const final:BackgroundRound={...pending,phase:'complete',replyId:'msg_final',parentId:'msg_report',text:'Complete result',children:[],completedAt:400,version:'c'.repeat(64)};
    expect(acceptBackgroundRound('ses_A',f.s,pending,f.write)).toBe(true);
    expect(acceptBackgroundRound('ses_A',f.s,final,f.write)).toBe(true);
    const restored=setup();
    hydrateBackgroundRounds('ses_A',restored.s,JSON.parse(JSON.stringify(f.s.backgroundRounds)));
    for(const {s} of [f,restored]){
        expect(discoverBackgroundScopes('ses_A',s)).toEqual([{sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA'}]);
        expect(projectBackgroundMessage(s,s.messagesById.get('msg_anchorA')!)).toMatchObject({text:final.text,meta:{isThinking:false,parentID:'msg_append'}});
        expect(projectBackgroundMessage(s,s.messagesById.get('msg_replyB')!).text).toBe('B progress');
    }
});

test('a folded append receipt on B prevents borrowing its anchor for A',()=>{
    const f=fixture();
    f.s.messagesById.get('msg_B')!.meta={appendedPrompts:[{appendUserMsgId:'msg_append',status:'seen'}]} as any;
    f.s.messagesById.get('msg_anchorA')!.meta={parentID:'msg_append'} as any;
    expect(acceptBackgroundRound('ses_A',f.s,working,f.write)).toBe(false);
    expect(f.write).not.toHaveBeenCalled();
});

test('reload retains and discovers every visible prompt across the former 32-entry boundary',()=>{
 const f=fixture();
 const rounds=Array.from({length:65},(_,i)=>{
    const rootId='msg_root'+i,anchorId='msg_anchor'+i;
    f.s.timeline.push(rootId,anchorId);
    f.s.messagesById.set(rootId,{id:rootId,role:'user',text:'Work'});
    f.s.messagesById.set(anchorId,{id:anchorId,role:'assistant',text:'Checking'});
    return {...working,rootId,anchorId,parentId:rootId,replyId:anchorId,orderedIds:[rootId,anchorId]};
 });
 hydrateBackgroundRounds('ses_A',f.s,rounds);
 expect(f.s.backgroundRounds).toHaveLength(65);
 expect(discoverBackgroundScopes('ses_A',f.s).map(s=>s.rootId)).toEqual(rounds.map(r=>r.rootId));
});
