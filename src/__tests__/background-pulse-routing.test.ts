jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,v:unknown)=>v})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {OpenCodeClient} from '../OpenCodeClient';
function fixture(){const client=new OpenCodeClient() as any;client.protocolBinding={native:{}};client.stablePulseRootSessionBySubagent.set('ses_child','ses_parent');
 client.turnFinalMsgIdBySession.set('ses_parent','msg_latest_B');client.backgroundReader={reportRoot:jest.fn(()=> 'msg_A'),messageRoot:jest.fn(()=> 'msg_A'),pendingScope:jest.fn(()=>({anchorId:'msg_answerA'}))};return client;}
test('native child activity uses the proven pending task anchor instead of the latest session final',()=>{
 const client=fixture();expect(client.resolveBackgroundPulseTarget('ses_child','subagent')).toMatchObject({targetSessionId:'ses_parent',agentSessionId:'ses_child',anchorAssistantId:'msg_answerA',promptScoped:true});
 client.backgroundReader.reportRoot.mockReturnValue('unknown');expect(client.resolveBackgroundPulseTarget('ses_child','subagent').anchorAssistantId).toBeUndefined();
});
test('main continuation activity follows its own message identity and legacy sessions retain their existing route',()=>{
 const client=fixture();expect(client.resolveBackgroundPulseTarget('ses_parent','main','msg_continuation').anchorAssistantId).toBe('msg_answerA');
 expect(client.backgroundReader.messageRoot).toHaveBeenCalledWith('ses_parent','msg_continuation');
 client.protocolBinding=undefined;expect(client.resolveBackgroundPulseTarget('ses_child','subagent')).toMatchObject({anchorAssistantId:'msg_latest_B',promptScoped:false});
});
