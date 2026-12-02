import { BackgroundEventRouter } from '../background/BackgroundEventRouter';
import type { BackendEvent } from '../transport/protocol/V2EventAdapter';
import type { BackendMessage } from '../transport/protocol/BackendContract';
const event=(type:string,category:string,extra:Record<string,unknown>={}):BackendEvent=>({id:'evt_A',type,category,sessionId:'ses_parent',payload:{},...extra} as BackendEvent);
function fixture(){
    const message=jest.fn(async()=>({sessionId:'ses_parent',id:'msg_reportA',createdAt:100,tools:[],kind:'synthetic',native:{metadata:{source:'subagent',childID:'ses_childA'}}}) as BackendMessage);
    const router=new BackgroundEventRouter({message,reportRoot:()=> 'msg_A',messageRoot:()=>undefined,foregroundRoot:()=> 'msg_B'});
    return {router,message};
}
test('background notification text, tools and completion cannot enter the new foreground turn; new prompt delivery resets the lane',async()=>{
    const f=fixture();expect(await f.router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_reportA'}}))).toBe(false);
    expect(await f.router.accepts(event('session.step.started','step',{assistantMessageId:'msg_replyA'}))).toBe(false);
    expect(await f.router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyA'}))).toBe(false);
    expect(await f.router.accepts(event('session.execution.succeeded','execution'))).toBe(false);
    f.message.mockResolvedValue({sessionId:'ses_parent',id:'msg_B',createdAt:200,tools:[],kind:'user',native:{}} as BackendMessage);
    expect(await f.router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_B'}}))).toBe(true);
    expect(await f.router.accepts(event('session.step.started','step',{assistantMessageId:'msg_replyB'}))).toBe(true);
    expect(await f.router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyA'}))).toBe(false);
    expect(await f.router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyB'}))).toBe(true);
});
test('service replacement during native identity lookup cannot repopulate routing facts',async()=>{
    const f=fixture();let resolve!:(r:BackendMessage)=>void;f.message.mockImplementation(()=>new Promise(r=>resolve=r));
    const pending=f.router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_reportA'}}));
    f.router.clear();resolve({sessionId:'ses_parent',id:'msg_reportA',createdAt:100,tools:[],kind:'synthetic',native:{metadata:{source:'subagent',childID:'ses_childA'}}} as BackendMessage);
    expect(await pending).toBe(false);expect(await f.router.accepts(event('session.step.started','step',{assistantMessageId:'msg_new'}))).toBe(true);
});
