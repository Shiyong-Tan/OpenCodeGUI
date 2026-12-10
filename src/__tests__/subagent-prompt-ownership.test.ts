jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {SidebarProvider} from '../SidebarProvider';
test('native status emits exact invocation title/root and never emits unproven restored children',()=>{
    const provider=Object.create(SidebarProvider.prototype) as any,postMessage=jest.fn();
    provider._view={webview:{postMessage}};
    provider.client={supportsIndependentBackgroundTasks:true,getNativeChildPresentation:(_p:string,id:string)=>id==='child_A'?{rootId:'msg_A',assistantId:'msg_callA',title:'Current privacy verification'}:undefined};
    provider.subagentProgressBySession=new Map([
        ['child_A',{taskId:'child_A',parentSessionId:'ses_parent',description:'coder',title:'Old session title',state:'running'}],
        ['unknown',{taskId:'unknown',parentSessionId:'ses_parent',description:'verifier',title:'Unproven',state:'running'}],
    ]);
    provider.cleanSubagentTitle=(v:string)=>v;provider.logSubagentRoute=()=>{};
    provider.emitSubagentStatus();
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({agents:[expect.objectContaining({sessionId:'child_A',ownerUserMsgId:'msg_A',ownerAssistantMsgId:'msg_callA',title:'Current privacy verification'})]}));
});
