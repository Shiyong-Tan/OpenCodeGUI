import { BackgroundRoundMonitor } from '../background/BackgroundRoundMonitor';
import type { BackgroundRound } from '../background/BackgroundProtocol';
const scope={sessionId:'ses_A',rootId:'msg_root',anchorId:'msg_anchor'};
const round=(phase:BackgroundRound['phase']='working'):BackgroundRound=>({...scope,phase,replyId:phase==='working'?'msg_anchor':'msg_result',parentId:'msg_root',
    text:phase==='working'?'Working':'Ready',createdAt:100,observedAt:200,version:(phase==='working'?'a':'b').repeat(64),orderedIds:['msg_root','msg_anchor','msg_result'],childIds:['ses_child'],children:[],...(phase==='working'?{}:{completedAt:180})});
beforeEach(()=>jest.useFakeTimers());afterEach(()=>{jest.clearAllTimers();jest.useRealTimers();});
function fixture(stored:unknown=[]){
    const host={load:()=>stored,save:jest.fn(async(_v:unknown)=>{}),read:jest.fn(async()=>[round()]),publish:jest.fn(async(_round:BackgroundRound):Promise<boolean|'unread'|'retry'>=>true),notify:jest.fn(),log:jest.fn()};
    return {host,monitor:new BackgroundRoundMonitor(host)};
}
test('tracking survives an early final and sends one completion notification after the final result is published',async()=>{
    const f=fixture();await f.monitor.track(scope);await f.monitor.tick();expect(f.host.notify).not.toHaveBeenCalled();
    f.host.read.mockResolvedValue([round('complete')]);await f.monitor.tick();expect(f.host.notify).toHaveBeenCalledTimes(1);
    expect(f.host.publish).toHaveBeenLastCalledWith(round('complete'));expect(f.host.save.mock.calls.at(-1)![0]).toEqual([]);
    await f.monitor.tick();expect(f.host.notify).toHaveBeenCalledTimes(1);f.monitor.dispose();
});

test('a result completed before the first poll still alerts; migration alerts only for newly recovered results',async()=>{
    for(const [pending,published,expected] of [[true,true,1],[false,true,0],[false,'unread',1]] as const){
        const f=fixture();await f.monitor.track(scope,pending);f.host.read.mockResolvedValue([round('complete')]);f.host.publish.mockResolvedValue(published);
        await f.monitor.tick();expect(f.host.notify).toHaveBeenCalledTimes(expected);f.monitor.dispose();
    }
});

test('only a sealed waiting reply is checkpointed while descendants remain active',async()=>{
    const f=fixture();await f.monitor.track(scope);
    const child={sessionId:'ses_child',title:'Nested task',tools:[]};
    f.host.read.mockResolvedValue([{...round(),replyId:'msg_stream',replySealed:false,children:[child]}]);await f.monitor.tick();
    expect(f.host.save.mock.calls.at(-1)![0]).toMatchObject([{scope}]);
    f.host.read.mockResolvedValue([{...round(),replyId:'msg_waiting',replySealed:true,version:'c'.repeat(64),children:[child]}]);await f.monitor.tick();
    expect(f.host.save.mock.calls.at(-1)![0]).toMatchObject([{scope:{...scope,waitingReplyId:'msg_waiting'}}]);f.monitor.dispose();
});
test('reload restores only routing hints; native ownership is re-read and notified versions do not repeat',async()=>{
    const f=fixture([{scope,pending:true,notified:'b'.repeat(64)}]);f.host.read.mockResolvedValue([round('complete')]);
    await f.monitor.tick();expect(f.host.publish).toHaveBeenCalled();expect(f.host.notify).not.toHaveBeenCalled();f.monitor.dispose();
});
test('observation failure is unknown rather than completion, and failure logging is coalesced',async()=>{
    const f=fixture();await f.monitor.track(scope);f.host.read.mockRejectedValue(new Error('offline'));
    await f.monitor.tick();await f.monitor.tick();expect(f.host.log).toHaveBeenCalledTimes(1);expect(f.host.notify).not.toHaveBeenCalled();
    f.host.read.mockResolvedValue([round()]);await f.monitor.tick();expect(f.host.publish).toHaveBeenCalled();f.monitor.dispose();
});
test('hidden or removed snapshot ownership prevents publication and notifications',async()=>{
    const f=fixture([{scope,pending:true}]);f.host.read.mockResolvedValue([round('complete')]);f.host.publish.mockResolvedValue(false);
    await f.monitor.tick();expect(f.host.notify).not.toHaveBeenCalled();expect(f.host.save.mock.calls.at(-1)![0]).toEqual([]);f.monitor.dispose();
});

