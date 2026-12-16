import { BackgroundRoundReader } from '../background/BackgroundRoundReader';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';
import { NativeMessageAssociations } from '../association/NativeMessageAssociations';
import { internalTaskPrompt } from '../association/ReplyMetadata';
const scope={sessionId:'ses_parent',rootId:'msg_A',anchorId:'msg_anchorA'};
const receipt={schemaVersion:1 as const,integrationId:'a'.repeat(64),parentSessionId:'ses_parent',rootId:'msg_A',assistantId:'msg_startA',callId:'call_ses_childA',childSessionId:'ses_childA',taskId:'task_A',attemptId:'attempt_A',alertId:'alert_A',messageId:'msg_alertA'};
function fixture(){
    let now=100;const record=(id:string,type:string,extra:Record<string,unknown>={})=>message({id,type,time:{created:++now},...(type==='assistant'?{content:[]}:{}),...extra},scope.sessionId);
    const assistant=(id:string,text:string,child?:string)=>record(id,'assistant',{content:[{type:'text',text},...(child?[{type:'tool',id:'call_'+child,name:'subagent',state:{status:'completed',input:{},metadata:{sessionID:child,status:'running'},content:[]}}]:[])]});
    const report=(id:string,childID:string)=>record(id,'synthetic',{metadata:{source:'subagent',childID,state:'completed'},description:'Finished'});
    let rows=[record('msg_A','user'),assistant('msg_startA','Starting','ses_childA'),assistant('msg_anchorA','Working in background'),record('msg_idleA','idle',{outcome:'succeeded'})];
    let active:Record<string,string>={ses_childA:'running'};
    const getSession=jest.fn(async(id:string)=>({id,parentId:id==='ses_parent'?undefined:'ses_parent',location:{directory:'D:/workspace'},native:{time:{updated:now}},title:id}));
    const messages=jest.fn(async(id:string,input:any)=>{
        if(id!=='ses_parent')return {items:[]};
        const data=[...rows].reverse(),offset=input.cursor?Number(input.cursor):0,items=data.slice(offset,offset+input.limit);
        return {items,...(offset+items.length<data.length?{next:String(offset+items.length)}:{})};
    });
    const backend={transport:{connection:{directory:'D:/workspace'}},sessions:{getSession,messages},controls:{active:async()=>active}} as unknown as V2Backend;
    return {backend,record,assistant,report,getSession,messages,rows:()=>rows,push:(...items:typeof rows)=>rows.push(...items),active:(value:typeof active)=>active=value};
}

test('a final anchor after the child report still publishes a terminal receipt on first observation and reload',async()=>{
    const f=fixture();
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_result','Verified final summary'),f.record('msg_lastIdle','idle',{outcome:'succeeded'}));
    f.active({});
    const finalScope={...scope,anchorId:'msg_result'};
    for(const reader of [new BackgroundRoundReader(),new BackgroundRoundReader()]){
        expect(await reader.read(f.backend,[finalScope],new Map([['msg_result','msg_A']]))).toEqual([
            expect.objectContaining({rootId:'msg_A',anchorId:'msg_result',replyId:'msg_result',phase:'complete',text:'Verified final summary',children:[]})
        ]);
    }
});
test('an early final remains a background projection while a later prompt keeps its independent native owner',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    const first=(await reader.read(f.backend,[scope]))[0];expect(first).toMatchObject({phase:'working',anchorId:'msg_anchorA',replyId:'msg_anchorA',children:[{sessionId:'ses_childA'}]});
    f.push(f.record('msg_B','user'),f.assistant('msg_replyB','Reply to B'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope]))[0].text).toBe('Working in background');
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_resultA','The PPT is ready'),f.record('msg_doneA','idle',{outcome:'succeeded'}));f.active({ses_parent:'running'});
    const complete=(await reader.read(f.backend,[scope]))[0];expect(complete).toMatchObject({phase:'complete',replyId:'msg_resultA',text:'The PPT is ready',parentId:'msg_reportA',children:[]});
    expect(complete.orderedIds).toEqual(f.rows().map(r=>r.id));expect(reader.reportRoot('ses_parent','ses_childA')).toBeUndefined();
    expect(reader.messageRoot('ses_parent','msg_reportA')).toBe('msg_A');
    expect(reader.messageRoot('ses_parent','msg_replyB')).toBe('msg_B');
});

test('shared declared presentation agrees with history while declared calls never become file proof',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    const associations=new NativeMessageAssociations();
    Object.assign(f.backend,{associations});
    f.push(f.record('msg_B','user',internalTaskPrompt('PDF fonts','ses_parent','msg_B')),f.assistant('msg_startB','PDF fonts dispatched','ses_childB'),f.assistant('msg_anchorB','Fonts working'));
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_toolA','',undefined));
    f.push(f.report('msg_reportB','ses_childB'),f.assistant('msg_coderB','<!-- oc-ui:reply-to=msg_B -->\nRebuilding the PDF typography','ses_coderB'));
    f.push(f.report('msg_reportCoder','ses_coderB'),f.assistant('msg_doneB','<!-- oc-ui:reply-to=msg_B -->\nThe updated PDF is ready'),f.record('msg_idleDone','idle',{outcome:'succeeded'}));
    for(const row of f.rows())if(row.kind==='assistant')(row.native.time as {completed?:number}).completed=row.createdAt+1;
    f.active({});
    const b={sessionId:'ses_parent',rootId:'msg_B',anchorId:'msg_anchorB'};
    const rounds=await reader.read(f.backend,[scope,b]);
    expect(rounds.find(r=>r.rootId==='msg_B')).toMatchObject({phase:'complete',replyId:'msg_doneB'});
    expect(reader.messageRoot('ses_parent','msg_doneB')).toBe('msg_B');
    const proof=reader.changeProof('ses_parent')!;
    expect(proof.owners.has('msg_coderB')).toBe(false);
    expect(proof.owners.has('msg_doneB')).toBe(false);
    expect(proof.children.find(c=>c.childId==='ses_coderB')).toMatchObject({ambiguous:true});
    const replay=await associations.resolve('ses_parent',f.rows());
    expect(replay.roots.get('msg_doneB')).toBe(reader.messageRoot('ses_parent','msg_doneB'));
});

