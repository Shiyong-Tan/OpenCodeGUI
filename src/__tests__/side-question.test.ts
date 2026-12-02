import { SideQuestionService } from '../side-question/SideQuestionService';
import { sidePrompt,restoreSideThreads,type SideThread } from '../side-question/SideQuestionProtocol';
import type { ChatEvent } from '../OpenCodeClient';
const source={sessionId:'ses_main',messageId:'msg_original',quote:'Important paragraph',context:'Original answer\nImportant paragraph\nMore explanation'};
function fixture(stored:unknown=[]){
    let number=0;const updates:Record<string,any>[]=[],callbacks=new Map<string,(event:ChatEvent)=>void>(),completions=new Map<string,()=>void>();
    const client={createSession:jest.fn(async()=>({id:`ses_side${++number}`})),startTurnWithOp:jest.fn(),finishTurn:jest.fn(),abortSession:jest.fn(async()=>undefined),deleteSession:jest.fn(async()=>true),
        chat:jest.fn(async(_prompt:string,options:{sessionId:string},callback:(e:ChatEvent)=>void)=>{callbacks.set(options.sessionId,callback);await new Promise<void>(r=>completions.set(options.sessionId,r));}),
        getTurnAssistantMsgId:jest.fn(()=> 'msg_final'),readFinalAssistantText:jest.fn(async(id:string)=>'Final answer for '+id)};
    const host={client,load:()=>stored,save:jest.fn(async(_v:SideThread[])=>undefined),sessions:{track:jest.fn(async()=>undefined),release:jest.fn(async()=>undefined)},selection:()=>({model:'openai/test-model',variant:'medium'}),publish:(v:unknown)=>updates.push(v as Record<string,any>),log:jest.fn()};
    const service=new SideQuestionService(host),reply=(v:unknown)=>updates.push(v as Record<string,any>);
    const create=async(id='side_A')=>service.handle({type:'sideQuestionCreate',id,source},reply);
    const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
    const send=(id='side_A',requestId='side_requestA',text='Explain this')=>service.handle({type:'sideQuestionSend',id,requestId,text},reply);
    const state=(id='side_A')=>[...updates].reverse().find(v=>v.type==='sideQuestionUpdate'&&v.thread.id===id)?.thread;
    return {host,client,updates,callbacks,completions,service,reply,create,send,flush,state};
}
test('side questions reuse chat in independent registered sessions, with authoritative final text and no main mutation',async()=>{
    const f=fixture();await f.create();const pending=f.send();await f.flush();
    expect(f.client.chat).toHaveBeenCalledWith(expect.stringContaining(source.quote),expect.objectContaining({sessionId:'ses_side1',model:'openai/test-model',mode:'plan'}),expect.any(Function));
    expect(f.host.sessions.track).toHaveBeenCalledWith('ses_side1');
    f.callbacks.get('ses_side1')!({type:'text',sessionId:'ses_main',text:'Wrong session'});
    f.callbacks.get('ses_side1')!({type:'text',sessionId:'ses_side1',assistantMsgId:'msg_partial',text:'Temporary'});
    f.completions.get('ses_side1')!();await pending;
    expect(f.state().messages.at(-1).text).toBe('Final answer for ses_side1');expect(f.state().running).toBe(false);
    expect(f.client.finishTurn).toHaveBeenCalledWith('ses_side1');expect(f.client.abortSession).not.toHaveBeenCalled();expect(f.client.deleteSession).toHaveBeenCalledWith('ses_side1');
    expect(f.host.save.mock.calls.at(-1)![0][0].source).toEqual(source);expect(f.service.owns('ses_side1')).toBe(true);expect(f.service.owns('ses_main')).toBe(false);await f.service.dispose();
});
test('concurrent discussions and duplicate request delivery remain isolated; follow-ups include their own history',async()=>{
    const f=fixture();await f.create();await f.create('side_B');const a=f.send(),b=f.send('side_B','side_requestB','Different question');await f.flush();
    await f.send();expect(f.client.chat).toHaveBeenCalledTimes(2);
    f.completions.get('ses_side2')!();await b;expect(f.state('side_B').messages.at(-1).text).toBe('Final answer for ses_side2');expect(f.state().running).toBe(true);
    f.completions.get('ses_side1')!();await a;
    const next=f.send('side_A','side_followup','Follow up');await f.flush();expect(f.client.chat.mock.calls.at(-1)![0]).toContain('Final answer for ses_side1');expect(f.client.chat.mock.calls.at(-1)![0]).not.toContain('Different question');
    f.completions.get('ses_side3')!();await next;await f.service.dispose();
});
test('stop and delete target only the side execution and delayed text cannot revive a removed discussion',async()=>{
    const f=fixture();await f.create();const pending=f.send();await f.flush();
    await f.service.handle({type:'sideQuestionStop',id:'side_A'},f.reply);await pending;
    expect(f.client.abortSession).toHaveBeenCalledWith('ses_side1');expect(f.state().messages.at(-1).error).toBe('Answer stopped.');
    await f.service.handle({type:'sideQuestionDelete',id:'side_A'},f.reply);
    const count=f.updates.length;f.callbacks.get('ses_side1')!({type:'text',sessionId:'ses_side1',text:'Late text'});expect(f.updates).toHaveLength(count);
    await f.service.handle({type:'sideQuestionRead'},f.reply);expect(f.updates.at(-1)).toEqual({type:'sideQuestionsState',threads:[]});await f.service.dispose();
});
test('interactive tools are not silently approved or forwarded to the main chat',async()=>{
    const f=fixture();await f.create();const pending=f.send();await f.flush();
    f.callbacks.get('ses_side1')!({type:'permissionRequest',sessionId:'ses_side1'});await pending;
    expect(f.state().messages.at(-1).error).toContain('interactive tool');expect(f.client.abortSession).toHaveBeenCalledWith('ses_side1');await f.service.dispose();
});
test('reload retains completed discussions and marks interrupted replies without replaying model calls',async()=>{
    const f=fixture();await f.create();const pending=f.send();await f.flush();f.completions.get('ses_side1')!();await pending;
    const stored=f.host.save.mock.calls.at(-1)![0],restored=fixture(stored);await restored.service.handle({type:'sideQuestionRead'},restored.reply);
    expect(restored.updates.at(-1)!.threads[0].messages).toEqual(f.state().messages);expect(restored.client.chat).not.toHaveBeenCalled();
    expect(restoreSideThreads([{...stored[0],running:true}])[0].messages.at(-1)!.error).toContain('reload');await f.service.dispose();await restored.service.dispose();
});
test('failed local save never starts a model request and leaves a visible recoverable error',async()=>{
    const f=fixture();await f.create();f.host.save.mockRejectedValue(new Error('disk unavailable'));await f.send();
    expect(f.client.chat).not.toHaveBeenCalled();expect(f.state().messages.at(-1).error).toContain('disk unavailable');expect(f.state().running).toBe(false);await f.service.dispose();
});
test('prompt context retains the selected excerpt and treats side history as quoted data',()=>{
    const thread:SideThread={id:'side_A',title:'Question',source:{...source,context:'x'.repeat(80000)+source.quote},messages:[],running:false,revision:1};
    const prompt=sidePrompt(thread,'Why?');expect(prompt).toContain(source.quote);expect(prompt).toContain('reference data');expect(prompt.length).toBeLessThan(100000);
});

