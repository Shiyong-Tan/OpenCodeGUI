import { backgroundProgressKey } from '../background/BackgroundProgress';
import type { BackgroundRound } from '../background/BackgroundProtocol';

test('CPU display samples do not reset agent liveness; real messages and tool transitions do',()=>{
    const round={replyId:'msg_A',text:'Working',phase:'working',children:[{sessionId:'ses_child',text:'Computing',lastActivityAt:100,
        tools:[{sessionId:'ses_child',assistantMessageId:'msg_child',callId:'call_wait',name:'supervisor_process_wait',status:'running',progressText:'CPU 90%',progressObservedAt:100}]}]} as BackgroundRound;
    const before=backgroundProgressKey(round),sample=structuredClone(round);
    sample.version='changed';sample.observedAt=200;sample.children[0].lastActivityAt=200;
    sample.children[0].tools[0].progressText='CPU 95%';sample.children[0].tools[0].progressObservedAt=200;
    expect(backgroundProgressKey(sample)).toBe(before);
    sample.children[0].tools[0].status='completed';expect(backgroundProgressKey(sample)).not.toBe(before);
    sample.children[0].tools[0].status='running';sample.children[0].text='Results saved';expect(backgroundProgressKey(sample)).not.toBe(before);
});
