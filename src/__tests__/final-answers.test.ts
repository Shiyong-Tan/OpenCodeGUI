import { finalAnswer, finalAnswerDisplay } from '../background/FinalAnswers';
import { message } from '../transport/protocol/V2Codec';
const record=(phase:string,completed:unknown=120)=>message({id:'msg_answer',type:'assistant',time:{created:100,completed},content:[
    {type:'text',text:'temporary',native:{phase:'commentary'}},
    {type:'text',text:'formal',native:{phase}},
]},'ses_A');
test('only explicit completed final_answer parts qualify, regardless of stop finish or detail',()=>{
    expect(finalAnswer(record('final_answer'))).toEqual({messageId:'msg_answer',text:'formal'});
    expect(finalAnswer(record('commentary'))).toBeUndefined();
    expect(finalAnswer(record('final_answer',null))).toBeUndefined();
});
test('same latest message is displayed once; different IDs preserve equal text',()=>{
    const finalAnswers=[{messageId:'msg_A',text:'formal'},{messageId:'msg_B',text:'formal'}];
    expect(finalAnswerDisplay({finalAnswers,replyId:'msg_B',text:'formal',phase:'complete'})).toBe('formal\n\nformal');
    expect(finalAnswerDisplay({finalAnswers,replyId:'msg_C',text:'progress',phase:'working'})).toBe('formal\n\nformal\n\nprogress');
    expect(finalAnswerDisplay({finalAnswers,replyId:'msg_C',replyPhase:'commentary',text:'progress',phase:'complete'})).toBe('formal\n\nformal');
});

test('missing phase keeps a later legacy reply conservatively instead of discarding it',()=>{
 expect(finalAnswerDisplay({finalAnswers:[{messageId:'msg_A',text:'Formal'}],replyId:'msg_B',text:'Legacy final',phase:'complete'})).toBe('Formal\n\nLegacy final');
});
