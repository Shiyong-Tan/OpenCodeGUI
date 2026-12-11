jest.mock('../changes/GitIgnoreFilter',()=>({filterWorkspaceGitFiles:jest.fn(async(_root:string,files:string[])=>files)}));
jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import { OpenCodeClient } from '../OpenCodeClient';
import { message } from '../transport/protocol/V2Codec';

function deferred(){let resolve:()=>void=()=>{};const promise=new Promise<void>(r=>resolve=r);return {promise,resolve};}
function fixture(){
 const client=new OpenCodeClient() as any,scope={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchorA'};
 const rows=['msg_A','msg_anchorA','msg_finalA'].map((id,i)=>message({id,type:i?'assistant':'user',time:{created:100},content:[]},scope.sessionId));
 const admit=jest.fn(async()=>{}),commit=jest.fn(async()=>({commitHash:'head_A',baseCommit:'base_A',touchedFiles:['a.py']}));
 const native={transport:{connection:{directory:'D:/workspace'}},sessions:{admit,getSession:async()=>({location:{directory:'D:/workspace'}})},controls:{active:async()=>({}),changedFiles:async()=>['a.py'],selectAgent:async()=>{}}};
 client.workspaceRoot='D:/workspace';client.protocolBinding={native,generation:7,isCurrent:()=>true};
 client.ensureServer=async()=>{};client.waitForTurnCompletionFinal=async()=>{};client.handleClassifiedServerEvent=()=>{};
 client.gitUndoAvailable=true;client.isSessionUndoEnabled=()=>true;
 client.gitUndo={markPromptChangesPending:async()=>{},mergePromptFileConflicts:async()=>[],commitReportedPromptChanges:commit,ensureBaselineReady:jest.fn(async()=>({ok:true})),ensureBaselineForTurn:jest.fn(async()=>({ok:true}))};
 client.buildValidatedAuthoritativeChangeSpecs=async()=>[{type:'update',path:'a.py'}];
 const proof={records:rows,owners:new Map(rows.map(r=>[r.id,'msg_A'])),children:[],taskIds:new Set(['msg_A']),reports:[{messageId:'msg_finalA',at:140,report:{version:1,sessionId:'ses_A',taskId:'msg_A',added:['a.py'],modified:[],deleted:[]}}]};
 client.backgroundReader.changeProof=()=>proof;
 client.readBackgroundRounds=jest.fn(async()=>[]);
 client.turnStateBySession.set('ses_B',{});
 return {client,scope,admit,commit,proof};
}
async function bounded<T>(work:Promise<T>):Promise<T|'blocked'>{let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([work,new Promise<'blocked'>(r=>timer=setTimeout(()=>r('blocked'),400))]);}finally{if(timer)clearTimeout(timer);}}

test.each(['chat','append','baseline'])('%s is admitted while an old prompt is still reading file evidence',async kind=>{
 const f=fixture(),gate=deferred(),entered=deferred();
 f.client.backgroundReader.changeProof=()=>undefined;
 f.client.readBackgroundRounds=async()=>{entered.resolve();await gate.promise;f.client.backgroundReader.changeProof=()=>f.proof;return [];};
 const old=f.client.settleNativePromptChanges(f.scope,'msg_finalA');await entered.promise;
 try{
  if(kind==='chat')expect(await bounded(f.client.chat('new task',{sessionId:'ses_B'}))).not.toBe('blocked');
  else if(kind==='baseline')expect(await bounded(f.client.ensureBaselineReady('ses_B'))).toEqual({ok:true});
  else{
   f.client.canAppendToCurrentTurn=()=>true;
   f.client.appendTurnStateBySession.set('ses_B',{pending:[{clientMessageId:'local_B'}],appendUserMsgIds:new Set()});
   expect(await bounded(f.client.appendPrompt('ses_B','append',{clientMessageId:'local_B'}))).toMatchObject({generation:7});
  }
  if(kind!=='baseline')expect(f.admit).toHaveBeenCalledTimes(1);
 }finally{gate.resolve();await old;}
 expect(f.commit).toHaveBeenCalledTimes(1); // Immutable report ownership survives another admission.
});