test('queued exception inspection and final result remain in A through B/C and reader reload',async()=>{
    const f=fixture(),lookup=jest.fn(async(_session:string,id:string)=>id==='msg_alertA'?receipt:undefined),reader=new BackgroundRoundReader(lookup);
    await reader.read(f.backend,[scope]);
    f.push(f.record('msg_B','user'),f.assistant('msg_B_reply','B answer'),f.record('msg_B_idle','idle',{outcome:'succeeded'}),f.record('msg_C','user'),f.assistant('msg_C_reply','C answer'),f.record('msg_C_idle','idle',{outcome:'succeeded'}));
    f.push(f.record('msg_alertA','synthetic',{metadata:{source:'supervisor',rootId:'msg_C'}}),f.assistant('msg_A_check','Checked original process'),f.record('msg_A_check_idle','idle',{outcome:'succeeded'}));
    const progress=(await reader.read(f.backend,[scope]))[0];
    expect(progress).toMatchObject({rootId:'msg_A',text:'Checked original process',replyId:'msg_A_check',parentId:'msg_alertA',phase:'working'});
    expect(reader.messageRoot('ses_parent','msg_B_reply')).toBe('msg_B');expect(reader.messageRoot('ses_parent','msg_C_reply')).toBe('msg_C');
    expect((await new BackgroundRoundReader(lookup).read(f.backend,[scope]))[0]).toMatchObject({text:'Checked original process'});
    f.push(f.report('msg_finished','ses_childA'),f.assistant('msg_A_final','Deliverable ready'),f.record('msg_A_final_idle','idle',{outcome:'succeeded'}));f.active({});
    expect((await reader.read(f.backend,[scope]))[0]).toMatchObject({phase:'complete',text:'Deliverable ready',replyId:'msg_A_final'});
});

test('missing or invocation-mismatched receipt cannot overwrite the original bubble',async()=>{
    for(const proof of [undefined,{...receipt,callId:'call_unrelated'}]){
        const f=fixture(),reader=new BackgroundRoundReader(async()=>proof);
        await reader.read(f.backend,[scope]);
        f.push(f.record('msg_B','user'),f.record('msg_alertA','synthetic',{metadata:{source:'supervisor',rootId:'msg_A'}}),f.assistant('msg_bad','Wrong owner'));
        expect((await reader.read(f.backend,[scope]))[0].text).toBe('Working in background');
    }
});
test('two background rounds finish out of order without borrowing the other reply or child',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();f.push(f.record('msg_B','user'),f.assistant('msg_startB','Starting B','ses_childB'),f.assistant('msg_anchorB','B working'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.active({ses_childA:'running',ses_childB:'running'});const other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    expect((await reader.read(f.backend,[scope,other])).map(r=>r.childIds)).toEqual([['ses_childA'],['ses_childB']]);
    f.push(f.report('msg_reportB','ses_childB'),f.assistant('msg_resultB','B complete'),f.record('msg_doneB','idle',{outcome:'succeeded'}));f.active({ses_childA:'running'});
    const [a,b]=await reader.read(f.backend,[scope,other]);expect(a.phase).toBe('working');expect(b).toMatchObject({phase:'complete',text:'B complete'});
});
test('a child report or tool-only execution cannot seal an older waiting message as the final report',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();await reader.read(f.backend,[scope]);f.active({});
    f.push(f.report('msg_reportA','ses_childA'),f.record('msg_doneA','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope]))[0].phase).toBe('summarizing');
    f.push(f.record('msg_toolOnly','assistant'),f.record('msg_idleAgain','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope]))[0].phase).not.toBe('complete');
});
test('completed child work before the anchor produces only a terminal receipt; unrelated roots and foreign children stay rejected',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    const last=f.rows().splice(2);f.push(f.report('msg_beforeAnchor','ses_childA'),...last);f.active({});
    expect(await reader.read(f.backend,[scope])).toEqual([expect.objectContaining({anchorId:scope.anchorId,replyId:scope.anchorId,phase:'complete',children:[]})]);
    await expect(reader.read(f.backend,[{...scope,anchorId:'msg_wrong'}])).resolves.toEqual([]);
    const foreign=fixture();foreign.getSession.mockImplementation(async(id:string)=>({id,parentId:'ses_foreign',location:{directory:'D:/workspace'},native:{time:{updated:1}},title:id}));
    await expect(new BackgroundRoundReader().read(foreign.backend,[scope])).rejects.toThrow('ancestry');
});

test('a nested running descendant prevents closure, and its sealed waiting reply cannot become the final result',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    f.getSession.mockImplementation(async(id:string)=>({id,parentId:id==='ses_parent'?undefined:id==='ses_nested'?'ses_childA':'ses_parent',location:{directory:'D:/workspace'},native:{time:{updated:1}},title:id}));
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_waiting','Waiting for nested work'),f.record('msg_waitIdle','idle',{outcome:'succeeded'}));f.active({ses_nested:'running'});
    const waiting=(await reader.read(f.backend,[scope]))[0];expect(waiting).toMatchObject({phase:'working',replySealed:true,children:[{sessionId:'ses_nested'}]});
    f.active({});const checkpoint={...scope,waitingReplyId:'msg_waiting'};
    expect((await reader.read(f.backend,[checkpoint]))[0].phase).toBe('summarizing');
    f.push(f.report('msg_reportAgain','ses_childA'),f.assistant('msg_result','Nested work verified'),f.record('msg_lastIdle','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[checkpoint]))[0]).toMatchObject({phase:'complete',text:'Nested work verified'});
});

test('unresolved child reuse across roots stays uncertain instead of attributing a completion to either task',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();f.push(f.record('msg_B','user'),f.assistant('msg_startB','Reused child','ses_childA'),f.assistant('msg_anchorB','B waiting'));
    f.push(f.report('msg_report','ses_childA'),f.assistant('msg_unknown','Ambiguous report'),f.record('msg_idle','idle',{outcome:'succeeded'}));f.active({});
    const rows=await reader.read(f.backend,[scope,{...scope,rootId:'msg_B',anchorId:'msg_anchorB'}]);
    expect(rows.map(r=>r.phase)).toEqual(['working','working']);expect(reader.reportRoot('ses_parent','ses_childA')).toBe('unknown');
});

test('an explicit follow-up to the same running child preserves the original result owner and closes both waiting bubbles',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader(),other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    await reader.read(f.backend,[scope]);
    const followup=f.assistant('msg_followup','Ask for progress','ses_childA');
    (followup.tools[0].native!.state as any).input={sessionID:'ses_childA'};
    f.push(f.record('msg_B','user'),followup,f.assistant('msg_anchorB','Progress requested'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope,other])).map(r=>r.phase)).toEqual(['working','working']);
    expect(reader.reportRoot('ses_parent','ses_childA')).toBe('msg_A');
    f.push(f.report('msg_codingDone','ses_childA'),f.assistant('msg_review','Review results','ses_review'));
    f.active({ses_review:'running'});
    expect((await reader.read(f.backend,[scope,other])).map(r=>r.phase)).toEqual(['working','working']);
    f.push(f.report('msg_reviewDone','ses_review'),f.assistant('msg_ready','The notebook is ready'),f.record('msg_readyIdle','idle',{outcome:'succeeded'}));f.active({});
    const [a,b]=await reader.read(f.backend,[scope,other]);
    expect(a).toMatchObject({phase:'complete',replyId:'msg_ready',parentId:'msg_reviewDone',text:'The notebook is ready'});
    expect(b).toMatchObject({phase:'complete',replyId:'msg_anchorB',text:'Progress requested',completedAt:a.completedAt});
    expect(reader.messageRoot('ses_parent','msg_ready')).toBe('msg_A');
    // Reload and monitoring only the follow-up bubble must retain the same native owner.
    expect((await new BackgroundRoundReader().read(f.backend,[other]))[0]).toMatchObject({phase:'complete',replyId:'msg_anchorB'});
});

