import { SideQuestionState } from '../side-question/state';
import type { SideView } from '../../src/side-question/SideQuestionProtocol';
const view=(id='side_A',revision=1):SideView=>({id,title:id,source:{sessionId:'ses_main',messageId:'msg_original',quote:'Selected'},messages:[],running:false,revision});
test('updates belong to a discussion, preserve the selected tab and reject stale revisions',()=>{
    const s=new SideQuestionState();s.receive(view());s.receive(view('side_B'),true);expect(s.activeId).toBe('side_B');
    s.receive({...view('side_A',3),running:true});expect(s.activeId).toBe('side_B');expect(s.receive(view('side_A',2))).toBe(false);expect(s.threads.get('side_A')!.running).toBe(true);
});
test('deleted discussion IDs cannot return through a late stream or hydration',()=>{
    const s=new SideQuestionState();s.receive(view());s.receive(view('side_B'),true);s.remove('side_B');expect(s.activeId).toBe('side_A');expect(s.receive(view('side_B',100),true)).toBe(false);
});
test('foreign or malformed messages never reach the Markdown renderer',()=>{
    const s=new SideQuestionState();expect(s.receive({...view(),messages:[{id:'m',role:'system',text:'bad'}]})).toBe(false);expect(s.threads.size).toBe(0);
});

test('tabs project newest creation first without moving older discussions on streamed updates',()=>{
    const s=new SideQuestionState();s.receive(view('side_A'));s.receive(view('side_B'),true);s.receive(view('side_C'));
    expect(s.newestFirst.map(t=>t.id)).toEqual(['side_C','side_B','side_A']);
    s.receive({...view('side_A',4),title:'Updated answer',running:true});
    expect(s.newestFirst.map(t=>t.id)).toEqual(['side_C','side_B','side_A']);expect(s.activeId).toBe('side_B');
    const restored=new SideQuestionState();for(const t of s.threads.values())restored.receive(t);
    expect(restored.newestFirst.map(t=>t.id)).toEqual(['side_C','side_B','side_A']);
    s.remove('side_A');expect(s.activeId).toBe('side_B');s.remove('side_B');expect(s.activeId).toBe('side_C');
});
