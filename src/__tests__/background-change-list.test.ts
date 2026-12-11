jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {SidebarProvider} from '../SidebarProvider';
function fixture(){
 const p=Object.create(SidebarProvider.prototype) as any,records:any[]=[],postMessage=jest.fn();
 p.readSnapshot=jest.fn(async()=>({obj:{sessionData:{messages:[{id:'msg_root',role:'user'},{id:'msg_anchor',role:'assistant'}]}}}));
 p.readChangeLists=jest.fn(async()=>records);p.upsertChangeList=jest.fn(async(_s:string,r:any)=>{const i=records.findIndex(v=>v.id===r.id);if(i<0)records.push(r);else records[i]=r;});
 p._view={webview:{postMessage}};p.resolveInternalRepo=jest.fn(async()=>null);
 return {p,records,postMessage,scope:{sessionId:'ses_A',rootId:'msg_root',anchorId:'msg_anchor',replyId:'msg_final'}};
}
test('Git failure leaves a persisted read-only list anchored to the owning final projection',async()=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async(_s:any,_r:any,publish:any)=>{await publish({files:['code.py'],shared:['code.py'],unverified:['code.py'],settlementPending:true});throw Error('Git failed');})};
 await expect(f.p.settleBackgroundPromptChanges(f.scope)).rejects.toThrow('Git failed');
 expect(f.records[0]).toMatchObject({anchorMessageId:'msg_anchor',rootUserMessageId:'msg_root',files:['code.py'],unverifiedFiles:['code.py'],settlementPending:true,promptOwned:true});
 expect(f.postMessage).toHaveBeenCalledWith(expect.objectContaining({type:'diffFileList',sessionId:'ses_A',anchorMessageId:'msg_anchor'}));
});
test('unchanged pending lists do not repeatedly persist or render, and keep the settlement checkpoint alive',async()=>{
 const f=fixture(),result={files:['code.py'],shared:['code.py'],settlementPending:true};
 f.p.client={settleNativePromptChanges:jest.fn(async(_s:any,_r:any,publish:any)=>{await publish(result);return result;})};
 expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(false);expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(false);
 expect(f.p.upsertChangeList).toHaveBeenCalledTimes(1);expect(f.postMessage).toHaveBeenCalledTimes(1);
});

test.each([{files:['code.py']},{files:[] as string[]}])('successful settlement is reused across reload, including no-file results: %j',async ({files})=>{
 const f=fixture();f.p.client={settleNativePromptChanges:jest.fn(async()=>({files,shared:[]}))};
 expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(true);
 expect(f.records[0]).toMatchObject({files,settledReplyId:'msg_final',settlementPending:false});
 const g=fixture();g.records.push(...JSON.parse(JSON.stringify(f.records)));g.p.client={settleNativePromptChanges:jest.fn()};
 expect(await g.p.settleBackgroundPromptChanges(g.scope)).toBe(true);expect(g.p.client.settleNativePromptChanges).not.toHaveBeenCalled();
 if(!files.length)expect(f.postMessage).not.toHaveBeenCalled();
});
test('an older completed reply cannot suppress settlement of a newer result for the same prompt',async()=>{
 const f=fixture();f.records.push({id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:['old.py'],settledReplyId:'msg_older'});
 f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:['new.py'],shared:[]}))};
 expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(true);expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);
});
test('legacy lists reuse only the persisted Git binding for root, anchor and exact final reply',async()=>{
 const f=fixture();f.records.push({id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:['a.py'],commitHead:'head_A'});
 f.p.readPersistedSessionMap=jest.fn(async()=>({msgToCommit:{msg_root:'head_A',msg_anchor:'head_A',msg_final:'head_A'}}));
 f.p.client={settleNativePromptChanges:jest.fn()};
 expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(true);expect(f.p.client.settleNativePromptChanges).not.toHaveBeenCalled();expect(f.records[0].settledReplyId).toBe('msg_final');
});

test('a legacy commit with a pending fence is not accepted as completed settlement',async()=>{
 const f=fixture();f.records.push({id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:['a.py'],commitHead:'head_A'});
 f.p.readPersistedSessionMap=async()=>({msgToCommit:{msg_root:'head_A',msg_anchor:'head_A',msg_final:'head_A'},pendingPromptChanges:['msg_root']});
 f.p.client={settleNativePromptChanges:jest.fn(async()=>undefined)};
 expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(false);expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);
});


test('an old unverified no-commit receipt is rechecked rather than accepted as successful settlement',async()=>{
 const f=fixture();f.records.push({id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:['old.py'],sharedFiles:['old.py'],unverifiedFiles:['old.py'],commitHead:'',settledReplyId:'msg_final'});
 f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:[],shared:[],evidencePending:true,settlementPending:true}))};
 expect(await f.p.settleBackgroundPromptChanges(f.scope)).toBe(false);
 expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);
 expect(f.records[0]).toMatchObject({settlementPending:true,fileEvidenceVersion:2});
 expect(f.records[0].settledReplyId).toBeUndefined();
});

test('a missing-summary result rechecks child files even when it reuses the earlier anchor reply ID',async()=>{
 const f=fixture(),scope={...f.scope,replyId:'msg_anchor'};
 const snapshot=await f.p.readSnapshot();snapshot.obj.sessionData.meta={backgroundRounds:[{...scope,completionNotice:'missing_summary',version:'e'.repeat(64)}]};f.p.readSnapshot.mockResolvedValue(snapshot);
 f.records.push({id:'system:changeList:prompt:msg_root',rootUserMessageId:'msg_root',anchorMessageId:'msg_anchor',promptOwned:true,files:[],settledReplyId:'msg_anchor',settlementPending:false});
 f.p.client={settleNativePromptChanges:jest.fn(async()=>({files:['child.py'],shared:[]}))};
 expect(await f.p.settleBackgroundPromptChanges(scope)).toBe(true);expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);expect(f.records[0]).toMatchObject({files:['child.py'],settledRoundVersion:'e'.repeat(64)});
 expect(await f.p.settleBackgroundPromptChanges(scope)).toBe(true);expect(f.p.client.settleNativePromptChanges).toHaveBeenCalledTimes(1);
});