test('same-root follow-ups do not leave an extra unresolved invocation after one native idle report',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    const followup=f.assistant('msg_update','Continue','ses_childA');
    (followup.tools[0].native!.state as any).input={sessionID:'ses_childA'};
    f.rows().splice(2,0,followup);
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_ready','Ready'),f.record('msg_done','idle',{outcome:'succeeded'}));f.active({});
    expect((await reader.read(f.backend,[scope]))[0]).toMatchObject({phase:'complete',text:'Ready'});
});

test('a completed legacy blocking dispatch is not revived as a native background task after reload',async()=>{
    const f=fixture(),old=f.rows()[1];
    f.rows()[1]=f.record(old.id,'assistant',{content:[{type:'tool',id:'call_legacy',name:'supervisor_dispatch',state:{status:'completed',input:{},content:[{type:'text',text:JSON.stringify({event:'completed',phase:'terminal',childSessionId:'ses_oldLegacy',health:'ended'})}]}}]});
    f.active({});
    const result=await new BackgroundRoundReader().read(f.backend,[scope]);
    expect(result).toMatchObject([{phase:'complete',replyId:'msg_anchorA',text:'Working in background',childIds:[]}]);
    expect(f.getSession.mock.calls.some(([id])=>id==='ses_oldLegacy')).toBe(false);
});

test('a delivered A forwarding evidence to B does not inherit B completion, including an old waiting checkpoint',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader(),other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    f.push(f.record('msg_B','user'),f.assistant('msg_startB','B','ses_childB'),f.assistant('msg_anchorB','B running'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.push(f.report('msg_doneA','ses_childA'));
    const forwarding=f.assistant('msg_forward','Share the result','ses_childB');
    (forwarding.tools[0].native!.state as any).input={sessionID:'ses_childB'};
    f.push(forwarding,f.assistant('msg_finalA','T1 ready'),f.record('msg_sealedA','idle',{outcome:'succeeded'}));
    f.active({ses_childB:'running'});
    const [a,b]=await reader.read(f.backend,[{...scope,waitingReplyId:'msg_finalA'},other]);
    expect(a).toMatchObject({phase:'complete',text:'T1 ready',childIds:['ses_childA']});
    expect(b).toMatchObject({phase:'working',childIds:['ses_childB']});
    expect(reader.reportRoot('ses_parent','ses_childB')).toBe('msg_B');
    expect((await new BackgroundRoundReader().read(f.backend,[scope,other]))[0].phase).toBe('complete');
});

test('a new execution after the previous idle report belongs to its own prompt instead of the old task',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader(),other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_readyA','A ready'),f.record('msg_doneA','idle',{outcome:'succeeded'}));f.active({});
    await reader.read(f.backend,[scope]);
    const followup=f.assistant('msg_newRun','New task','ses_childA');(followup.tools[0].native!.state as any).input={sessionID:'ses_childA'};
    f.push(f.record('msg_B','user'),followup,f.assistant('msg_anchorB','B running'),f.record('msg_idleB','idle',{outcome:'succeeded'}));f.active({ses_childA:'running'});
    const [a,b]=await reader.read(f.backend,[scope,other]);expect(a).toMatchObject({phase:'complete',text:'A ready'});expect(b.phase).toBe('working');
    expect(reader.reportRoot('ses_parent','ses_childA')).toBe('msg_B');
    expect(reader.changeProof('ses_parent')?.children.filter(c=>c.childId==='ses_childA').map(c=>[c.rootId,c.fresh])).toEqual([['msg_A',true],['msg_B',false]]);
    f.push(f.report('msg_reportB','ses_childA'),f.assistant('msg_readyB','B ready'),f.record('msg_doneB','idle',{outcome:'succeeded'}));f.active({});
    const finals=await reader.read(f.backend,[scope,other]);expect(finals[0].text).toBe('A ready');expect(finals[1]).toMatchObject({phase:'complete',text:'B ready'});
});

