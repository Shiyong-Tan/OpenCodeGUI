import {filterWorkspaceGitFiles} from '../changes/GitIgnoreFilter';
jest.mock('../changes/GitIgnoreFilter',()=>({filterWorkspaceGitFiles:jest.fn(async(_root:string,files:string[])=>files)}));
jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine:()=>{},dispose:()=>{}})}}),{virtual:true});
import {OpenCodeClient} from '../OpenCodeClient';
import {message} from '../transport/protocol/V2Codec';
function fixture(){
 const client=new OpenCodeClient() as any,scope={sessionId:'ses_parent',rootId:'msg_A',anchorId:'msg_anchorA'};
 const records=['msg_A','msg_anchorA','msg_finalA'].map(id=>message({id,type:id==='msg_A'?'user':'assistant',time:{created:100},content:[]},scope.sessionId));
 const proof={records,owners:new Map(records.map(r=>[r.id,'msg_A'])),children:[],taskIds:new Set(['msg_A']),reports:[{messageId:'msg_finalA',at:140,report:{version:1,sessionId:scope.sessionId,taskId:scope.rootId,added:['a.py'],modified:[],deleted:[]}}]};
 const active=jest.fn(async():Promise<Record<string,string>>=>({}));
 const backend={transport:{connection:{directory:'D:/workspace'}},controls:{active,changedFiles:jest.fn()},sessions:{getSession:jest.fn(async()=>({location:{directory:'D:/workspace'}})),messages:jest.fn<Promise<{items:ReturnType<typeof message>[] }>,unknown[]>(async()=>{throw Error('Unexpected child read')})}};
 client.workspaceRoot='D:/workspace';client.protocolBinding={native:backend,isCurrent:()=>true};client.readBackgroundRounds=jest.fn(async()=>[]);
 client.backgroundReader.changeProof=jest.fn(()=>proof);client.gitUndoAvailable=true;client.isSessionUndoEnabled=()=>true;
 client.buildValidatedAuthoritativeChangeSpecs=jest.fn(async(_s:string,_r:string,files:string[])=>files.map(path=>({type:'update',path})));
 const commit=jest.fn(async(_s:string,_r:string,_a:string,changes:Array<{path:string}>,_aliases:string[])=>({commitHash:'head-A',baseCommit:'base-A',touchedFiles:changes.map(c=>c.path)}));
 client.gitUndo={commitReportedPromptChanges:commit,hasPendingPromptChanges:async()=>false,filterPromptFiles:async(_s:string,_r:string,files:string[])=>files};
 return {client,backend,scope,commit,active,proof};
}
test('task reports commit without waiting for other live prompts',async()=>{
 const f=fixture();f.active.mockResolvedValue({ses_other:'running'});f.client.turnStateBySession.set('ses_other',{pendingUserLocalKey:'msg_B'});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],shared:[],commitHead:'head-A',commitBase:'base-A'});
 expect(f.commit).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'a.py'}],['msg_finalA']);
 expect(f.backend.sessions.messages).not.toHaveBeenCalled();expect(f.backend.controls.changedFiles).not.toHaveBeenCalled();expect(f.active).not.toHaveBeenCalled();expect(f.client.readBackgroundRounds).not.toHaveBeenCalled();
 expect(f.client.turnStateBySession.get('ses_other')).toEqual({pendingUserLocalKey:'msg_B'});
});
test('missing reports never trigger child or global scans; explicit empty reports still bind an empty checkpoint',async()=>{
 const f=fixture();f.proof.reports=[];
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:[],settlementPending:true});expect(f.commit).not.toHaveBeenCalled();
 f.proof.reports=[{messageId:'msg_finalA',at:150,report:{version:1,sessionId:'ses_parent',taskId:'msg_A',added:[],modified:[],deleted:[]}}];
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:[],commitHead:'head-A'});expect(f.commit).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[],['msg_finalA']);
});
test('reported paths are ignore-filtered and unchanged paths are absent from the committed file list',async()=>{
 const f=fixture();f.proof.reports[0].report.added=['a.py','ignored.py','unchanged.py'];
 jest.mocked(filterWorkspaceGitFiles).mockImplementationOnce(async(_r,files)=>files.filter(p=>p!=='ignored.py'));
 f.client.buildValidatedAuthoritativeChangeSpecs.mockResolvedValue([{type:'update',path:'a.py'}]);
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py']});
 expect(f.client.buildValidatedAuthoritativeChangeSpecs).toHaveBeenCalledWith('ses_parent','msg_A',['a.py','unchanged.py']);
});
test('a missing cached reply proof is read once, while a foreign reply still cannot bind',async()=>{
 const f=fixture();let loaded=false;f.client.backgroundReader.changeProof=()=>loaded?f.proof:undefined;
 f.client.readBackgroundRounds.mockImplementation(async()=>{loaded=true;return [];});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({commitHead:'head-A'});
 expect(f.client.readBackgroundRounds).toHaveBeenCalledTimes(1);
 await expect(f.client.settleNativePromptChanges(f.scope,'msg_other')).rejects.toThrow('ownership proof');
 expect(f.commit).toHaveBeenCalledTimes(1);
});
test('Git failure retains the reported list without blocking a different foreground turn',async()=>{
 const f=fixture();f.commit.mockRejectedValue(Error('git failed'));const turn={pendingUserLocalKey:'msg_B'};f.client.turnStateBySession.set('ses_other',turn);
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],settlementPending:true});expect(f.client.turnStateBySession.get('ses_other')).toBe(turn);
});
test('disabled Git preserves the report without claiming a binding',async()=>{
 const f=fixture();f.client.gitUndoAvailable=false;
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],settlementPending:true});expect(f.commit).not.toHaveBeenCalled();
});
test('service replacement while reading a missing proof drops the old checkpoint',async()=>{
 const f=fixture();f.client.backgroundReader.changeProof=()=>undefined;f.client.readBackgroundRounds.mockImplementation(async()=>{f.client.protocolBinding={native:f.backend,isCurrent:()=>true};return [];});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toBeUndefined();expect(f.commit).not.toHaveBeenCalled();
});
test('terminal fence conversion rechecks native completion and cannot race a newer admitted input',async()=>{
 for(const state of ['complete','working','new-input']){
  const f=fixture();f.client.gitUndo.markPromptCheckpointUnavailable=jest.fn(async()=>{});
  f.client.readBackgroundRounds.mockImplementation(async()=>{
   if(state==='new-input')await f.client.getWorkspaceMutationGate().admit(async()=>{});
   return [{...f.scope,replyId:'msg_finalA',phase:state==='working'?'working':'complete'}];
  });
  await f.client.finishUncheckpointedPrompt(f.scope,['a.py'],'msg_finalA');
  expect(f.client.gitUndo.markPromptCheckpointUnavailable).toHaveBeenCalledTimes(state==='complete'?1:0);
 }
});

