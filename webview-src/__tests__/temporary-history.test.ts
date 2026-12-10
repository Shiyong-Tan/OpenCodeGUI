import { TemporaryHistory } from '../preferences/temporary-history';
const message=(id='msg_A')=>({id,role:'assistant',text:'Latest',meta:{isThinking:true}});
test('each generation replaces its streaming text; history mode preserves prior generations only',()=>{
    const h=new TemporaryHistory(),m=message();h.record('ses_A',m.id,'native_1','First');h.record('ses_A',m.id,'native_1','First complete');h.record('ses_A',m.id,'native_2','Second');
    expect(h.project('ses_A',m,false).text).toBe('Second');expect(h.project('ses_A',m,true).text).toBe('First complete\n\nSecond');expect(m.text).toBe('Latest');expect(m.meta).toEqual({isThinking:true});
});
test('tool-only states preserve text; duplicate status snapshots do not duplicate prior paragraphs',()=>{
    const h=new TemporaryHistory(),m=message();h.record('ses_A',m.id,'one','Planning');h.status('ses_A',m.id);h.record('ses_A',m.id,'one','Planning');h.record('ses_A',m.id,'one','Testing');
    expect(h.project('ses_A',m,true).text).toBe('Planning\n\nTesting');h.status('ses_A',m.id);h.record('ses_A',m.id,'one','Testing details');expect(h.project('ses_A',m,true).text).toBe('Planning\n\nTesting details');
});
test('session interleaving and accepted alias migration never borrow another conversation',()=>{
    const h=new TemporaryHistory();h.record('ses_A','tmp:A','native_1','A');h.record('ses_B','tmp:A','native_2','B');h.rekey('ses_A','tmp:A','msg_A');
    expect(h.project('ses_A',message(),true).text).toBe('A');expect(h.project('ses_B',message('tmp:A'),true).text).toBe('B');expect(h.project('ses_C',message(),true).text).toBe('Latest');
});
test.each([true,false])('finalization clears temporary history permanently (history enabled=%s)',keep=>{
    const h=new TemporaryHistory(),m=message();h.record('ses_A',m.id,'one','Old');h.finish('ses_A',m.id);h.record('ses_A',m.id,'two','Late');
    const final={...m,text:'Authoritative final',meta:{isThinking:false}};expect(h.project('ses_A',final,keep)).toBe(final);expect(h.project('ses_A',m,keep)).toBe(m);
});
test('background display uses its independent generation and clears when its result arrives',()=>{
    const h=new TemporaryHistory(),m={...message(),meta:{isThinking:true,backgroundDisplay:{phase:'working'}}};h.finish('ses_A',m.id);h.record('ses_A','background:'+m.id,'late_reply','Background result');
    expect(h.project('ses_A',m,true).text).toBe('Background result');h.finish('ses_A','background:'+m.id);expect(h.project('ses_A',m,true)).toBe(m);
});

test.each([true,false])('temporary history preferences cannot overwrite phase-proven formal answers (keep=%s)',keep=>{
 const h=new TemporaryHistory(),m={...message(),text:'Main explanation\n\nSupplement',meta:{isThinking:true,formalAnswerDisplay:true,backgroundDisplay:{phase:'working'}}};
 h.record('ses_A','background:'+m.id,'native_last','Supplement');
 expect(h.project('ses_A',m,keep)).toBe(m);
});
