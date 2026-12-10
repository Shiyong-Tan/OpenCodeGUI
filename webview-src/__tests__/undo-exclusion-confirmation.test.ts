import {undoExclusions} from '../rendering/undo-exclusion-confirmation';
function fixture(){
 const timeline=['msg_userA','msg_A','list_A','msg_userB','msg_B','list_B'];
 const messagesById=new Map<string,{meta?:Record<string,unknown>}>([
  ['list_A',{meta:{kind:'changeList',anchorMessageId:'msg_A',files:['a.ts'],sharedFiles:['a.ts']}}],
  ['list_B',{meta:{kind:'changeList',rootUserMessageId:'msg_userB',anchorMessageId:'msg_B',files:['b.ts','related.ts'],sharedFiles:['b.ts','not-listed.ts'],unverifiedFiles:['related.ts']}}]
 ]);
 return {timeline,messagesById,hiddenSet:new Set<string>()};
}
test('warning covers only listed excluded files in the selected canonical Undo range',()=>{
 const s=fixture();expect(undoExclusions(s,'msg_userB')).toEqual({files:['b.ts','related.ts'],unverified:true});
 expect(undoExclusions(s,'msg_userA')).toEqual({files:['a.ts','b.ts','related.ts'],unverified:true});
 expect(undoExclusions(s,'msg_missing')).toEqual({files:[],unverified:false});
});
test('hidden and reverted file cards do not create a warning',()=>{
 const s=fixture();s.hiddenSet.add('list_B');s.messagesById.get('list_A')!.meta!.reverted=true;
 expect(undoExclusions(s,'msg_userA')).toEqual({files:[],unverified:false});
});
