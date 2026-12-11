import {filterWorkspaceGitFiles} from '../changes/GitIgnoreFilter';
jest.mock('../changes/GitIgnoreFilter',()=>({filterWorkspaceGitFiles:jest.fn(async(_root:string,files:string[])=>files)}));
jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine:()=>{},dispose:()=>{}})}}),{virtual:true});
import { OpenCodeClient } from '../OpenCodeClient';
import { message } from '../transport/protocol/V2Codec';

function fixture(){
    const client=new OpenCodeClient() as any,root='D:/workspace';client.workspaceRoot=root;
    const scope={sessionId:'ses_parent',rootId:'msg_A',anchorId:'msg_anchorA'};
    const record=(id:string,type:string)=>message({id,type,time:{created:100},content:id==='msg_anchorA'?[{type:'tool',id:'call_write',name:'write',state:{status:'completed',input:{filePath:'a.py'}}}]:[]},scope.sessionId);
    const active=jest.fn(async():Promise<Record<string,string>>=>({}));
    const backend={transport:{connection:{directory:root}},controls:{active,changedFiles:jest.fn(async()=>['a.py'])},sessions:{getSession:jest.fn(async()=>({location:{directory:root}}))}};
    client.protocolBinding={native:backend,isCurrent:()=>true};
    client.readBackgroundRounds=jest.fn(async()=>[]);
    client.backgroundReader.changeProof=()=>({records:[record('msg_A','user'),record('msg_anchorA','assistant'),record('msg_finalA','assistant')],owners:new Map([['msg_A','msg_A'],['msg_anchorA','msg_A'],['msg_finalA','msg_A']]),children:[]});
    client.gitUndoAvailable=true;client.isSessionUndoEnabled=()=>true;
    client.buildValidatedAuthoritativeChangeSpecs=jest.fn(async(_s:string,_r:string,files:string[])=>files.map(path=>({type:'update',path})));
    const commitPromptChanges=jest.fn(async()=>({commitHash:'head-A',baseCommit:'base-A',touchedFiles:['a.py']}));
    client.gitUndo={markPromptChangesPending:jest.fn(async()=>{}),commitPromptChanges,hasPendingPromptChanges:async()=>false,filterPromptFiles:async(_s:string,_r:string,files:string[])=>files,mergePromptFileConflicts:jest.fn(async()=>[])};
    return {client,backend,scope,commitPromptChanges,active};
}

test('a background result commits to explicit A identities without borrowing or clearing B state',async()=>{
    const f=fixture();const b={pendingUserLocalKey:'msg_B'};f.client.turnStateBySession.set('ses_other',b);
    const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
    expect(result).toMatchObject({files:['a.py'],shared:[],commitHead:'head-A',commitBase:'base-A'});
    expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'a.py'}],[],['msg_finalA']);
    expect(f.client.turnStateBySession.get('ses_other')).toBe(b);
});

test('any writer in the workspace defers snapshots, and a new writer after provenance reads prevents commit',async()=>{
    for(const calls of [0,1]){
        const f=fixture();f.active.mockImplementation(async():Promise<Record<string,string>>=>f.active.mock.calls.length>calls?{ses_writer:'running'}:{});
        const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');if(calls===0)expect(result).toMatchObject({files:['a.py'],shared:[],settlementPending:true});else expect(result).toMatchObject({files:['a.py'],settlementPending:true});expect(f.commitPromptChanges).not.toHaveBeenCalled();
    }
});

test('foreground-only turns with no deferred marker are never retrospectively re-committed',async()=>{
    const f=fixture();expect(await f.client.settleNativePromptChanges(f.scope)).toEqual({files:[],shared:[]});
    expect(f.commitPromptChanges).not.toHaveBeenCalled();expect(f.backend.controls.changedFiles).not.toHaveBeenCalled();
});

test('service rebind during native provenance read cannot publish or commit old observations',async()=>{
    const f=fixture();f.client.readBackgroundRounds.mockImplementation(async()=>{f.client.protocolBinding={native:f.backend,isCurrent:()=>true};return [];});
    expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toBeUndefined();expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('overlap fences survive the other prompt leaving the monitor before this prompt settles',async()=>{
    const f=fixture();f.client.gitUndo.mergePromptFileConflicts.mockResolvedValue(['a.py']);
    expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],shared:['a.py']});
    expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[],['a.py'],['msg_finalA']);
});

test('Git failure freezes the collected list without publishing intermediate previews',async()=>{
 const f=fixture(),preview=jest.fn(async()=>true);f.commitPromptChanges.mockRejectedValue(Error('git unavailable'));
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA',preview)).toMatchObject({files:['a.py'],shared:[],settlementPending:true});
 expect(preview).not.toHaveBeenCalled();
});

test('unverified reused-child files never reach the exclusive commit specifications',async()=>{
 const f=fixture(),row=message({id:'msg_A',type:'user',time:{created:100}},'ses_parent');
 f.client.backgroundReader.changeProof=()=>({records:[row],owners:new Map([['msg_A','msg_A'],['msg_anchorA','msg_A'],['msg_finalA','msg_A']]),children:[{childId:'ses_reused',rootId:'msg_A',ambiguous:true}]});
 f.backend.sessions.getSession.mockResolvedValue({parentId:'ses_parent',location:{directory:'D:/workspace'}} as any);
 (f.backend.sessions as any).messages=async(id:string)=>({items:[message({id:'msg_child',type:'user',time:{created:100}},id)]});
 const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');expect(result).toMatchObject({files:[],shared:[]});
 expect(f.client.buildValidatedAuthoritativeChangeSpecs).toHaveBeenCalledWith('ses_parent','msg_A',[]);
});

