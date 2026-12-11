jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {SidebarProvider} from '../SidebarProvider';
import {KeyedSerialQueue} from '../runtime/KeyedSerialQueue';
function fixture(initial:any[]=[]){
 const p=Object.create(SidebarProvider.prototype) as any,records:any[]=structuredClone(initial),postMessage=jest.fn(),queue=new KeyedSerialQueue();
 p.readSnapshot=jest.fn(async()=>({obj:{sessionData:{messages:[{id:'msg_root',role:'user'},{id:'msg_anchor',role:'assistant'}]}}}));
 p.readChangeLists=jest.fn(async()=>records);
 p.getChangeListStore=()=>({updateAtomic:(id:string,update:(rows:any[])=>any[])=>queue.run(id,async()=>{const next=update(records);records.splice(0,records.length,...next);return records;})});
 p.upsertChangeList=jest.fn(async(_s:string,r:any)=>{const i=records.findIndex(v=>v.id===r.id);if(i<0)records.push(r);else records[i]=r;});
 p._view={webview:{postMessage}};p.resolveInternalRepo=jest.fn(async()=>null);p.uiDebugChannel={appendLine:jest.fn()};
 return {p,records,postMessage,scope:{sessionId:'ses_A',rootId:'msg_root',anchorId:'msg_anchor',replyId:'msg_final'}};
}
test.each([{files:['code.py']},{files:[]}])('collect once after final, including empty results, and reuse the frozen receipt on reload: %j',async ({files})=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async()=>({files,shared:[]}))};
 await f.p.settleBackgroundPromptChanges(f.scope);await f.p.settleBackgroundPromptChanges(f.scope);
 expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);expect(f.postMessage).toHaveBeenCalledTimes(1);
 expect(f.records[0]).toMatchObject({files,fileEvidenceVersion:3,collectedReplyId:'msg_final',collectionState:'complete'});
 const restored=fixture(f.records);restored.p.client={settleNativePromptChanges:jest.fn()};await restored.p.settleBackgroundPromptChanges(restored.scope);
 expect(restored.p.client.settleNativePromptChanges).not.toHaveBeenCalled();
});
test('workspace-busy results remain visible and stable without another collection or preview',async()=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:['a.py','b.py'],shared:[],settlementPending:true}))};
 await f.p.settleBackgroundPromptChanges(f.scope);await f.p.settleBackgroundPromptChanges(f.scope);
 expect(f.records[0]).toMatchObject({files:['a.py','b.py'],settlementPending:true,collectionState:'complete'});
 expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);expect(f.postMessage).toHaveBeenCalledTimes(1);
});
test('a failed collection is recorded once and is not repeated by reload or timer discovery',async()=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async()=>{throw Error('unavailable');})};
 await f.p.settleBackgroundPromptChanges(f.scope);await f.p.settleBackgroundPromptChanges(f.scope);
 expect(f.records[0]).toMatchObject({collectionState:'failed',files:[]});expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);
 const restored=fixture(f.records);restored.p.client={settleNativePromptChanges:jest.fn()};await restored.p.settleBackgroundPromptChanges(restored.scope);
 expect(restored.p.client.settleNativePromptChanges).not.toHaveBeenCalled();
});
test('legacy lists built from workspace diffs are replaced once, including clearing a foreign file',async()=>{
 const f=fixture([{id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:['build_latex.py'],sharedFiles:['build_latex.py'],settledReplyId:'msg_final',fileEvidenceVersion:2}]);
 f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:[],shared:[]}))};
 await f.p.settleBackgroundPromptChanges(f.scope);await f.p.settleBackgroundPromptChanges(f.scope);
 expect(f.records[0].files).toEqual([]);expect(f.records[0].sharedFiles).toEqual([]);expect(f.postMessage).toHaveBeenCalledWith(expect.objectContaining({type:'diffFileList',files:[]}));expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);
});
test('concurrent calls for the same terminal reply admit only one collection',async()=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:['a.py'],shared:[]}))};
 await Promise.all([f.p.settleBackgroundPromptChanges(f.scope),f.p.settleBackgroundPromptChanges(f.scope)]);
 expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);expect(f.postMessage).toHaveBeenCalledTimes(1);
});
test('a newer native final has a distinct receipt while a hidden root cannot be collected',async()=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:['a.py'],shared:[]}))};
 await f.p.settleBackgroundPromptChanges(f.scope);await f.p.settleBackgroundPromptChanges({...f.scope,replyId:'msg_newFinal'});
 expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(2);
 const hidden=fixture();hidden.p.readSnapshot.mockResolvedValue({obj:{sessionData:{messages:[],segments:[]}}});hidden.p.client={settleNativePromptChanges:jest.fn()};await hidden.p.settleBackgroundPromptChanges(hidden.scope);expect(hidden.p.client.settleNativePromptChanges).not.toHaveBeenCalled();
});

