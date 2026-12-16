jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {BackendOperationError} from '../transport/protocol/BackendContract';
import {OpenCodeClient} from '../OpenCodeClient';
import {stripReplyMetadata} from '../association/ReplyMetadata';
function fixture(){
 const client=Object.create(OpenCodeClient.prototype) as any,scope={sessionId:'ses_parent',rootId:'msg_A',anchorId:'msg_replyA'};
 const admit=jest.fn(async()=>{});client.protocolBinding={native:{sessions:{admit}},isCurrent:()=>true,generation:7};
 client.nativeAppendRootsBySession=new Map();client.backgroundReader={pendingScope:()=>scope};
 client.readBackgroundRounds=jest.fn(async()=>[{...scope,phase:'working'}]);
 return {client,scope,admit};
}
test('background append validates fresh task state, records root identity before admission and never opens a foreground turn',async()=>{
 const f=fixture();f.admit.mockImplementation(async()=>{expect(f.client.nativeAppendRootsBySession.get('ses_parent').size).toBe(1);});
 const result=await f.client.appendBackgroundPrompt('ses_parent','msg_A','Visualize masks');
 expect(result.generation).toBe(7);expect(f.client.nativeAppendRootsBySession.get('ses_parent').get(result.inboxId)).toBe('msg_A');
 const [session,payload]=f.admit.mock.calls[0] as unknown as [string,any];
 expect(session).toBe('ses_parent');expect(payload).toMatchObject({id:result.inboxId,delivery:'queue',metadata:{ocUiTask:{version:1,sessionId:'ses_parent',taskId:'msg_A'}}});
 expect(stripReplyMetadata(payload.text)).toBe('Visualize masks');
});
test('a task that completed since the UI observation rejects append before any admission',async()=>{
 const f=fixture();f.client.readBackgroundRounds.mockResolvedValue([{...f.scope,phase:'complete'}]);
 await expect(f.client.appendBackgroundPrompt('ses_parent','msg_A','More work')).rejects.toThrow('no longer appendable');expect(f.admit).not.toHaveBeenCalled();
});

test('ambiguous admission keeps its durable identity and disables retries instead of presenting failure',async()=>{
 const f=fixture();f.admit.mockRejectedValue(new BackendOperationError('ambiguous','admit'));
 const result=await f.client.appendBackgroundPrompt('ses_parent','msg_A','More context');
 expect(result.uncertain).toBe(true);expect(f.client.nativeAppendRootsBySession.get('ses_parent').get(result.inboxId)).toBe('msg_A');expect(f.admit).toHaveBeenCalledTimes(1);
});

test('a handoff can start an Append read but requires a confirmed matching pending scope before admission',async()=>{
 const f=fixture();
 let pending=false;
 f.client.backgroundReader={pendingScope:()=>pending?f.scope:undefined,handoffScope:()=>f.scope};
 f.client.readBackgroundRounds.mockResolvedValue([{...f.scope,anchorId:'msg_other',phase:'working'}]);
 await expect(f.client.appendBackgroundPrompt('ses_parent','msg_A','More')).rejects.toThrow('no longer appendable');
 expect(f.admit).not.toHaveBeenCalled();
 f.client.readBackgroundRounds.mockImplementation(async()=>{pending=true;return [{...f.scope,phase:'working'}];});
 await f.client.appendBackgroundPrompt('ses_parent','msg_A','More');
 expect(f.admit).toHaveBeenCalledTimes(1);
 expect(f.admit).toHaveBeenCalledWith('ses_parent',expect.objectContaining({metadata:expect.objectContaining({ocUiTask:expect.objectContaining({taskId:'msg_A'})})}));
});