test('a transient final publication rejection retains monitoring across reload and retries delivery once',async()=>{
    const f=fixture();await f.monitor.track(scope);f.host.read.mockResolvedValue([round('complete')]);f.host.publish.mockResolvedValue('retry');
    await f.monitor.tick();await f.monitor.tick();expect(f.host.notify).not.toHaveBeenCalled();expect(f.host.log).toHaveBeenCalledTimes(1);
    const saved=f.host.save.mock.calls.at(-1)![0];expect(saved).toMatchObject([{observed:true}]);f.monitor.dispose();
    const g=fixture(saved);g.host.read.mockResolvedValue([]);await g.monitor.tick();expect(g.monitor.hasSession(scope.sessionId)).toBe(true);
    g.host.read.mockResolvedValue([round('complete')]);await g.monitor.tick();expect(g.host.notify).toHaveBeenCalledTimes(1);
    expect(g.host.save.mock.calls.at(-1)![0]).toEqual([]);g.monitor.dispose();
});

test('an observed working task disappearing from one read is not silently forgotten',async()=>{
    const f=fixture();await f.monitor.track(scope);await f.monitor.tick();f.host.read.mockResolvedValue([]);await f.monitor.tick();
    expect(f.monitor.hasSession(scope.sessionId)).toBe(true);f.host.read.mockResolvedValue([round('complete')]);await f.monitor.tick();
    expect(f.host.notify).toHaveBeenCalledTimes(1);f.monitor.dispose();
});

test('foreground anchor hints survive reload, while unproven history discoveries do not supply them',async()=>{
    const f=fixture();await f.monitor.track(scope);await f.monitor.tick();
    expect(f.host.read).toHaveBeenCalledWith([scope],new Map([[scope.anchorId,scope.rootId]]));
    const saved=f.host.save.mock.calls.at(-1)![0];f.monitor.dispose();
    const restored=fixture(saved);await restored.monitor.tick();
    expect(restored.host.read).toHaveBeenCalledWith([scope],new Map([[scope.anchorId,scope.rootId]]));restored.monitor.dispose();
    const history=fixture();await history.monitor.track(scope,false);history.host.read.mockResolvedValue([]);await history.monitor.tick();
    expect(history.host.read).toHaveBeenCalledWith([scope],new Map());history.monitor.dispose();
});

test('an old file-settlement HTTP 400 cannot block newer finals, and failures are coalesced per task',async()=>{
    const f=fixture(),other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    const a=round('complete'),b={...a,...other,replyId:'msg_resultB'};
    const order:string[]=[];
    f.host.publish.mockImplementation(async r=>{order.push('publish:'+r.rootId);return true;});
    const settle=jest.fn(async(r:BackgroundRound)=>{order.push('settle:'+r.rootId);if(r.rootId===scope.rootId)throw Error('HTTP 400: to is not a user message');return true;});
    Object.assign(f.host,{settle});await f.monitor.track(scope);await f.monitor.track(other);f.host.read.mockResolvedValue([a,b]);
    await f.monitor.tick();expect(order.slice(0,2)).toEqual(['publish:msg_root','publish:msg_B']);
    expect(f.host.notify).toHaveBeenCalledTimes(2);expect(f.host.save.mock.calls.at(-1)![0]).toEqual([]);
    f.host.read.mockResolvedValue([a]);await f.monitor.tick();expect(f.host.notify).toHaveBeenCalledTimes(2);
    expect(f.host.log.mock.calls.filter(([s])=>s.includes('stage=settlement'))).toHaveLength(1);f.monitor.dispose();
});