test('a newly observed continuation outside the cached prefix rereads enough native history to prove its owner',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    f.rows().unshift(f.record('msg_oldRoot','user'),f.assistant('msg_oldStart','Old task','ses_oldChild'),f.assistant('msg_oldAnchor','Old running'));
    await reader.read(f.backend,[scope]);
    const followup=f.assistant('msg_followOld','Old progress','ses_oldChild');(followup.tools[0].native!.state as any).input={sessionID:'ses_oldChild'};
    const other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    f.push(f.record('msg_B','user'),followup,f.assistant('msg_anchorB','Progress requested'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.active({ses_oldChild:'running',ses_childA:'running'});
    await reader.read(f.backend,[scope,other]);expect(reader.reportRoot('ses_parent','ses_oldChild')).toBe('msg_oldRoot');
    f.push(f.report('msg_reportOld','ses_oldChild'),f.assistant('msg_finalOld','Old ready'),f.record('msg_idleOld','idle',{outcome:'succeeded'}));f.active({ses_childA:'running'});
    const result=(await reader.read(f.backend,[scope,other]))[1];expect(result).toMatchObject({phase:'complete',replyId:'msg_anchorB',text:'Progress requested'});
});

test('history discovery can add an older independent prompt outside a warm cache without starving newer tasks',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    f.rows().unshift(f.record('msg_old','user'),f.assistant('msg_oldStart','Old task','ses_old'),f.assistant('msg_oldAnchor','Old waiting'),f.record('msg_oldIdle','idle',{outcome:'succeeded'}));
    f.active({ses_childA:'running',ses_old:'running'});await reader.read(f.backend,[scope]);
    const old={...scope,rootId:'msg_old',anchorId:'msg_oldAnchor'};
    const first=await reader.read(f.backend,[old,scope]);expect(first.map(r=>r.rootId)).toEqual(['msg_old','msg_A']);
    expect((await reader.read(f.backend,[old,scope])).map(r=>r.phase)).toEqual(['working','working']);
});

test('a canonical user reply stays attached to its child when another task report steers into the same user frame',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader(),b={...scope,rootId:'msg_B',anchorId:'msg_anchorB'},bindings=new Map([['msg_anchorB','msg_B']]);
    f.push(f.record('msg_B','user'),f.assistant('msg_startB','Starting B','ses_childB'),f.report('msg_reportA','ses_childA'),
        f.assistant('msg_reviewA','Review A','ses_reviewA'),f.assistant('msg_anchorB','B response; work continues'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.active({ses_childB:'running',ses_reviewA:'running'});
    const initial=await reader.read(f.backend,[scope,b],bindings);
    expect(initial[1]).toMatchObject({phase:'working',replyId:'msg_anchorB',text:'B response; work continues',children:[{sessionId:'ses_childB'}]});
    expect(reader.messageRoot('ses_parent','msg_anchorB')).toBe('msg_B');expect(reader.messageRoot('ses_parent','msg_reviewA')).toBe('msg_A');
    f.push(f.report('msg_reviewDone','ses_reviewA'),f.assistant('msg_finalA','A result'),f.record('msg_idleFinalA','idle',{outcome:'succeeded'}));f.active({ses_childB:'running'});
    expect((await reader.read(f.backend,[scope,b],bindings))[1]).toMatchObject({phase:'working',text:'B response; work continues'});
    f.push(f.report('msg_reportB','ses_childB'),f.assistant('msg_finalB','B result'),f.record('msg_idleFinalB','idle',{outcome:'succeeded'}));f.active({});
    expect((await reader.read(f.backend,[scope,{...b,waitingReplyId:b.anchorId}],bindings))[1]).toMatchObject({phase:'complete',replyId:'msg_finalB',text:'B result'});
});

test('canonical anchor hints cannot bridge another user turn or an unauthenticated Supervisor alert',async()=>{
    for(const input of ['user','synthetic']){
        const f=fixture(),b={...scope,rootId:'msg_B',anchorId:'msg_anchorB'},reader=new BackgroundRoundReader();
        f.push(f.record('msg_B','user'),f.assistant('msg_startB','B work','ses_childB'),
            f.record('msg_foreignInput',input,input==='synthetic'?{metadata:{source:'supervisor'}}:{}),
            f.assistant('msg_anchorB','Foreign reply'),f.record('msg_lastIdle','idle',{outcome:'succeeded'}));
        f.active({ses_childA:'running',ses_childB:'running'});
        expect(await reader.read(f.backend,[b],new Map([['msg_anchorB','msg_B']]))).toEqual([]);
    }
});

test('a completed native final closes its original background round at the next user boundary without an idle record',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();await reader.read(f.backend,[scope]);
    f.push(f.report('msg_reportA','ses_childA'),f.record('msg_finalA','assistant',{
        time:{created:200,completed:210},finish:'stop',content:[{type:'text',text:'Verified result',native:{phase:'final_answer'}}],
    }));f.active({});
    expect((await reader.read(f.backend,[scope]))[0].phase).toBe('summarizing');
    f.push(f.record('msg_B','user'),f.assistant('msg_startB','B continues','ses_childB'));f.active({ses_parent:'running',ses_childB:'running'});
    expect((await reader.read(f.backend,[scope]))[0]).toMatchObject({phase:'complete',replyId:'msg_finalA',text:'Verified result',completedAt:210,replySealed:true});
    expect((await new BackgroundRoundReader().read(f.backend,[scope]))[0].phase).toBe('complete');
    expect(reader.messageRoot('ses_parent','msg_startB')).toBe('msg_B');
});

