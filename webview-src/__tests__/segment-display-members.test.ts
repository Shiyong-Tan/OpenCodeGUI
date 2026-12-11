import { segmentDisplayMembers } from '../undo/segment-display-members';
import * as vm from 'vm';
const {extractCurrentMainFunction}=require('../../scripts/chat-window-adaptive-range-harness');
function fixture(){
 const messages=[{id:'msg_userA',role:'user'},{id:'msg_anchorA',role:'assistant'},
 {id:'msg_userB',role:'user'},{id:'msg_answerB',role:'assistant'},
 {id:'msg_priorA',role:'assistant'},{id:'msg_finalA',role:'assistant'},
 {id:'card_A',role:'system',meta:{kind:'changeList',anchorMessageId:'msg_anchorA'}},
 {id:'card_B',role:'system',meta:{kind:'changeList',rootUserMessageId:'msg_userB'}}];
 return {timeline:messages.map(m=>m.id),messagesById:new Map(messages.map(m=>[m.id,m])),
 backgroundRounds:[{rootId:'msg_userA',anchorId:'msg_anchorA',replyId:'msg_finalA',finalAnswers:[{messageId:'msg_priorA'},{messageId:'msg_finalA'}]}],
 segmentsByNoticeKey:new Map([['undo:A',{memberMsgIds:['msg_userA','msg_finalA']}]]),hiddenSet:new Set<string>()};
}
test('explicit reply identity closes only the owning presentation in canonical order',()=>{
 const s=fixture(),members=['msg_userA','msg_finalA'];
 expect(segmentDisplayMembers(s,members)).toEqual(['msg_userA','msg_anchorA','msg_priorA','msg_finalA','card_A']);
 expect(members).toEqual(['msg_userA','msg_finalA']);
 expect(segmentDisplayMembers(s,['msg_finalA'])).not.toContain('msg_userA');
});
test('late file cards and reload derive the same closure without changing persisted members',()=>{
 const s=fixture();s.messagesById.delete('card_A');
 expect(segmentDisplayMembers(s,['msg_userA'])).not.toContain('card_A');
 s.messagesById.set('card_A',{id:'card_A',role:'system',meta:{kind:'changeList',anchorMessageId:'msg_anchorA'}});
 const reload={...s,backgroundRounds:JSON.parse(JSON.stringify(s.backgroundRounds)),messagesById:new Map(s.messagesById)};
 expect(segmentDisplayMembers(reload,['msg_userA'])).toEqual(segmentDisplayMembers(s,['msg_userA']));
});
test('persisted background receipts and explicit user parents work without live rounds',()=>{
 const messages=[{id:'msg_user',role:'user'}, {id:'msg_anchor',role:'assistant',meta:{parentClientMessageId:'msg_user'}},
 {id:'msg_reply',role:'assistant',meta:{backgroundReply:{rootId:'msg_user',anchorId:'msg_anchor'}}}];
 const s={timeline:messages.map(m=>m.id),messagesById:new Map(messages.map(m=>[m.id,m]))};
 expect(segmentDisplayMembers(s,['msg_user','msg_missing'])).toEqual([...s.timeline,'msg_missing']);
});
test('canonical hidden owner contains artifacts while folded or expanded and releases them after restore',()=>{
 const s=fixture(),postMessage=jest.fn();
 const context=vm.createContext({window:{__ocUndo:{segmentDisplayMembers}},vscode:{postMessage},formatList:()=>'',isHiddenControlUserText:()=>false});
 vm.runInContext(extractCurrentMainFunction('function rebuildHiddenSetFromTimeline(')+';this.rebuild=rebuildHiddenSetFromTimeline;',context);
 context.rebuild(s,true);
 expect([...s.hiddenSet]).toEqual(expect.arrayContaining(['msg_userA','msg_finalA','msg_anchorA','msg_priorA','card_A']));
 expect(s.hiddenSet.has('msg_answerB')).toBe(false);expect(s.hiddenSet.has('card_B')).toBe(false);
 Object.assign(s.segmentsByNoticeKey.get('undo:A')!,{collapsed:false});context.rebuild(s,true);
 expect(s.hiddenSet.has('msg_anchorA')).toBe(true);
 expect(s.segmentsByNoticeKey.get('undo:A')!.memberMsgIds).toEqual(['msg_userA','msg_finalA']);
 s.segmentsByNoticeKey.clear();context.rebuild(s,true);expect(s.hiddenSet.size).toBe(0);
 expect(postMessage).not.toHaveBeenCalled();
});
