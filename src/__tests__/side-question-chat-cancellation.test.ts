jest.mock('vscode',()=>({window:{createOutputChannel:()=>({appendLine:()=>undefined})}}),{virtual:true});
import { OpenCodeClient } from '../OpenCodeClient';
function client(){return {
    ensureServer:jest.fn(async()=>undefined),repairFailedCompaction:jest.fn(async():Promise<void>=>undefined),nativeBackend:undefined,
    manualCompactions:new Set(),parseModelRef:()=>undefined,expectedMainAgentBySession:new Map(),turnStateBySession:new Map(),eventListeners:new Set(),
    requestJson:jest.fn(async()=>undefined),waitForTurnCompletionFinal:jest.fn(()=>new Promise(()=>undefined)),
};}
test('cancelling a side chat releases its stream callback without interrupting any other session',async()=>{
    const c=client(),controller=new AbortController(),operation=OpenCodeClient.prototype.chat.call(c as any,'Question',{sessionId:'ses_side',signal:controller.signal},()=>undefined);
    for(let i=0;i<8;i++)await Promise.resolve();expect(c.eventListeners.size).toBe(1);controller.abort();
    await expect(operation).rejects.toThrow('cancelled');expect(c.eventListeners.size).toBe(0);
    expect(c.requestJson).toHaveBeenCalledTimes(1);expect(c.requestJson.mock.calls[0]).toContain('/session/ses_side/prompt_async');
});
test('cancellation during preparation cannot admit another model request',async()=>{
    const c=client(),controller=new AbortController();let release!:()=>void;
    c.repairFailedCompaction.mockImplementation(()=>new Promise<void>(r=>{release=r;}));
    const operation=OpenCodeClient.prototype.chat.call(c as any,'Question',{sessionId:'ses_side',signal:controller.signal});
    for(let i=0;i<5;i++)await Promise.resolve();controller.abort();release();await expect(operation).rejects.toThrow('cancelled');expect(c.requestJson).not.toHaveBeenCalled();
});