test.each(['running-child','unreported-child','partial','commentary','tool-only','unknown-control','waiting-reply'])(
    'a new user cannot turn %s into a completed background result',async reason=>{
    const f=fixture(),reader=new BackgroundRoundReader();await reader.read(f.backend,[scope]);
    if(reason!=='unreported-child')f.push(f.report('msg_reportA','ses_childA'));
    f.push(f.record('msg_finalA','assistant',{time:{created:200,...(reason==='partial'?{}:{completed:210})},finish:'stop',
        content:[{type:'text',text:'Result',native:{phase:reason==='commentary'?'commentary':'final_answer'}}]}));
    if(reason==='tool-only')f.push(f.record('msg_tools','assistant'));
    if(reason==='unknown-control')f.push(f.record('msg_unknown','synthetic',{metadata:{source:'unknown'}}));
    f.push(f.record('msg_B','user'),f.assistant('msg_replyB','B result'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.active(reason==='running-child'?{ses_childA:'running'}:{});
    expect((await reader.read(f.backend,[{...scope,...(reason==='waiting-reply'?{waitingReplyId:'msg_finalA'}:{})}]))[0].phase).not.toBe('complete');
});

test('a rejected reuse cannot create a phantom child or block the final of another prompt',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_resultA','Result A'),f.record('msg_doneA','idle',{outcome:'succeeded'}),
        f.record('msg_B','user'),f.record('msg_rejected','assistant',{content:[{type:'tool',id:'call_rejected',name:'subagent',
            state:{status:'error',input:{sessionID:'ses_childA'},error:{message:'Native report attempt cannot be verified for reused child'}}}]}),
        f.assistant('msg_replyB','B failed to dispatch'),f.record('msg_doneB','idle',{outcome:'succeeded'}));
    f.active({});const results=await reader.read(f.backend,[scope,{...scope,rootId:'msg_B',anchorId:'msg_replyB'}]);
    expect(results).toHaveLength(1);expect(results[0]).toMatchObject({phase:'complete',childIds:['ses_childA'],replyId:'msg_resultA'});
    expect(reader.reportRoot('ses_parent','ses_childA')).toBeUndefined();
});

test('an error with confirmed child metadata preserves uncertain work until a native report arrives',async()=>{
    const f=fixture(),tool=f.rows()[1].tools[0];
    (tool as {status:string}).status='error';(tool.native.state as {status:string}).status='error';
    f.active({});expect((await new BackgroundRoundReader().read(f.backend,[scope]))[0]).toMatchObject({phase:'working',childIds:['ses_childA']});
});

test('a read started before service invalidation cannot repopulate routing ownership',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const original=f.getSession.getMockImplementation()!;
    f.getSession.mockImplementation(async id=>{await gate;return original(id);});
    const pending=reader.read(f.backend,[scope]);reader.clearRouting();release();
    await expect(pending).rejects.toThrow('binding changed');
    expect(reader.reportRoot('ses_parent','ses_childA')).toBeUndefined();expect(reader.messageRoot('ses_parent','msg_anchorA')).toBeUndefined();
});

test('a reused child waiting for fresh text never displays a previous answer or tools',async()=>{
    const f=fixture(),tool=f.rows()[1].tools[0];
    (tool.native.state as any).input={sessionID:'ses_childA',description:'New assignment'};
    (tool.native as any).time={ran:200};
    f.rows().unshift(f.record('msg_prior','user'),f.assistant('msg_priorDispatch','Prior work','ses_childA'),
        f.report('msg_priorReport','ses_childA'),f.record('msg_priorIdle','idle',{outcome:'succeeded'}));
    const old=f.assistant('msg_old','STATUS: COMPLETED','ses_stale');
    const child=[old];
    f.backend.sessions.messages=jest.fn(async(id:string,input:any)=>id==='ses_parent'?f.messages(id,input):{items:child});
    const reader=new BackgroundRoundReader();
    const card=async()=>(await reader.read(f.backend,[scope]))[0].children[0];
    expect(await card()).toMatchObject({title:'New assignment',tools:[]});
    expect((await card()).text).toBeUndefined();
    child.unshift({...f.record('msg_newUser','user'),createdAt:201});
    expect((await card()).text).toBeUndefined();
    child.unshift({...f.assistant('msg_new','Current progress'),createdAt:202});
    expect(await card()).toMatchObject({text:'Current progress',tools:[]});
});

test('a reused child card shows its current invocation title rather than the original session title',async()=>{
    const f=fixture();const tool=f.rows()[1].tools[0];
    (tool.native.state as any).input={description:'Enable fresh Linux verification'};
    f.backend.sessions.messages=jest.fn(async(id:string,input:any)=>{
        if(id!=='ses_parent')return {items:[]};const data=[...f.rows()].reverse(),offset=Number(input.cursor||0),items=data.slice(offset,offset+input.limit);
        return {items,next:offset+items.length<data.length?String(offset+items.length):undefined};
    });
    expect((await new BackgroundRoundReader().read(f.backend,[scope]))[0].children[0].title).toBe('Enable fresh Linux verification');
});

test('explicit append receipts keep steered user inputs, shared child and final reply in the original round',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 const follow=f.record('msg_append','user');
 f.push(follow,f.record('msg_follow','assistant',{content:[{type:'tool',id:'follow',name:'subagent',state:{status:'completed',input:{sessionID:'ses_childA',description:'Visualize cached masks'},metadata:{sessionID:'ses_childA',status:'running'}}}]}),f.assistant('msg_steerFinal','All-frame analysis and visualization'),f.record('msg_idleAppend','idle',{outcome:'succeeded'}));
 const appended={...scope,anchorId:'msg_steerFinal'},proof=new Map([['msg_append','msg_A']]);
 expect(await reader.read(f.backend,[appended],new Map(),proof)).toEqual([expect.objectContaining({rootId:'msg_A',phase:'working',replyId:'msg_steerFinal',children:[expect.objectContaining({sessionId:'ses_childA'})]})]);
 expect(await new BackgroundRoundReader().read(f.backend,[appended])).toEqual([]);
 f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_finalResult','Notebook ready'),f.record('msg_finalIdle','idle',{outcome:'succeeded'}));f.active({});
 expect((await reader.read(f.backend,[appended],new Map(),proof))[0]).toMatchObject({phase:'complete',replyId:'msg_finalResult',rootId:'msg_A'});
});