test('a transient publication exception for one task does not suppress the other task result',async()=>{
    const f=fixture(),other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'},b={...round('complete'),...other,replyId:'msg_resultB'};
    f.host.publish.mockImplementation(async r=>{if(r.rootId===scope.rootId)throw Error('Snapshot write failed');return true;});
    await f.monitor.track(scope);await f.monitor.track(other);f.host.read.mockResolvedValue([round('complete'),b]);await f.monitor.tick();
    expect(f.host.notify).toHaveBeenCalledTimes(1);expect(f.host.notify).toHaveBeenCalledWith(b);expect(f.host.save.mock.calls.at(-1)![0]).toMatchObject([{scope}]);f.monitor.dispose();
});

test('a follow-up-only bubble stops waiting without duplicating the original task completion notification',async()=>{
    const f=fixture();await f.monitor.track(scope);
    const followup={...round('complete'),replyId:scope.anchorId,text:'Progress requested'};
    f.host.read.mockResolvedValue([followup]);await f.monitor.tick();
    expect(f.host.publish).toHaveBeenCalledWith(followup);expect(f.host.notify).not.toHaveBeenCalled();
    expect(f.host.save.mock.calls.at(-1)![0]).toEqual([]);f.monitor.dispose();
});

test('completed text publishes immediately and a pending Git result does not schedule another file scan',async()=>{
    const f=fixture();const settle=jest.fn(async()=>false);Object.assign(f.host,{settle});
    await f.monitor.track(scope);f.host.read.mockResolvedValue([round('complete')]);await f.monitor.tick();
    expect(f.host.publish).toHaveBeenCalledTimes(1);expect(f.host.notify).toHaveBeenCalledTimes(1);
    const stored=f.host.save.mock.calls.at(-1)![0];f.monitor.dispose();
    const g=fixture(stored);Object.assign(g.host,{settle:jest.fn(async()=>true)});g.host.read.mockResolvedValue([round('complete')]);
    await g.monitor.tick();expect(g.host.notify).not.toHaveBeenCalled();expect(g.host.save).not.toHaveBeenCalled();g.monitor.dispose();
});

test('a foreground-only prompt collects once without becoming a background bubble',async()=>{
    const f=fixture();const settleScope=jest.fn(async()=>false);Object.assign(f.host,{settleScope});
    await f.monitor.track(scope,false);f.host.read.mockResolvedValue([]);await f.monitor.tick();
    expect(f.host.publish).not.toHaveBeenCalled();expect(f.monitor.hasSession(scope.sessionId)).toBe(false);
    settleScope.mockResolvedValue(true);await f.monitor.tick();expect(f.monitor.hasSession(scope.sessionId)).toBe(false);f.monitor.dispose();
});

test('an unproven pending round is retained across empty observations instead of being settled as complete',async()=>{
 const f=fixture(),settleScope=jest.fn(async()=>true);Object.assign(f.host,{settleScope});
 await f.monitor.track(scope);f.host.read.mockResolvedValue([]);await f.monitor.tick();
 expect(settleScope).not.toHaveBeenCalled();expect(f.host.save.mock.calls.at(-1)![0]).toMatchObject([{scope,pending:true}]);
 f.host.read.mockResolvedValue([round()]);await f.monitor.tick();expect(f.host.publish).toHaveBeenCalled();f.monitor.dispose();
});