test('all V2 prompts bypass the legacy diff emitter and use the one-shot collector',async()=>{
 const f=fixture(),defer=jest.fn(async()=>{}),emit=jest.fn();
 f.p.client={supportsIndependentBackgroundTasks:true,deferNativePromptChanges:defer,hasNativeBackgroundWriters:jest.fn()};f.p.changeListEmitter={emit};
 const identity={sessionId:'ses_A',rootUserMessageId:'msg_root',assistantMessageId:'msg_anchor'};
 expect(await f.p.commitPendingTurnChangesFromAuthoritativeFiles(identity)).toEqual({status:'skipped',reason:'background-prompt-changes-deferred'});
 await f.p.emitDiffFileList(identity,{});await f.p.emitDiffFileListWithRetry(identity,{});
 expect(defer).toHaveBeenCalledWith('ses_A','msg_root','msg_anchor');expect(emit).not.toHaveBeenCalled();
});

test('all V2 prompts bypass the legacy diff emitter and use the one-shot collector',async()=>{
 const f=fixture(),defer=jest.fn(async()=>{}),emit=jest.fn();
 f.p.client={supportsIndependentBackgroundTasks:true,deferNativePromptChanges:defer,hasNativeBackgroundWriters:jest.fn()};f.p.changeListEmitter={emit};
 const identity={sessionId:'ses_A',rootUserMessageId:'msg_root',assistantMessageId:'msg_anchor'};
 expect(await f.p.commitPendingTurnChangesFromAuthoritativeFiles(identity)).toEqual({status:'skipped',reason:'background-prompt-changes-deferred'});
 await f.p.emitDiffFileList(identity,{});await f.p.emitDiffFileListWithRetry(identity,{});
 expect(defer).toHaveBeenCalledWith('ses_A','msg_root','msg_anchor');expect(emit).not.toHaveBeenCalled();
});

test('Undo preparation reclassifies only persisted terminal collections, without a new file scan',async()=>{
 const f=fixture([{id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:['a.py'],fileEvidenceVersion:3,collectedReplyId:'msg_final',collectionState:'complete',settlementPending:true}]);
 const round={...f.scope,replyId:'msg_final',parentId:'msg_root',phase:'complete',text:'Done',createdAt:1,completedAt:2,observedAt:3,version:'a'.repeat(64),orderedIds:['msg_root','msg_anchor','msg_final'],childIds:[],children:[]};
 f.p.readSnapshot.mockResolvedValue({obj:{sessionData:{meta:{backgroundRounds:[round,{...round,rootId:'msg_other',phase:'working'}]}}}});
 f.p.client={finishUncheckpointedPrompt:jest.fn(async()=>{}),settleNativePromptChanges:jest.fn()};
 await f.p.prepareUndoCheckpoints('ses_A');
 expect(f.p.client.finishUncheckpointedPrompt).toHaveBeenCalledWith(expect.objectContaining({rootId:'msg_root'}),['a.py'],'msg_final');
 expect(f.p.client.finishUncheckpointedPrompt).toHaveBeenCalledTimes(1);expect(f.p.client.settleNativePromptChanges).not.toHaveBeenCalled();
});
