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