test('completed collection is retired even when Git is unavailable and later native reads are missing',async()=>{
 const f=fixture(),settle=jest.fn(async()=>false);Object.assign(f.host,{settle});
 await f.monitor.track(scope);f.host.read.mockResolvedValue([round('complete')]);await f.monitor.tick();
 const saved=f.host.save.mock.calls.at(-1)![0];f.monitor.dispose();
 const g=fixture(saved),settleAfterReload=jest.fn(async()=>true);Object.assign(g.host,{settle:settleAfterReload});
 g.host.read.mockResolvedValue([]);await g.monitor.tick();
 expect(settleAfterReload).not.toHaveBeenCalled();
 expect(g.host.notify).not.toHaveBeenCalled();expect(g.monitor.hasSession(scope.sessionId)).toBe(false);g.monitor.dispose();
});

test('a reader returning a different root for a tracked anchor cannot publish or settle it',async()=>{
 const f=fixture();await f.monitor.track(scope);f.host.read.mockResolvedValue([{...round('complete'),rootId:'msg_other'}]);await f.monitor.tick();
 expect(f.host.publish).not.toHaveBeenCalled();expect(f.host.notify).not.toHaveBeenCalled();expect(f.monitor.hasSession(scope.sessionId)).toBe(true);f.monitor.dispose();
});

test('slow file settlement cannot prevent a newer prompt in the same session from publishing its final',async()=>{
 const f=fixture(),other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
 let release:()=>void=()=>{},entered:()=>void=()=>{};
 const gate=new Promise<void>(resolve=>release=resolve),ready=new Promise<void>(resolve=>entered=resolve);
 const settle=jest.fn(async(r:{rootId:string})=>{if(r.rootId===scope.rootId){entered();await gate;}return true;});Object.assign(f.host,{settle});
 await f.monitor.track(scope);f.host.read.mockResolvedValue([round('complete')]);const first=f.monitor.tick();
 await ready;
 try{
  await f.monitor.track(other);f.host.read.mockResolvedValue([{...round('complete'),...other,replyId:'msg_resultB'}]);
  const second=f.monitor.tick();await Promise.resolve();await Promise.resolve();
  release();await second;
  expect(f.host.publish).toHaveBeenCalledWith(expect.objectContaining({rootId:'msg_B',phase:'complete'}));
 }finally{release();await first;f.monitor.dispose();}
});

test('a slow observation in session A does not block publication in independent session B',async()=>{
 const f=fixture(),other={sessionId:'ses_B',rootId:'msg_B',anchorId:'msg_anchorB'};
 let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>release=resolve);
 (f.host.read as jest.Mock).mockImplementation(async(scopes:typeof scope[])=>{if(scopes[0].sessionId===scope.sessionId){await gate;return [round()];}return [{...round('complete'),...other,replyId:'msg_resultB'}];});
 await f.monitor.track(scope);await f.monitor.track(other);const work=f.monitor.tick();
 try{
  for(let i=0;i<30&&!f.host.publish.mock.calls.some(([r])=>r.sessionId==='ses_B');i++)await Promise.resolve();
  expect(f.host.publish).toHaveBeenCalledWith(expect.objectContaining({sessionId:'ses_B',phase:'complete'}));
 }finally{release();await work;f.monitor.dispose();}
});

test('report-only completion is published once and its file settlement does not keep the bubble pending',async()=>{
 const f=fixture();await f.monitor.track(scope);
 const missing={...round('complete'),replyId:scope.anchorId,parentId:scope.rootId,completionNotice:'missing_summary' as const,reports:[{messageId:'msg_result',sessionId:'ses_child',title:'Report',text:'Actual report',outcome:'completed'}]};
 f.host.read.mockResolvedValue([missing]);await f.monitor.tick();
 expect(f.host.publish).toHaveBeenCalledWith(missing);expect(f.monitor.hasSession(scope.sessionId)).toBe(false);expect(f.host.save.mock.calls.at(-1)![0]).toEqual([]);f.monitor.dispose();
});

test('a later verified summary reopens delivery after an older missing-summary settlement checkpoint on reload',async()=>{
 const f=fixture([{scope,pending:true,observed:true,settlement:{replyId:scope.anchorId}}]);
 const final=round('complete');f.host.read.mockResolvedValue([final]);
 await f.monitor.track(scope,false,final);await f.monitor.tick();
 expect(f.host.publish).toHaveBeenCalledWith(final);expect(f.host.save.mock.calls.at(-1)![0]).toEqual([]);
 f.monitor.dispose();
});

