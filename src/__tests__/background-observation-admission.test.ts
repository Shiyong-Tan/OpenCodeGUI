jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {OpenCodeClient} from '../OpenCodeClient';
test('new admission invalidates both an in-flight background read and an already read publication receipt',async()=>{
 const client=new OpenCodeClient() as any;client.protocolBinding={native:{},isCurrent:()=>true};
 let release!:(rows:any[])=>void;client.backgroundReader.read=()=>new Promise(r=>release=r);
 const scope={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchor'},round={...scope,phase:'complete',version:'a'.repeat(64)};
 const reading=client.readBackgroundRounds([scope]);await Promise.resolve();await client.getWorkspaceMutationGate().admit(async()=>{});release([round]);
 await expect(reading).rejects.toThrow('inputs changed');expect(client.isBackgroundObservationCurrent(round)).toBe(false);
 client.backgroundReader.read=async()=>[round];await client.readBackgroundRounds([scope]);expect(client.isBackgroundObservationCurrent(round)).toBe(true);
 await client.getWorkspaceMutationGate().admit(async()=>{});expect(client.isBackgroundObservationCurrent(round)).toBe(false);client.protocolBinding=undefined;await client.dispose();
});