test('native Undo idleness uses actual workspace activity and serializes against new prompt admission',async()=>{
 for(const state of ['idle','same-workspace','other-workspace','uncertain','new-input']){
  const f=fixture(),mutation=jest.fn(async()=>({applied:true}));
  f.active.mockImplementation(async():Promise<Record<string,string>>=>{
   if(state==='uncertain')throw Error('offline');
   if(state==='new-input')await f.client.getWorkspaceMutationGate().admit(async()=>{});
   return ['same-workspace','other-workspace'].includes(state)?{ses_active:'running'}:{};
  });
  if(state==='other-workspace')f.backend.sessions.getSession.mockResolvedValue({location:{directory:'D:/other'}});
  if(state==='idle'||state==='other-workspace')expect(await f.client.withIdleUndoWorkspace(mutation)).toEqual({applied:true});
  else await expect(f.client.withIdleUndoWorkspace(mutation)).rejects.toThrow();
  expect(mutation).toHaveBeenCalledTimes(state==='idle'||state==='other-workspace'?1:0);
 }
});

test.each(['idle','same-workspace','new-input'])('Restore uses the native workspace activity/admission guard: %s',async(state)=>{
 for(const route of ['message','all','force']){
  const f=fixture(),restore=jest.fn(async()=>({applied:true,conflicts:[],touchedFiles:['report.md']}));
  f.client.gitUndoAvailable=true;Object.assign(f.client.gitUndo,{restoreToMessage:restore,restoreAll:restore,forceRestore:restore});
  f.client.setRevertedSegment('ses_parent',{isActive:true,discarded:false,restoreCommit:'head',undoTargetCommit:'base',fileSet:['report.md']});
  f.active.mockImplementation(async():Promise<Record<string,string>>=>{if(state==='new-input')await f.client.getWorkspaceMutationGate().admit(async()=>{});return state==='same-workspace'?{ses_parent:'running'}:{};});
  const result=()=>route==='message'?f.client.restoreFromMessage('msg_A','msg_finalA',{sessionId:'ses_parent',messageIds:['msg_A','msg_finalA']}):f.client.restoreAll({sessionId:'ses_parent',force:route==='force'});
  if(state==='idle')expect(await result()).toMatchObject({applied:true});else await expect(result()).rejects.toThrow(/Restore was not applied/);
  expect(restore).toHaveBeenCalledTimes(state==='idle'?1:0);
 }
});

test('child-only reports bind without any final main file summary, even for a reused child',async()=>{
 const f=fixture();f.proof.reports=[];Object.assign(f.proof,{children:[{childId:'ses_reused',rootId:'msg_A',ambiguous:true}]});
 f.backend.sessions.getSession.mockResolvedValue({id:'ses_reused',parentId:'ses_parent',location:{directory:'D:/workspace'}} as any);
 const text='<!-- oc-ui:reply-to=msg_A -->\nChild result\n<!-- oc-ui:files='+JSON.stringify({version:1,sessionId:'ses_parent',taskId:'msg_A',added:['child.py'],modified:[],deleted:[]})+' -->';
 f.backend.sessions.messages.mockImplementation(async()=>({items:[message({id:'msg_childFinal',type:'assistant',time:{created:120,completed:130},content:[{type:'text',text}]},'ses_reused')]}));
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['child.py'],commitHead:'head-A'});
 expect(f.commit).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'child.py'}],['msg_finalA']);
});

test('a child report read failure preserves known files but cannot bind an incomplete checkpoint',async()=>{
 const f=fixture();Object.assign(f.proof,{children:[{childId:'ses_unreadable',rootId:'msg_A',ambiguous:false}]});f.backend.sessions.getSession.mockRejectedValue(Error('offline'));
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],settlementPending:true});expect(f.commit).not.toHaveBeenCalled();
});
