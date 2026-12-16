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

test.each([false,true])('the actual send button submits background A append while foreground busy=%s',busy=>{
 const root={id:'msg_A',role:'user',meta:{appendedPrompts:[]}},round={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_answerA',phase:'working'};
 const session:any={messagesById:new Map([['msg_A',root]]),timeline:['msg_A','msg_answerA','msg_B'],backgroundRounds:[round],backendTurnInFlight:busy,turnFullyFinalized:!busy,finalAssistantLock:{assistantMsgId:'msg_answerB'},appendRootUserKey:'msg_B',appendComposerDrafts:new Map()};
 const post=jest.fn(),exit=jest.fn(),controller=createAppendSnapshotController({getSession:()=>session,resolveMessageKey:(_s,id)=>String(id),postMessage:post});
 const button={disabled:true,title:'',dataset:{},innerHTML:'',classList:{toggle:jest.fn(),remove:jest.fn()},setAttribute:jest.fn(),removeAttribute:jest.fn(),click:jest.fn()};
 const context=vm.createContext({appendInputMode:{sessionId:'ses_A',rootUserKey:'msg_A'},activeSessionId:'ses_A',getSessionState:()=>session,appendSnapshotController:controller,
 sendBtn:button,sendButtonSendIconHtml:'SEND',sendButtonStopIconHtml:'STOP',isActiveSessionBusy:()=>busy,getGoalSendBlock:()=>'',window:{__oc:{renderFromState:jest.fn()}},
 input:{value:'Additional A requirement'},exitAppendInputMode:exit,setSendBlockedNotice:jest.fn(),SEND_BLOCK_NOTICE:'pending',vscode:{postMessage:post},messageCounter:0,
 upsertAppendItem:(r:any,item:any)=>controller.upsertItem(r,item),syncAppendSnapshotMetadata:jest.fn(),scrollToBottom:jest.fn()});
 // Preserve production lexical scopes: the send gate is global; composer helpers are inside DOMContentLoaded.
 for(const marker of ['function canSendAppendFromInput(','function canEndActiveGoal(','function syncSendButtonBusyVisual(','function updateSendGate('])vm.runInContext(extractCurrentMainFunction(marker),context);
 const inner=['function canAppendToMessage(','function hasBlockingAppendSubmission(','function submitAppendMessage(','    function handlePrimarySendClick('].map(marker=>extractCurrentMainFunction(marker)).join('\n');
 vm.runInContext(`(function(){${inner};this.handlePrimarySendClick=handlePrimarySendClick;})();`,context);
 expect(context.canAppendToMessage).toBeUndefined();expect(context.hasBlockingAppendSubmission).toBeUndefined();
 context.updateSendGate();expect(button.disabled).toBe(false);expect(button.innerHTML).toBe('SEND');
 button.click.mockImplementation(()=>context.handlePrimarySendClick());
 vm.runInContext('this.keyboardSend = '+extractCurrentMainFunction('        onSend: () => {').replace('onSend:',''),context);
 context.keyboardSend();expect(post).toHaveBeenCalledWith(expect.objectContaining({type:'appendMessage',sessionId:'ses_A',rootUserKey:'msg_A',value:'Additional A requirement'}));expect(exit).toHaveBeenCalledTimes(1);
 context.updateSendGate();expect(button.disabled).toBe(true);context.handlePrimarySendClick();expect(post).toHaveBeenCalledTimes(1);
 (root.meta.appendedPrompts as any[]).length=0;round.phase='complete';context.updateSendGate();expect(button.disabled).toBe(true);context.handlePrimarySendClick();expect(post).toHaveBeenCalledTimes(1);
});

test('a child report final acknowledges only the ordered append on the original bubble',()=>{
 const root={id:'msg_A',role:'user',meta:{appendedPrompts:['msg_other','msg_append','msg_future'].map(id=>({clientMessageId:id,appendUserMsgId:id,status:'queued'}))}};
 const session={messagesById:new Map<string,unknown>([['msg_A',root],['msg_anchor',{meta:{parentID:'msg_append'}}]])};
 const controller=createAppendSnapshotController({getSession:()=>session,resolveMessageKey:(_s,id)=>String(id),postMessage:()=>{}});
 const context=vm.createContext({getAppendItems:controller.getItems,upsertAppendItem:controller.upsertItem});
 vm.runInContext(extractCurrentMainFunction('function reconcileBackgroundAppend('),context);
 const round={rootId:'msg_A',anchorId:'msg_anchor',replyId:'msg_final',parentId:'msg_report',orderedIds:['msg_A','msg_other','msg_append','msg_anchor','msg_report','msg_final']};
 expect(context.reconcileBackgroundAppend(session,{...round,orderedIds:['msg_A','msg_anchor','msg_append','msg_final']})).toBe(false);
 expect(context.reconcileBackgroundAppend(session,round)).toBe(true);
 expect(root.meta.appendedPrompts.map(x=>x.status)).toEqual(['queued','seen','queued']);
 expect(context.reconcileBackgroundAppend(session,round)).toBe(false);
 const later={...round,orderedIds:['msg_A','msg_anchor','msg_other','msg_report','msg_final'],deliveredAppendIds:['msg_other','msg_future']};
 expect(context.reconcileBackgroundAppend(session,later)).toBe(true);
 expect(root.meta.appendedPrompts.map(x=>x.status)).toEqual(['seen','seen','queued']);
});
