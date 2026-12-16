import { BackgroundProjectionDelivery } from '../background/BackgroundProjectionDelivery';
import type { BackgroundRound } from '../background/BackgroundProtocol';
const round:BackgroundRound={sessionId:'ses_A',rootId:'msg_A',anchorId:'msg_anchor',replyId:'msg_final',parentId:'msg_A',phase:'complete',
 text:'Ready',version:'a'.repeat(64),createdAt:100,observedAt:200,completedAt:190,orderedIds:['msg_A','msg_anchor','msg_final'],childIds:[],children:[]};
beforeEach(()=>jest.useFakeTimers());afterEach(()=>{jest.clearAllTimers();jest.useRealTimers();});
function fixture(){const host={send:jest.fn(),failed:jest.fn(),log:jest.fn()};return {host,delivery:new BackgroundProjectionDelivery(host)};}
test('a rejected or lost live projection retries three times without another native read',()=>{
 const f=fixture();f.delivery.publish(round);f.delivery.acknowledge({...round,accepted:false,reason:'local-scope-missing'});
 jest.advanceTimersByTime(4500);expect(f.host.send).toHaveBeenCalledTimes(3);expect(f.host.failed).toHaveBeenCalledWith(round);
 expect(f.host.log).toHaveBeenCalledWith(expect.stringContaining('reason=local-scope-missing'));jest.advanceTimersByTime(9000);expect(f.host.send).toHaveBeenCalledTimes(3);
});
test('only an acknowledgment for the exact root, anchor, reply and version retires a delivery',()=>{
 const f=fixture();f.delivery.publish(round);
 for(const wrong of [{rootId:'msg_B'},{sessionId:'ses_B'},{replyId:'msg_other'},{version:'b'.repeat(64)},{anchorId:'msg_other'}])f.delivery.acknowledge({...round,...wrong,accepted:true});
 jest.advanceTimersByTime(1500);expect(f.host.send).toHaveBeenCalledTimes(2);
 f.delivery.acknowledge({...round,accepted:true});jest.advanceTimersByTime(9000);expect(f.host.send).toHaveBeenCalledTimes(2);expect(f.host.failed).not.toHaveBeenCalled();
});
test('newer receipts replace pending retries while another session remains independent',()=>{
 const f=fixture(),newer={...round,replyId:'msg_new',version:'b'.repeat(64),orderedIds:[...round.orderedIds,'msg_new']},other={...round,sessionId:'ses_B'};
 f.delivery.publish(round);f.delivery.publish(other);f.delivery.publish(newer);
 f.delivery.acknowledge({...round,accepted:true});f.delivery.acknowledge({...other,accepted:true});
 jest.advanceTimersByTime(1500);expect(f.host.send).toHaveBeenLastCalledWith(newer);expect(f.host.send).toHaveBeenCalledTimes(4);
 f.delivery.dispose();jest.advanceTimersByTime(9000);expect(f.host.send).toHaveBeenCalledTimes(4);
});
test('an older discovery cannot replace retries for a newer persisted result',()=>{
 const f=fixture(),newer={...round,replyId:'msg_new',version:'b'.repeat(64),orderedIds:[...round.orderedIds,'msg_new']};
 f.delivery.publish(newer);f.delivery.publish(round);jest.advanceTimersByTime(1500);
 expect(f.host.send).toHaveBeenCalledTimes(2);expect(f.host.send).toHaveBeenLastCalledWith(newer);f.delivery.dispose();
});
test('an immediate acknowledgment clears the retry timer and pending progress does not allocate retries',()=>{
 const f=fixture();f.host.send.mockImplementation(value=>f.delivery.acknowledge({...value,accepted:true}));
 f.delivery.publish(round);f.delivery.publish({...round,phase:'working',completedAt:undefined});jest.advanceTimersByTime(9000);
 expect(f.host.send).toHaveBeenCalledTimes(2);expect(f.host.failed).not.toHaveBeenCalled();
});

test('all terminal receipts are sent even when more than 32 await acknowledgement',()=>{
 const f=fixture();
 for(let i=0;i<70;i++)f.delivery.publish({...round,anchorId:'msg_anchor'+i,rootId:'msg_root'+i});
 expect(f.host.send).toHaveBeenCalledTimes(70);
 expect(f.host.failed).not.toHaveBeenCalled();
 f.delivery.dispose();
});
