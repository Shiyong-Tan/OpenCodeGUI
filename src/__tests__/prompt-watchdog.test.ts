import {PromptWatchdog} from '../background/PromptWatchdog';
const a={sessionId:'ses_A',rootId:'msg_A'},b={sessionId:'ses_A',rootId:'msg_B'};
function fixture(){let now=100;const host={review:jest.fn(async(_scope:typeof a):Promise<'sent'|'unknown'|'wait'|'terminal'>=>'sent'),log:jest.fn(),now:()=>now};return {host,watch:new PromptWatchdog(host),advance:(ms:number)=>now+=ms};}
test('local observations cost no model calls; only five minutes without progress triggers at most two checks per root',async()=>{
 const f=fixture();f.watch.watch(a);f.watch.watch(b);f.advance(299999);await f.watch.tick();expect(f.host.review).not.toHaveBeenCalled();
 f.watch.progress(b,'new evidence');f.advance(1);await f.watch.tick();expect(f.host.review).toHaveBeenCalledTimes(1);expect(f.host.review).toHaveBeenCalledWith(expect.objectContaining(a));
 f.advance(300000);await f.watch.tick();expect(f.host.review.mock.calls.filter(([s])=>s.rootId==='msg_A')).toHaveLength(2);
 f.advance(3000000);await f.watch.tick();expect(f.host.review.mock.calls.filter(([s])=>s.rootId==='msg_A')).toHaveLength(2);f.watch.dispose();
});
test('repeated poll versions do not reset liveness, real progress does, and stopped scopes never trigger checks',async()=>{
 const f=fixture();f.watch.watch(a);f.watch.progress(a,'v1');f.advance(290000);f.watch.progress(a,'v1');f.advance(10000);await f.watch.tick();expect(f.host.review).toHaveBeenCalledTimes(1);
 f.watch.stop(a);f.advance(300000);await f.watch.tick();expect(f.host.review).toHaveBeenCalledTimes(1);f.watch.dispose();
});
test('concurrent ticks deduplicate a pending review and a stale completion cannot mutate a replacement scope',async()=>{
 const f=fixture();let release!:(v:'sent')=>void;f.host.review.mockImplementation(()=>new Promise(r=>release=r));f.watch.watch(a);f.advance(300000);
 const first=f.watch.tick();await f.watch.tick();expect(f.host.review).toHaveBeenCalledTimes(1);f.watch.clear();f.watch.watch(a);release('sent');await first;
 await f.watch.tick();expect(f.host.review).toHaveBeenCalledTimes(1);f.watch.dispose();
});
