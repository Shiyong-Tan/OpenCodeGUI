import { receiveGoalRoot, preserveVisibleGoalRoots, type GoalRootHost } from '../goal/root';
import { goalRootMessage, type GoalRootRecovery } from '../../src/goal/GoalRootProtocol';
const root:GoalRootRecovery={sessionId:'ses_A',goalId:'goal_A',id:'msg_root',text:'Goal objective',createdAt:100,
    orderedIds:['msg_old','msg_root','msg_reply','msg_append'],genesis:false};
function fixture(){
    let messages:any[]=[{id:'msg_old',role:'user',text:'Old final'},{id:'msg_reply',role:'assistant',text:'Progress'},
        {id:'msg_append',role:'user',text:'Append',meta:{appendedPrompts:[{text:'Append'}]}}];
    const hidden=jest.fn(()=>false),hasMessage=jest.fn((_s:string,id:string)=>messages.some(m=>m.id===id)),refresh=jest.fn();
    const writeGoalRoot=jest.fn((_s:string,message:any,after?:string)=>{messages.splice(after?messages.findIndex(m=>m.id===after):messages.length,0,message);return true;});
    const host:GoalRootHost={sessionId:()=> 'ses_A',busy:()=>false,messages:()=>messages,hidden,hasMessage,refresh,writeGoalRoot};
    return {host,hidden,hasMessage,writeGoalRoot,refresh};
}
test('native root is imported once through the canonical owner, retaining Append; refresh waits for the card anchor',()=>{
    const f=fixture();expect(receiveGoalRoot(f.host,root,'goal_A')).toEqual({id:'msg_root',restored:true});
    expect(f.host.messages().map(m=>m.id)).toEqual(['msg_old','msg_root','msg_reply','msg_append']);
    expect(f.writeGoalRoot).toHaveBeenCalledWith('ses_A',goalRootMessage(root),'msg_reply');
    expect(f.refresh).not.toHaveBeenCalled();
    expect(receiveGoalRoot(f.host,root,'goal_A')).toEqual({id:'msg_root',restored:false});expect(f.writeGoalRoot).toHaveBeenCalledTimes(1);
});
test('hidden or backing roots and foreign identities cannot become visible',()=>{
    const f=fixture();f.hidden.mockReturnValue(true);expect(receiveGoalRoot(f.host,root,'goal_A')).toBeUndefined();
    f.hidden.mockReturnValue(false);f.hasMessage.mockReturnValue(true);expect(receiveGoalRoot(f.host,root,'goal_A')).toBeUndefined();
    expect(()=>receiveGoalRoot(f.host,root,'goal_B')).toThrow();expect(f.writeGoalRoot).not.toHaveBeenCalled();
});
test('late stale hydration preserves the recovered root, once, without changing existing messages or undo',()=>{
    const f=fixture(),messages=f.host.messages().slice(),segments=[{stableId:'old-undo'}];
    receiveGoalRoot(f.host,root,'goal_A');
    const payload={type:'sessionData',sessionId:'ses_A',messages,segments,meta:{timelineMessageIds:messages.map(m=>m.id)}};
    const fixed=preserveVisibleGoalRoots(f.host,payload) as any;
    expect(fixed.messages.map((m:any)=>m.id)).toEqual(['msg_old','msg_root','msg_reply','msg_append']);
    expect(fixed.messages.filter((m:any)=>m.id!==root.id)).toEqual(messages);expect(fixed.segments).toBe(segments);
    expect(preserveVisibleGoalRoots(f.host,fixed)).toBe(fixed);
    const foreign={...payload,sessionId:'ses_B'};expect(preserveVisibleGoalRoots(f.host,foreign)).toBe(foreign);
    const undo={...payload,segments:[{messageIds:['msg_root']}]};expect(preserveVisibleGoalRoots(f.host,undo)).toBe(undo);
    f.hidden.mockReturnValue(true);expect(preserveVisibleGoalRoots(f.host,payload)).toBe(payload);
});