test('missing background projection is not sufficient proof of foreground completion',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();await reader.read(f.backend,[scope]);expect(reader.foregroundComplete(scope)).toBe(false);
 const plain={...scope,rootId:'msg_plain',anchorId:'msg_plainFinal'};
 f.push(f.record('msg_plain','user'),f.record('msg_plainFinal','assistant',{finish:'stop',content:[{type:'text',text:'Plain answer'}]}));
 await reader.read(f.backend,[plain]);expect(reader.foregroundComplete(plain)).toBe(true);expect(reader.foregroundComplete({...plain,rootId:'msg_unrelated'})).toBe(false);
 reader.clearRouting();expect(reader.foregroundComplete(plain)).toBe(false);
});

test('an admitted append waiting for delivery prevents completion even if the original child finishes first',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader(),proof=new Map([['msg_queued','msg_A']]);
 f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_resultA','Original work ready'),f.record('msg_doneA','idle',{outcome:'succeeded'}));f.active({});
 expect((await reader.read(f.backend,[scope],new Map(),proof))[0].phase).toBe('working');
 f.push(f.record('msg_queued','user'),f.assistant('msg_followResult','Follow-up done'),f.record('msg_followIdle','idle',{outcome:'succeeded'}));
 expect((await reader.read(f.backend,[scope],new Map(),proof))[0]).toMatchObject({phase:'complete',replyId:'msg_followResult'});
});

function formalRecord(record:ReturnType<ReturnType<typeof fixture>['assistant']>){
 return {...record,native:{...record.native,finish:'stop',time:{created:record.createdAt,completed:record.createdAt+1},content:(record.native.content as any[]).map(p=>p.type==='text'?{...p,native:{phase:'final_answer'}}:p)}};
}
test('formal answers accumulate by proven root through another prompt and survive reader reload',async()=>{
 const f=fixture();f.rows()[2]=formalRecord(f.rows()[2]);const reader=new BackgroundRoundReader();
 const initial=(await reader.read(f.backend,[scope]))[0];expect(initial.finalAnswers).toEqual([{messageId:'msg_anchorA',text:'Working in background'}]);
 f.push(f.record('msg_B','user'),formalRecord(f.assistant('msg_B_answer','Foreign formal answer')),f.record('msg_B_idle','idle',{outcome:'succeeded'}));
 f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_commentary','Temporary review'),formalRecord(f.assistant('msg_A_final','Physics supplement')),f.record('msg_A_idle','idle',{outcome:'succeeded'}));f.active({});
 for(const r of [reader,new BackgroundRoundReader()]){
  const final=(await r.read(f.backend,[scope]))[0];
  expect(final).toMatchObject({text:'Physics supplement',phase:'complete',finalAnswers:[{messageId:'msg_anchorA',text:'Working in background'},{messageId:'msg_A_final',text:'Physics supplement'}]});
 }
});
test('synchronous multiple final_answer records also produce a display receipt without child tasks',async()=>{
 const f=fixture();f.rows().splice(1);f.push(formalRecord(f.assistant('msg_earlier','Main explanation')),formalRecord(f.assistant('msg_anchorA','Supplement')),f.record('msg_idle','idle',{outcome:'succeeded'}));f.active({});
 const rounds=await new BackgroundRoundReader().read(f.backend,[scope]);
 expect(rounds).toHaveLength(1);expect(rounds[0]).toMatchObject({phase:'complete',childIds:[],replyId:scope.anchorId,finalAnswers:[{messageId:'msg_earlier',text:'Main explanation'},{messageId:scope.anchorId,text:'Supplement'}]});
});

test('three interleaved prompts keep their tool frames, formal replies and independent terminal boundaries',async()=>{
 const f=fixture();f.rows()[2]=formalRecord(f.rows()[2]);
 const tools=(r:ReturnType<typeof f.assistant>)=>({...r,native:{...r.native,finish:'tool-calls',time:{created:r.createdAt,completed:r.createdAt+1}}});
 const middle={...scope,rootId:'msg_C',anchorId:'msg_C_anchor'},last={...scope,rootId:'msg_B',anchorId:'msg_B_anchor'};
 f.push(f.record('msg_C','user'),tools(f.assistant('msg_C_start','C','ses_childC')),formalRecord(f.assistant('msg_C_anchor','C explanation')),f.record('msg_C_idle','idle',{outcome:'succeeded'}));
 f.push(f.report('msg_C_report','ses_childC'),formalRecord(f.assistant('msg_C_final','C supplement')));
 // No idle: the next notification immediately starts another input frame.
 f.push(f.report('msg_A_report','ses_childA'),tools(f.assistant('msg_A_check','Check A','ses_checkA')),formalRecord(f.assistant('msg_A_final','A complete explanation')));
 f.push(f.record('msg_B','user'),tools(f.assistant('msg_B_read','Starting B')));
 // A completion is consumed while B is in the middle of a confirmed tool round.
 f.push(f.report('msg_A_check_report','ses_checkA'),tools(f.assistant('msg_B_start','B','ses_childB')),formalRecord(f.assistant('msg_B_anchor','B underway')),f.record('msg_B_idle','idle',{outcome:'succeeded'}));
 f.push(f.report('msg_B_report','ses_childB'),formalRecord(f.assistant('msg_B_final','B findings')),f.record('msg_final_idle','idle',{outcome:'succeeded'}));f.active({});
 // A's explanation predates its final check. Only idle plus an empty inbox
 // can close it, and that explanation cannot summarize the later report.
 (f.backend.sessions as any).inbox=async()=>[];
 const reader=new BackgroundRoundReader(),rounds=await reader.read(f.backend,[scope,middle,last]);
 expect(rounds[0].completionNotice).toBe('missing_summary');
 expect(rounds.map(r=>r.phase)).toEqual(['complete','complete','complete']);
 expect(rounds[0]).toMatchObject({replyId:'msg_A_final',childIds:['ses_childA','ses_checkA'],finalAnswers:[{messageId:'msg_anchorA',text:'Working in background'},{messageId:'msg_A_final',text:'A complete explanation'}]});
 expect(rounds[1]).toMatchObject({replyId:'msg_C_final',childIds:['ses_childC']});
 expect(rounds[2]).toMatchObject({replyId:'msg_B_final',childIds:['ses_childB'],finalAnswers:[{messageId:'msg_B_anchor',text:'B underway'},{messageId:'msg_B_final',text:'B findings'}]});
 expect(reader.messageRoot(scope.sessionId,'msg_A_check_report')).toBe(scope.rootId);
 expect(reader.messageRoot(scope.sessionId,'msg_B_start')).toBe(last.rootId);
 const cold=(await new BackgroundRoundReader().read(f.backend,[last]))[0];
 expect(cold).toMatchObject({replyId:'msg_B_final',phase:'complete',childIds:['ses_childB']});
});

