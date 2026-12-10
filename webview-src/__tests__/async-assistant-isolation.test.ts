import * as fs from 'fs';
import * as vm from 'vm';
import * as ts from 'typescript';

const source=ts.createSourceFile('main.js',fs.readFileSync('media/main.js','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
function fn(name:string,context:vm.Context){
    let node:ts.FunctionDeclaration|undefined;
    const visit=(n:ts.Node)=>{if(ts.isFunctionDeclaration(n)&&n.name?.text===name)node=n;else ts.forEachChild(n,visit);};visit(source);
    if(!node)throw Error(name);return vm.runInContext('('+node.getText(source)+')',context);
}
function fixture(){
    const a={id:'msg_anchorA',role:'assistant',text:'A original',meta:{isThinking:false}},b={id:'msg_B',role:'assistant',text:'B segmentation',meta:{isThinking:true}};
    const session={currentTurnAssistantKey:b.id,currentTurnAssistantMsgId:b.id,thinkingId:b.id,streamMode:'meta',
        messagesById:new Map([[a.id,a],[b.id,b]]),backgroundRounds:[{anchorId:a.id,replyId:'msg_replyA'}]};
    const context=vm.createContext({getSessionState:()=>session,getEventMessageId:(m:{messageId?:string})=>m.messageId,
        vscode:{postMessage:jest.fn()},console:{log:()=>{}},getEventChunkText:()=>'',shouldDropHiddenControlAssistant:()=>false,
        attemptAssistantUpgrade:jest.fn(),updateSendGate:jest.fn(),markVolatileAssistantPresentation:jest.fn(),
        wordCompletionController:undefined,isTempFinalTraceEnabled:()=>false,assertInvariants:jest.fn()});
    context.shouldDropForeignAssistantUpdate=fn('shouldDropForeignAssistantUpdate',context);
    return {session,context,a,b};
}
test.each(['handleAssistantMeta','handleChatChunk','handleChatDone'])('late A %s cannot mutate B text, identity, timing or pending upgrade',name=>{
    const f=fixture(),before=JSON.stringify(f.session,(k,v)=>v instanceof Map?[...v]:v);
    fn(name,f.context)('ses_parent',{assistantMsgId:'msg_replyA',messageId:'msg_replyA',lastText:'A late 299 chars',tmpKey:'tmp:B',completedAt:500});
    expect(JSON.stringify(f.session,(k,v)=>v instanceof Map?[...v]:v)).toBe(before);
    expect(f.context.attemptAssistantUpgrade).not.toHaveBeenCalled();
});
test('a current B update still replaces its own text while A stays independent',()=>{
    const f=fixture();fn('handleAssistantMeta',f.context)('ses_parent',{assistantMsgId:'msg_B',messageId:'msg_B',lastText:'B latest'});
    expect(f.b.text).toBe('B latest');expect(f.a.text).toBe('A original');
});

test('queued content is rejected by its captured root even before background discovery',()=>{
    const f=fixture();f.session.backgroundRounds=[];(f.session as any).lastTurnUserId='msg_userB';
    fn('handleAssistantMeta',f.context)('ses_parent',{assistantMsgId:'msg_unknown_old',messageId:'msg_unknown_old',foregroundUserMsgId:'msg_userA',lastText:'A old'});
    expect(f.b.text).toBe('B segmentation');expect(f.context.attemptAssistantUpgrade).not.toHaveBeenCalled();
});
test('background ownership guards retain the same decision after reload and do not suppress another session',()=>{
    const f=fixture(),guard=f.context.shouldDropForeignAssistantUpdate;
    expect(guard('ses_parent',JSON.parse(JSON.stringify(f.session)),{assistantMsgId:'msg_replyA'})).toBe(true);
    expect(guard('ses_other',{currentTurnAssistantKey:'msg_other'},{assistantMsgId:'msg_replyA'})).toBe(false);
});

test('the production chatDone dispatcher rejects a foreign final before clearing the current composer',()=>{
    const f=fixture();let clause:ts.CaseClause|undefined;
    const visit=(n:ts.Node)=>{if(ts.isCaseClause(n)&&n.expression.getText(source)==="'chatDone'")clause=n;else ts.forEachChild(n,visit);};visit(source);
    expect(clause).toBeDefined();
    f.context.message={type:'chatDone',sessionId:'ses_parent',assistantMsgId:'msg_replyA'};
    f.context.resolveContentEventRoute=()=>({sessionId:'ses_parent'});
    f.context.clearBusyForSession=jest.fn();f.context.handleChatDone=jest.fn();
    vm.runInContext('switch(message.type){'+clause!.getText(source)+'}',f.context);
    expect(f.context.handleChatDone).not.toHaveBeenCalled();expect(f.context.clearBusyForSession).not.toHaveBeenCalled();
});


test('a local tool status patch follows reading intent instead of forcing bottom navigation',()=>{
    const f=fixture(), status={textContent:'old',remove:jest.fn()};
    f.context.document={querySelector:()=>status};
    f.context.scrollToBottom=jest.fn();
    f.context.chatWindowState={adapter:{invalidateMeasurement:jest.fn()}};
    fn('handleAssistantMeta',f.context)('ses_parent',{assistantMsgId:'msg_B',messageId:'msg_B',isStatusUpdate:true,lastText:'Running tool'});
    expect(status.textContent).toBe('Running tool');
    expect(f.context.scrollToBottom).toHaveBeenCalledWith();
    expect(f.a.text).toBe('A original');
});
