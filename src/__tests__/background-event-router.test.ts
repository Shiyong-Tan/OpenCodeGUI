import { BackgroundEventRouter } from '../background/BackgroundEventRouter';
import type { BackendEvent } from '../transport/protocol/V2EventAdapter';
import type { BackendMessage } from '../transport/protocol/BackendContract';
const event=(type:string,category:string,extra:Record<string,unknown>={}):BackendEvent=>({id:'evt_A',type,category,sessionId:'ses_parent',payload:{},...extra} as BackendEvent);
function fixture(){
    const message=jest.fn(async()=>({sessionId:'ses_parent',id:'msg_reportA',createdAt:100,tools:[],kind:'synthetic',native:{metadata:{source:'subagent',childID:'ses_childA'}}}) as BackendMessage);
    const router=new BackgroundEventRouter({message,reportRoot:()=> 'msg_A',messageRoot:()=>undefined,foregroundRoot:()=> 'msg_B'});
    return {router,message};
}

test('fresh transcript proof admits a waited child result, but a later prompt stays isolated', async () => {
    const { message } = fixture();
    let foreground = 'msg_A';
    const router = new BackgroundEventRouter({message,reportRoot:()=>undefined,messageRoot:()=>undefined,
        inputRoot:async()=> 'msg_A',foregroundRoot:()=>foreground});
    expect(await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_reportA'}}))).toBe(true);
    expect(await router.accepts(event('session.execution.succeeded','execution'))).toBe(true);
    foreground = 'msg_B';
    expect(await router.accepts(event('session.execution.succeeded','execution'))).toBe(false);
});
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

test('a cached foreground message becomes background after another prompt starts without requiring a replay',async()=>{
    let foreground='msg_A';
    const router=new BackgroundEventRouter({message:async()=>({id:'msg_A',kind:'user',native:{}} as BackendMessage),
        reportRoot:()=>undefined,messageRoot:()=>undefined,foregroundRoot:()=>foreground});
    expect(await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_A'}}))).toBe(true);
    expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyA'}))).toBe(true);
    foreground='msg_B';
    expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyA'}))).toBe(false);
    expect(await router.accepts(event('session.tool.started','tool',{assistantMessageId:'msg_replyA'}))).toBe(false);
    expect(await router.accepts(event('session.execution.succeeded','execution'))).toBe(false);
    expect(await router.accepts(event('form.asked','interaction'))).toBe(true);
});

test('an unproven native child notification cannot borrow the current foreground root',async()=>{
    const router=new BackgroundEventRouter({message:async()=>({id:'msg_report',sessionId:'ses_parent',createdAt:1,tools:[],kind:'synthetic',native:{metadata:{source:'subagent',childID:'ses_unknown'}}} as BackendMessage),
        reportRoot:()=>undefined,messageRoot:()=>undefined,foregroundRoot:()=> 'msg_B'});
    expect(await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_report'}}))).toBe(false);
    expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_unproven'}))).toBe(false);
});

test('later canonical proof can recover a cached unknown owner without borrowing a new input',async()=>{
    let proven:string|undefined;
    const router=new BackgroundEventRouter({message:async()=>({id:'msg_report',sessionId:'ses_parent',createdAt:1,tools:[],kind:'synthetic',native:{metadata:{source:'subagent',childID:'ses_unknown'}}} as BackendMessage),
        reportRoot:()=>undefined,messageRoot:()=>proven,foregroundRoot:()=> 'msg_B'});
    await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_report'}}));
    expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyB'}))).toBe(false);
    proven='msg_B';expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_replyB'}))).toBe(true);
});

test('an old tool progress event without its original step cannot adopt a newly delivered prompt',async()=>{
    const router=new BackgroundEventRouter({message:async()=>({id:'msg_B',kind:'user',sessionId:'ses_parent',tools:[],createdAt:1,native:{}}),
        reportRoot:()=>undefined,messageRoot:()=>undefined,foregroundRoot:()=> 'msg_B'});
    await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_B'}}));
    expect(await router.accepts(event('session.tool.progress','tool',{assistantMessageId:'msg_oldA'}))).toBe(false);
    expect(router.messageRoot('ses_parent','msg_oldA')).toBeUndefined();
});

test('authenticated Supervisor alert for A cannot attach its reply/tools to B or C',async()=>{
    const message=jest.fn(async()=>({sessionId:'ses_parent',id:'msg_alertA',createdAt:1,tools:[],kind:'synthetic',native:{metadata:{source:'supervisor'}}}) as BackendMessage);
    const alertRoot=jest.fn(async()=> 'msg_A');let foreground='msg_B';
    const router=new BackgroundEventRouter({message,alertRoot,reportRoot:()=>undefined,messageRoot:()=>undefined,foregroundRoot:()=>foreground});
    expect(await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_alertA'}}))).toBe(false);
    expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_A_check'}))).toBe(false);
    foreground='msg_C';
    expect(await router.accepts(event('session.tool.started','tool',{assistantMessageId:'msg_A_check'}))).toBe(false);
    expect(alertRoot).toHaveBeenCalledWith('ses_parent','msg_alertA');
});

test('Supervisor metadata without a signed receipt never borrows the foreground owner',async()=>{
    const router=new BackgroundEventRouter({message:async()=>({sessionId:'ses_parent',id:'msg_fake',createdAt:1,tools:[],kind:'synthetic',native:{metadata:{source:'supervisor',rootId:'msg_B'}}}) as BackendMessage,
        alertRoot:async()=>undefined,reportRoot:()=>undefined,messageRoot:()=>undefined,foregroundRoot:()=> 'msg_B'});
    expect(await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_fake'}}))).toBe(false);
    expect(await router.accepts(event('session.execution.succeeded','execution'))).toBe(false);
});

test('a delivered background append uses its explicit original root without stealing another foreground prompt',async()=>{
 const router=new BackgroundEventRouter({message:async()=>({id:'msg_append',sessionId:'ses_parent',kind:'user',native:{},tools:[],createdAt:100}) as BackendMessage,
 reportRoot:()=>undefined,messageRoot:(_s,id)=>id==='msg_append'?'msg_A':undefined,foregroundRoot:()=> 'msg_B'});
 expect(await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_append'}}))).toBe(false);
 expect(await router.accepts(event('session.step.started','step',{assistantMessageId:'msg_appendedAnswer'}))).toBe(false);
 expect(await router.accepts(event('session.execution.succeeded','execution'))).toBe(false);
});

test('a notification reply waits for its own association instead of adopting the input root',async()=>{
 const assistantRoot=jest.fn(async()=>undefined as string|undefined);let observed:string|undefined;
 const router=new BackgroundEventRouter({message:async()=>({id:'msg_notice',sessionId:'ses_parent',kind:'synthetic',native:{metadata:{source:'subagent',childID:'ses_childA'}},tools:[],createdAt:1}),
 reportRoot:()=> 'msg_A',messageRoot:(_s,id)=>id==='msg_reply'?observed:undefined,foregroundRoot:()=> 'msg_A',assistantRoot});
 await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_notice'}}));
 expect(await router.accepts(event('session.step.started','step',{assistantMessageId:'msg_reply'}))).toBe(false);
 observed='msg_A';
 expect(await router.accepts(event('session.text.delta','text',{assistantMessageId:'msg_reply'}))).toBe(true);
 expect(assistantRoot).toHaveBeenCalledTimes(1);
});
test('ordinary user streaming does not invoke semantic resolution',async()=>{
 const assistantRoot=jest.fn(async()=>undefined);
 const router=new BackgroundEventRouter({message:async()=>({id:'msg_A',sessionId:'ses_parent',kind:'user',native:{},tools:[],createdAt:1}),
 reportRoot:()=>undefined,messageRoot:()=>undefined,foregroundRoot:()=> 'msg_A',assistantRoot});
 await router.accepts(event('session.inbox.delivered','inbox',{payload:{inboxID:'msg_A'}}));
 expect(await router.accepts(event('session.step.started','step',{assistantMessageId:'msg_reply'}))).toBe(true);
 expect(assistantRoot).not.toHaveBeenCalled();
});