test('a dispatch result updated behind a later text record is refreshed rather than frozen in a warm cache',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 const pending=f.record('msg_dispatchLate','assistant',{content:[{type:'tool',id:'late',name:'subagent',state:{status:'running',input:{},metadata:{},content:[]}}]});
 f.push(pending,f.assistant('msg_afterDispatch','Still working'));
 await reader.read(f.backend,[scope]);
 f.rows()[f.rows().indexOf(pending)]=f.record(pending.id,'assistant',{content:[{type:'tool',id:'late',name:'subagent',state:{status:'completed',input:{},metadata:{sessionID:'ses_childLate'},content:[]}}]});
 f.active({ses_childA:'running',ses_childLate:'running'});
 const result=(await reader.read(f.backend,[scope]))[0];
 expect(result.childIds).toContain('ses_childLate');
});

test('file ownership includes concurrent prompts even when only A is projected',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();f.push(f.record('msg_B','user'),f.assistant('msg_B_dispatch','B task','ses_childB'),f.assistant('msg_anchorB','B working'));
 await reader.read(f.backend,[scope]);
 const proof=reader.changeProof(scope.sessionId)!;
 expect(proof.owners.get('msg_B')).toBe('msg_B');expect(proof.children.find(c=>c.childId==='ses_childB')?.rootId).toBe('msg_B');
});

test('binding reset rejects both an in-flight read and a queued read before either can publish routing',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader(),get=f.getSession.getMockImplementation()!;
 let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>release=resolve);
 f.getSession.mockImplementation(async id=>{await gate;return get(id);});
 const first=reader.read(f.backend,[scope]),second=reader.read(f.backend,[scope]);
 const rejected=[expect(first).rejects.toThrow('binding changed'),expect(second).rejects.toThrow('binding changed')];
 await Promise.resolve();reader.clearRouting();release();await Promise.all(rejected);
 expect(reader.changeProof(scope.sessionId)).toBeUndefined();expect(reader.messageRoot(scope.sessionId,scope.anchorId)).toBeUndefined();
 expect((await reader.read(f.backend,[scope]))[0].rootId).toBe(scope.rootId);
});

test('a dispatch awaiting returned child identity cannot be mistaken for a foreground-only final',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 f.rows()[1]=f.record('msg_startA','assistant',{content:[{type:'tool',id:'unconfirmed',name:'subagent',state:{status:'running',input:{},metadata:{},content:[]}}]});
 f.rows()[2]=f.record('msg_anchorA','assistant',{finish:'stop',time:{created:103,completed:104},content:[{type:'text',text:'Preparing task'}]});
 expect(await reader.read(f.backend,[scope])).toEqual([]);expect(reader.foregroundComplete(scope)).toBe(false);
 f.rows()[1]=f.record('msg_startA','assistant',{content:[{type:'tool',id:'unconfirmed',name:'subagent',state:{status:'error',input:{},metadata:{},content:[]}}]});
 expect(await reader.read(f.backend,[scope])).toEqual([]);expect(reader.foregroundComplete(scope)).toBe(true);
});


test.each(['error','mismatched-request'])('file evidence cannot treat %s child results as a proven creation',async kind=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 f.rows()[1]=f.record('msg_startA','assistant',{content:[{type:'tool',id:'call_ses_childA',name:'subagent',state:{status:kind==='error'?'error':'completed',input:kind==='error'?{}:{sessionID:'ses_other'},metadata:{sessionID:'ses_childA',status:'running'},content:[]}}]});
 await reader.read(f.backend,[scope]);
 expect(reader.changeProof(scope.sessionId)?.children[0].ambiguous).toBe(true);
});

test('ignored delivered reports close with an explicit missing-summary receipt only after fresh native idle and an empty inbox',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 (f.backend.sessions as any).inbox=jest.fn(async()=>[]);
 f.push(f.record('msg_report','synthetic',{text:'<!-- oc-ui:reply-to=msg_A -->\nChild result and evidence',metadata:{source:'subagent',childID:'ses_childA',state:'completed'}}),f.record('msg_report_idle','idle',{outcome:'succeeded'}));
 f.active({});
 const closed=(await reader.read(f.backend,[scope]))[0];
 expect(closed).toMatchObject({phase:'complete',completionNotice:'missing_summary',replyId:'msg_anchorA',reports:[{messageId:'msg_report',sessionId:'ses_childA',text:'Child result and evidence'}]});
 expect(reader.pendingScope('ses_parent','msg_A')).toBeUndefined();
 expect((await new BackgroundRoundReader().read(f.backend,[scope]))[0]).toMatchObject({phase:'complete',completionNotice:'missing_summary'});
 (f.backend.sessions as any).inbox.mockResolvedValue([{id:'msg_pending'}]);
 expect((await new BackgroundRoundReader().read(f.backend,[scope]))[0].phase).not.toBe('complete');
});

test.each(['parent-running','child-running','no-idle','unknown-inbox','queued-append'])('missing-summary recovery cannot manufacture completion: %s',async kind=>{
 const f=fixture();(f.backend.sessions as any).inbox=async()=>[];
 f.push(f.report('msg_report','ses_childA'));
 if(kind!=='no-idle')f.push(f.record('msg_after_report','idle',{outcome:'succeeded'}));
 f.active(kind==='parent-running'?{ses_parent:'running'}:kind==='child-running'?{ses_childA:'running'}:{});
 if(kind==='unknown-inbox')(f.backend.sessions as any).inbox=async()=>{throw Error('unavailable');};
 const appends=kind==='queued-append'?new Map([['msg_waiting_append','msg_A']]):new Map<string,string>();
 const result=await new BackgroundRoundReader().read(f.backend,[scope],new Map(),appends);
 expect(result[0].phase).not.toBe('complete');expect(result[0].completionNotice).toBeUndefined();
});