test.each([false,true])('only the actual Git write holds admission; cancellation=%s is rechecked after waiting',async cancel=>{
 const f=fixture(),gate=deferred(),entered=deferred();
 f.commit.mockImplementation(async()=>{entered.resolve();await gate.promise;return {commitHash:'head_A',baseCommit:'base_A',touchedFiles:['a.py']};});
 const old=f.client.settleNativePromptChanges(f.scope,'msg_finalA');await entered.promise;
 const current=f.client.chat('new task',{sessionId:'ses_B'});const result=current.then(()=> 'submitted',()=> 'cancelled');
 try{
  await Promise.resolve();await Promise.resolve();expect(f.admit).not.toHaveBeenCalled();
  if(cancel)f.client.cancelTurn('ses_B');
 }finally{gate.resolve();await old;}
 expect(await result).toBe(cancel?'cancelled':'submitted');expect(f.admit).toHaveBeenCalledTimes(cancel?0:1);
});

test('a superseded turn waiting for service readiness cannot borrow the next prompt on admission',async()=>{
 const f=fixture(),gate=deferred();f.client.ensureServer=async()=>{await gate.promise;};
 const request=f.client.chat('old prompt',{sessionId:'ses_B'});const result=expect(request).rejects.toThrow('superseded');
 f.client.turnStateBySession.set('ses_B',{newer:true});gate.resolve();await result;expect(f.admit).not.toHaveBeenCalled();
});
test('an append rechecks eligibility after a real Git write rather than binding stale pending input',async()=>{
 const f=fixture(),gate=deferred(),entered=deferred();let eligible=true;
 f.client.canAppendToCurrentTurn=()=>eligible;
 const pending={clientMessageId:'local_B'};f.client.appendTurnStateBySession.set('ses_B',{pending:[pending],appendUserMsgIds:new Set()});
 f.commit.mockImplementation(async()=>{entered.resolve();await gate.promise;return {commitHash:'head_A',baseCommit:'base_A',touchedFiles:['a.py']};});
 const old=f.client.settleNativePromptChanges(f.scope,'msg_finalA');await entered.promise;
 const append=f.client.appendPrompt('ses_B','extra',{clientMessageId:'local_B'});const result=expect(append).rejects.toThrow('no longer');
 await Promise.resolve();eligible=false;gate.resolve();await old;await result;expect(f.admit).not.toHaveBeenCalled();expect(pending).not.toHaveProperty('serverMsgId');
});


test('reading a child file report cannot hold admission for another prompt',async()=>{
 const f=fixture(),gate=deferred(),entered=deferred(),backend=f.client.protocolBinding.native;
 f.client.backgroundReader.changeProof=()=>({...f.proof,children:[{childId:'ses_child',rootId:'msg_A',ambiguous:true}]});
 backend.sessions.getSession=async()=>({id:'ses_child',parentId:'ses_A',location:{directory:'D:/workspace'}});
 backend.sessions.messages=async()=>{entered.resolve();await gate.promise;return {items:[message({id:'msg_childReport',type:'assistant',time:{created:120,completed:130},content:[{type:'text',text:'<!-- oc-ui:reply-to=msg_A -->\nChild done\n<!-- oc-ui:files='+JSON.stringify({version:1,sessionId:'ses_A',taskId:'msg_A',added:['child.py'],modified:[],deleted:[]})+' -->'}]},'ses_child')]};};
 const settlement=f.client.settleNativePromptChanges(f.scope,'msg_finalA');await entered.promise;
 try{expect(await bounded(f.client.chat('another prompt',{sessionId:'ses_B'}))).not.toBe('blocked');}
 finally{gate.resolve();await settlement;}
 expect(f.admit).toHaveBeenCalledTimes(1);expect(f.commit).toHaveBeenCalledTimes(1);
});

test.each(['accepted','rejected','ambiguous'])('foreground append records its original root before native delivery: %s',async outcome=>{
 const f=fixture(),pending={clientMessageId:'local_B',serverMsgId:undefined as string|undefined};
 f.client.canAppendToCurrentTurn=()=>true;
 f.client.appendTurnStateBySession.set('ses_B',{rootUserMsgId:'msg_B',pending:[pending],appendUserMsgIds:new Set()});
 f.admit.mockImplementation(async(_session?:string,payload?:any)=>{
  expect(f.client.nativeAppendRootsBySession.get('ses_B')?.get(payload.id)).toBe('msg_B');
  if(outcome!=='accepted')throw new (require('../transport/protocol/BackendContract').BackendOperationError)(outcome==='rejected'?'rejected':'ambiguous','fixture');
 });
 const work=f.client.appendPrompt('ses_B','Follow up',{clientMessageId:'local_B',rootUserMsgId:'msg_B'});
 if(outcome==='accepted')await work;else await expect(work).rejects.toMatchObject({reason:outcome});
 expect(f.client.nativeAppendRootsBySession.get('ses_B')?.has(pending.serverMsgId!)).toBe(outcome!=='rejected');
});