test('side answers can inspect existing files and figures while retaining read-only boundaries',async()=>{
    const f=fixture();await f.create();const pending=f.send('side_A','side_read','Read figures/result.png and explain it');await f.flush();
    const prompt=f.client.chat.mock.calls[0][0];
    expect(prompt).toContain('You may use available read-only tools');
    expect(prompt).toContain('including images and figures');
    expect(prompt).toContain('Resolve relative paths against the current workspace');
    expect(prompt).toContain('inspect the actual file before claiming');
    expect(prompt).toContain('Do not modify or generate files, execute project commands, delegate');
    expect(prompt).not.toContain('do not perform project work, run tools');
    f.callbacks.get('ses_side1')!({type:'tool',sessionId:'ses_side1',text:'Reading figures/result.png'});
    expect(f.state().running).toBe(true);expect(f.client.abortSession).not.toHaveBeenCalled();
    f.completions.get('ses_side1')!();await pending;
    expect(f.state().messages.at(-1)).toMatchObject({text:'Final answer for ses_side1'});
    expect(f.state().messages.at(-1).error).toBeUndefined();await f.service.dispose();
});

test('a side model and variant override do not change the main selection',async()=>{
    const f=fixture(),main={model:'openai/main',variant:'medium'};f.host.selection=()=>main;await f.create();
    const pending=f.service.handle({type:'sideQuestionSend',id:'side_A',requestId:'side_override',text:'Explain',model:'openai/side',variant:'high'},f.reply);await f.flush();
    expect(f.client.chat.mock.calls[0][1]).toMatchObject({model:'openai/side',variant:'high',sessionId:'ses_side1'});expect(main).toEqual({model:'openai/main',variant:'medium'});
    f.completions.get('ses_side1')!();await pending;expect(f.state()).toMatchObject({model:'openai/side',variant:'high'});await f.service.dispose();
});

test('failed discussion deletion retains the canonical discussion for a subsequent read',async()=>{
    const f=fixture();await f.create();f.host.save.mockRejectedValueOnce(new Error('save failed'));
    await f.service.handle({type:'sideQuestionDelete',id:'side_A'},f.reply);
    expect(f.updates.at(-1)).toMatchObject({type:'sideQuestionError',id:'side_A'});
    await f.service.handle({type:'sideQuestionRead'},f.reply);expect(f.updates.at(-1)!.threads[0].id).toBe('side_A');await f.service.dispose();
});
