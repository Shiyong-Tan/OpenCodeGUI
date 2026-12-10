import vm from 'vm';
const {extractCurrentMainFunction}=require('../../scripts/chat-window-adaptive-range-harness.js');
import {createAppendSnapshotController} from '../continuation/append-snapshot-controller';
test('the production append composer stays open through parent final and exits only when the owning round completes',()=>{
 const root={id:'msg_A',role:'user'},round={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_answerA',phase:'working'};
 const session:any={messagesById:new Map([['msg_A',root]]),timeline:['msg_A','msg_answerA'],backgroundRounds:[round],backendTurnInFlight:false,turnFullyFinalized:true,finalAssistantLock:{assistantMsgId:'msg_answerA'}};
 const controller=createAppendSnapshotController({getSession:()=>session,resolveMessageKey:(_s,id)=>String(id),postMessage:()=>{}}),exit=jest.fn();
 const context=vm.createContext({appendInputMode:{sessionId:'ses_A',rootUserKey:'msg_A'},activeSessionId:'ses_A',getSessionState:()=>session,
 canAppendToMessage:(s:any,m:any)=>controller.canAppend(s,m,'ses_A'),exitAppendInputMode:exit,vscode:{postMessage:jest.fn()}});
 vm.runInContext(extractCurrentMainFunction('    function maybeExitAppendInputModeAfterTurnEnd('),context);
 context.maybeExitAppendInputModeAfterTurnEnd('ses_A','chatDone');expect(exit).not.toHaveBeenCalled();
 round.phase='complete';context.maybeExitAppendInputModeAfterTurnEnd('ses_A','background-round');expect(exit).toHaveBeenCalledWith({restoreDraft:false,discardAppendDraft:false,keepCurrentInput:true});
});