test('settlement after reload re-proves the original prompt without requiring another final publication',async()=>{
 const f=fixture(),proof=f.client.backgroundReader.changeProof();let loaded=false;
 f.client.backgroundReader.changeProof=()=>loaded?proof:undefined;
 f.client.readBackgroundRounds=jest.fn(async()=>{loaded=true;return [];});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({commitHead:'head-A'});
 expect(f.client.readBackgroundRounds).toHaveBeenCalledWith([f.scope],new Map([['msg_anchorA','msg_A']]));
});
test('a foreign reply cannot borrow a valid root for file settlement or Undo',async()=>{
 const f=fixture();f.client.readBackgroundRounds=jest.fn(async()=>[]);
 await expect(f.client.settleNativePromptChanges(f.scope,'msg_B_reply')).rejects.toThrow('ownership proof');
 expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('each deferred settlement refreshes conflicts even when the old proof still owns the reply',async()=>{
 const f=fixture();f.client.isSessionUndoEnabled=()=>false;
 await f.client.settleNativePromptChanges(f.scope,'msg_finalA');await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
 expect(f.client.readBackgroundRounds).toHaveBeenCalledTimes(2);
});

test('a declared reply can bind its UI alias while model-only file claims remain excluded from Undo',async()=>{
 const f=fixture(),proof=f.client.backgroundReader.changeProof();
 proof.owners.delete('msg_finalA');
 const report={version:1,sessionId:'ses_parent',taskId:'msg_A',added:['candidate.py'],modified:[],deleted:[]};
 const candidate=message({id:'msg_finalA',type:'assistant',time:{created:120,completed:130},snapshot:{files:['candidate.py']},content:[]},'ses_parent');
 f.client.backgroundReader.changeProof=()=>({...proof,records:[...proof.records.filter((r:any)=>r.id!=='msg_finalA'),candidate],taskIds:new Set(['msg_A']),declaredOwners:new Map([['msg_finalA','msg_A']]),reports:[{report,messageId:'msg_finalA',at:130}]});
 const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
 expect(result).toMatchObject({files:['candidate.py'],shared:[],unverified:['candidate.py']});
 expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[],['candidate.py'],['msg_finalA']);
});

test('declared display anchors do not prevent native file evidence from settling, and foreign anchors still fail',async()=>{
 const f=fixture(),proof=f.client.backgroundReader.changeProof();
 proof.records.push({...proof.records.find((r:any)=>r.id==='msg_anchorA'),id:'msg_nativeWrite'});proof.owners.set('msg_nativeWrite','msg_A');proof.owners.delete('msg_anchorA');
 f.client.backgroundReader.changeProof=()=>({...proof,taskIds:new Set(['msg_A']),declaredOwners:new Map([['msg_anchorA','msg_A']])});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],shared:[],commitHead:'head-A'});
 expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'a.py'}],[],['msg_finalA']);
 f.client.backgroundReader.changeProof=()=>({...proof,taskIds:new Set(['msg_A']),declaredOwners:new Map([['msg_anchorA','msg_B']])});
 await expect(f.client.settleNativePromptChanges(f.scope,'msg_finalA')).rejects.toThrow('ownership proof');
});

function withReport(f:ReturnType<typeof fixture>,paths=['reported.py']){
 const proof=f.client.backgroundReader.changeProof();
 f.client.backgroundReader.changeProof=()=>({...proof,taskIds:new Set(['msg_A']),reports:[{messageId:'msg_finalA',at:140,report:{version:1,sessionId:'ses_parent',taskId:'msg_A',added:paths,modified:[],deleted:[]}}]});
}
test('a main report defines the list even when files have no global diff or native mutation proof',async()=>{
 const f=fixture();withReport(f);
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['reported.py'],unverified:['reported.py']});
 expect(f.client.buildValidatedAuthoritativeChangeSpecs).toHaveBeenCalledWith('ses_parent','msg_A',[]);
 expect(f.backend.controls.changedFiles).not.toHaveBeenCalled();
});
test('busy workspace publishes reported files without walking reused child history',async()=>{
 const f=fixture();withReport(f);const proof=f.client.backgroundReader.changeProof();
 f.client.backgroundReader.changeProof=()=>({...proof,children:[{childId:'ses_old',rootId:'msg_A',ambiguous:true}]});
 f.active.mockResolvedValue({ses_writer:'running'});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['reported.py'],settlementPending:true});
 expect(f.backend.sessions.getSession).toHaveBeenCalledTimes(1); // Active writer only.
 expect(f.commitPromptChanges).not.toHaveBeenCalled();
});
test('unavailable child proof cannot discard the main report or grant Undo',async()=>{
 const f=fixture();withReport(f);const proof=f.client.backgroundReader.changeProof();
 f.client.backgroundReader.changeProof=()=>({...proof,children:[{childId:'ses_old',rootId:'msg_A',ambiguous:true}]});
 f.backend.sessions.getSession.mockRejectedValue(Error('child unavailable'));
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['reported.py'],unverified:['reported.py'],settlementPending:true});
 expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('reported paths are Git-ignore filtered before display and never committed from the report alone',async()=>{
 const f=fixture();withReport(f,['keep.py','ignored.py']);
 jest.mocked(filterWorkspaceGitFiles).mockImplementationOnce(async(_root,files)=>files.filter(p=>p!=='ignored.py'));
 const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
 expect(result).toMatchObject({files:['keep.py'],unverified:['keep.py']});
 expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[],['keep.py'],['msg_finalA']);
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