test('a backwards or foreign observation cannot replace an outstanding settlement checkpoint',async()=>{
 const f=fixture([{scope,pending:true,observed:true,settlement:{replyId:'msg_result'}}]);
 await f.monitor.track(scope,false,{...round('complete'),replyId:scope.anchorId});await f.monitor.tick();
 expect(f.host.publish).not.toHaveBeenCalled();f.monitor.dispose();
});

test('a stalled and then unavailable checkpoint does not block newer cards in the same session',async()=>{
 const old={...scope,rootId:'msg_old',anchorId:'msg_oldAnchor'};
 const f=fixture([{scope:old,pending:true,observed:true}]);
 let release!:()=>void,oldReads=0;
 const blocked=new Promise<void>(resolve=>release=resolve);
 (f.host.read as jest.Mock).mockImplementation(async([task]:typeof scope[])=>{
  if(task.rootId===old.rootId){oldReads++;await blocked;throw Error('Background temporarily unavailable');}
  return [round()];
 });
 await f.monitor.track(scope);
 const first=f.monitor.tick();
 try{
  for(let i=0;i<30&&!f.host.publish.mock.calls.length;i++)await Promise.resolve();
  expect(f.host.publish).toHaveBeenCalledWith(round());
 }finally{release();await first;}
 await f.monitor.tick();
 expect(oldReads).toBe(2);
 expect(f.host.save.mock.calls.at(-1)![0]).toEqual(expect.arrayContaining([expect.objectContaining({scope:old,pending:true})]));
 expect(f.host.notify).not.toHaveBeenCalled();
 f.monitor.dispose();
});

test('reloaded settled evidence retires only its own checkpoint and respects a later waiting message',async()=>{
 const old={...scope,rootId:'msg_old',anchorId:'msg_old_anchor'};
 const f=fixture([{scope:old,pending:true},{scope:{...scope,waitingReplyId:'msg_anchor'},pending:true}]);
 await f.monitor.retireSettled({...round('complete'),replyId:'msg_anchor'});
 expect(f.host.save).not.toHaveBeenCalled();
 await f.monitor.retireSettled(round('complete'));
 expect(f.host.save.mock.calls.at(-1)![0]).toMatchObject([{scope:old}]);
 expect(f.host.publish).not.toHaveBeenCalled();
 expect(f.host.notify).not.toHaveBeenCalled();
 f.monitor.dispose();
});

test('32 restored checkpoints cannot reject a new handoff or lose it across reload',async()=>{
 const stored=Array.from({length:32},(_,i)=>({scope:{sessionId:'ses_'+(i%12),rootId:'msg_old_'+i,anchorId:'msg_anchor_'+i},pending:true}));
 const f=fixture(stored);
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>release=resolve);
 (f.host.read as jest.Mock).mockImplementation(async([task]:typeof scope[])=>{
  if(task.rootId===scope.rootId)return [round()];
  await gate;return [];
 });
 const old=f.monitor.tick();
 try{
  expect(f.host.read).toHaveBeenCalledTimes(28);
  await f.monitor.track(scope);
  await f.monitor.tick();
  expect(f.host.publish).toHaveBeenCalledWith(round());
  const saved=f.host.save.mock.calls.at(-1)![0];
  expect(saved).toHaveLength(33);
  const restored=fixture(saved);
  await restored.monitor.tick();await restored.monitor.tick();
  const roots=(restored.host.read.mock.calls as unknown as [typeof scope[]][]).map(([tasks])=>tasks[0].rootId);
  expect(new Set(roots).size).toBe(33);
  expect(restored.host.publish).toHaveBeenCalledWith(round());
  restored.monitor.dispose();
 }finally{release();await old;f.monitor.dispose();}
});
