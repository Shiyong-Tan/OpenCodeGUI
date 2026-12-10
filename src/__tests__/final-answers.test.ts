import { finalAnswer, finalAnswerDisplay, finalAnswerPresentation } from '../background/FinalAnswers';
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
    expect(finalAnswerDisplay({finalAnswers,replyId:'msg_B',text:'formal',phase:'complete'})).toBe('formal');
    expect(finalAnswerDisplay({finalAnswers,replyId:'msg_C',text:'progress',phase:'working'})).toBe('progress');
    expect(finalAnswerDisplay({finalAnswers,replyId:'msg_C',replyPhase:'commentary',text:'progress',phase:'complete'})).toBe('formal');
});

test('missing phase keeps a later legacy reply conservatively instead of discarding it',()=>{
 expect(finalAnswerDisplay({finalAnswers:[{messageId:'msg_A',text:'Formal'}],replyId:'msg_B',text:'Legacy final',phase:'complete'})).toBe('Legacy final');
});

test('fold keeps canonical earlier IDs and order, never classifies wording or rewrites receipts',()=>{
 const finalAnswers=[{messageId:'msg_A',text:'Important formulas'},{messageId:'msg_B',text:'Work is underway'}];
 const round={finalAnswers,replyId:'msg_B',text:'Work is underway',phase:'complete'};
 const before=JSON.stringify(round);
 expect(finalAnswerPresentation(round)).toEqual({text:'Work is underway',previousAnswers:[finalAnswers[0]]});
 expect(finalAnswerPresentation({...round,replyId:'msg_C',text:'New temporary text',phase:'working',replyPhase:'commentary'}))
  .toEqual({text:'New temporary text',previousAnswers:finalAnswers});
 expect(finalAnswerPresentation({...round,replyId:'msg_C',text:'Late commentary',replyPhase:'commentary'}))
  .toEqual({text:'Work is underway',previousAnswers:[finalAnswers[0]]});
 expect(JSON.stringify(round)).toBe(before);
});