test('ignored original reports also close dependent progress requests with the same explicit notice',async()=>{
 const f=fixture();(f.backend.sessions as any).inbox=async()=>[];
 const followup=f.assistant('msg_follow','Progress check','ses_childA');(followup.tools[0].native.state as any).input={sessionID:'ses_childA'};
 f.push(f.record('msg_B','user'),followup,f.assistant('msg_anchorB','Progress requested'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
 f.push(f.report('msg_report','ses_childA'),f.record('msg_no_summary','idle',{outcome:'succeeded'}));f.active({});
 const rounds=await new BackgroundRoundReader().read(f.backend,[scope,{...scope,rootId:'msg_B',anchorId:'msg_anchorB'}]);
 expect(rounds).toHaveLength(2);expect(rounds.map(r=>[r.phase,r.completionNotice])).toEqual([['complete','missing_summary'],['complete','missing_summary']]);
});

test('a report delivered during another prompt tool frame invalidates the earlier review update',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    (f.backend.sessions as any).inbox=async()=>[];
    const formal=(id:string,text:string)=>f.record(id,'assistant',{finish:'stop',time:{created:200,completed:201},
        content:[{type:'text',text,native:{phase:'final_answer'}}]});
    f.push(f.report('msg_first','ses_childA'),f.assistant('msg_review','Review','ses_review'),
        formal('msg_reviewing','Under review'),f.record('msg_idle_review','idle',{outcome:'succeeded'}),
        f.record('msg_B','user'),f.record('msg_tools','assistant',{finish:'tool-calls',time:{created:210,completed:220}}),
        f.report('msg_lastReport','ses_review'),formal('msg_B_answer','B answer'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.active({});
    const result=(await reader.read(f.backend,[scope]))[0];
    expect(result).toMatchObject({phase:'complete',completionNotice:'missing_summary',replyId:'msg_reviewing'});
    expect(result.reports?.map(r=>r.messageId)).toContain('msg_lastReport');
    expect(reader.messageRoot(scope.sessionId,'msg_B_answer')).toBe('msg_B');
    f.push(f.record('msg_switch','agent-switched'));
    expect((await reader.read(f.backend,[scope]))[0].completionNotice).toBe('missing_summary');
});

test('a 4096+ record history and a slow older page cannot block a reused child card for a newer prompt',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 const old={...scope,rootId:'msg_old',anchorId:'msg_old_anchor'};
 f.rows().unshift(f.record(old.rootId,'user'),f.assistant('msg_old_dispatch','Older work','ses_oldChild'),f.assistant(old.anchorId,'Older prompt'),
    ...Array.from({length:4110},(_,i)=>f.record('msg_history_'+i,'agent-switched')));
 const original=f.messages.getMockImplementation()!;
 let release!:()=>void,entered!:()=>void;
 const gate=new Promise<void>(resolve=>release=resolve),started=new Promise<void>(resolve=>entered=resolve);
 f.messages.mockImplementation(async(id,input)=>{
    if(input.cursor==='6'){entered();await gate;}
    return original(id,input);
 });
 const oldRead=reader.read(f.backend,[old]);
 await started;
 try{
    const [first]=await reader.read(f.backend,[scope]);
    expect(first.children.map(c=>c.sessionId)).toEqual(['ses_childA']);
 }finally{release();}
 const [earlier]=await oldRead;
 expect(earlier.orderedIds.length).toBeGreaterThan(4096);
 expect(earlier.rootId).toBe(old.rootId);
 expect((await reader.read(f.backend,[old]))[0].orderedIds).toEqual(earlier.orderedIds);
 const next=f.assistant('msg_next','Next stage','ses_childA');
 (next.tools[0].native.state as any).input={sessionID:'ses_childA',description:'Stage verified SAT Nano resources'};
 f.push(f.report('msg_report','ses_childA'),next);
 const [updated]=await reader.read(f.backend,[scope]);
 expect(updated.children.map(c=>c.title)).toEqual(['Stage verified SAT Nano resources']);
 expect(reader.pendingScope(scope.sessionId,scope.rootId)).toEqual(scope);
 expect(reader.changeProof(scope.sessionId,scope.rootId)?.records.length).toBeLessThan(10);
});

test('a later child report retains exact native delivery proof for a background Append',async()=>{
 const f=fixture(),reader=new BackgroundRoundReader();
 const roots=new Map([['msg_append','msg_A'],['msg_unrelated','msg_A']]);
 f.push(f.record('msg_append','user',internalTaskPrompt('More',scope.sessionId,scope.rootId)),
    f.record('msg_unrelated','user',internalTaskPrompt('Other',scope.sessionId,'msg_B')),
    f.report('msg_report','ses_childA'),f.assistant('msg_final','Done'),f.record('msg_end','idle',{outcome:'succeeded'}));
 f.active({});
 const [result]=await reader.read(f.backend,[scope],new Map(),roots);
 expect(result).toMatchObject({phase:'complete',replyId:'msg_final',deliveredAppendIds:['msg_append']});
});

test('more than 128 owned children remain visible',async()=>{
 const f=fixture();
 const ids=Array.from({length:130},(_,i)=>'ses_more'+i);
 f.rows().splice(1,0,...ids.map((id,i)=>f.assistant('msg_start_more'+i,'Start',id)));
 f.active(Object.fromEntries(ids.map(id=>[id,'running'])));
 const [result]=await new BackgroundRoundReader().read(f.backend,[scope]);
 expect(result.children.map(child=>child.sessionId)).toEqual(ids);
});
test('a repeating history cursor stops without declaring completion',async()=>{
 const f=fixture();let i=0;
 f.messages.mockImplementation(async()=>({items:[f.record('msg_repeat_'+i,'agent-switched')],next:String(++i%2)}));
 await expect(new BackgroundRoundReader().read(f.backend,[scope])).rejects.toThrow('cursor did not advance');
 expect(f.messages).toHaveBeenCalledTimes(3);
});
