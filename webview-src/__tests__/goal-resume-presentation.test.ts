import { GoalResumePresentation, type GoalMessage, type GoalReplyView, type ResumeHost, type ResumeLink } from '../goal/resume-presentation';
const goal = (status: 'active' | 'paused' | 'complete' = 'active', updatedAt = 1000) => ({ id: 'goal_A', objective: 'Work', status, updatedAt, rounds: 1, maxRounds: 50 });
test('detached Goal timing is prepared without advancing clock, membership or persisted state', () => {
    const timer={className:'',textContent:'',title:''},row={classList:{toggle:jest.fn()},querySelector:jest.fn(()=>null as unknown),appendChild:jest.fn()};
    row.querySelector.mockImplementation(()=>row.appendChild.mock.calls.length?timer:null);
    const node={dataset:{messageId:'msg_reply'},classList:{toggle:jest.fn()},closest:()=>row,matches:()=>true};
    const save=jest.fn(),saveViews=jest.fn(),messages=[{id:'msg_goal',role:'user'},{id:'msg_reply',role:'assistant',meta:{parentID:'msg_goal'}}];
    const host:ResumeHost={sessionId:()=> 'ses_A',messages:()=>messages,setResumeHidden:()=>jest.fn()};
    const document={querySelectorAll:()=>[],createElement:()=>timer} as unknown as Document;
    const view=new GoalResumePresentation(document,host,[],save,[],saveViews);view.observe(goal(),'msg_goal',1000,1000);
    const saved=JSON.stringify([save.mock.calls,saveViews.mock.calls]);
    view.prepare(node as unknown as HTMLElement,'ses_B');expect(row.appendChild).not.toHaveBeenCalled();
    view.prepare(node as unknown as HTMLElement,'ses_A');view.prepare(node as unknown as HTMLElement,'ses_A');
    expect(row.classList.toggle).toHaveBeenCalledWith('oc-goal-view-row',true);expect(row.appendChild).toHaveBeenCalledTimes(1);
    expect(timer.className).toBe('oc-goal-time');expect(timer.textContent).not.toBe('');
    expect(JSON.stringify([save.mock.calls,saveViews.mock.calls])).toBe(saved);view.dispose();
});
function fixture(links: ResumeLink[] = [], views: GoalReplyView[] = []) {
    let session = 'ses_A', current = 'msg_old', control = 'msg_goal';
    let messages: GoalMessage[] = [{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant', meta: { parentID: 'msg_goal' } }];
    const aliases = new Map<string, string>(), appended = new Set<string>(), hiddenRecords = new Set<string>();
    const canonical = (id: string) => aliases.get(id) || id;
    let lookup!: (s: string, id: string, client?: string, role?: string) => boolean;
    const save = jest.fn(), saveViews = jest.fn(), refresh = jest.fn();
    const host: ResumeHost = { sessionId: () => session, messages: () => messages, canonicalId: (_s, id) => canonical(id),
        currentAssistantId: () => current, assistantForControl: (s, id) => s === session && canonical(id) === canonical(control) ? current : undefined,
        setResumeHidden: fn => { lookup = fn; return jest.fn(); }, refresh,
        hasMessage: (_s, id) => messages.some(m => canonical(m.id) === canonical(id)),
        hasControlAppend: (_s, id) => appended.has(canonical(id)) };
    const view = new GoalResumePresentation({ querySelectorAll: () => [] } as unknown as Document, host, links, save, views, saveViews);
    return { view, lookup: (s: string, id: string, role?: string) => lookup(s, id, undefined, role), save, saveViews, refresh, aliases, appended, hiddenRecords,
        messages(items: GoalMessage[]) { messages = items; }, current(id: string, root: string) { current = id; control = root; }, session(id: string) { session = id; } };
}
test('Continue replaces the previous progress with the current temporary reply without rewriting canonical records', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal', 1000, 1000);
    expect(f.view.target('msg_goal')).toBe('msg_old'); expect(f.view.target(undefined)).toBeUndefined();
    const old = Object.freeze({ id: 'msg_old', role: 'assistant', meta: Object.freeze({ parentID: 'msg_goal', isThinking: false }) });
    f.current('tmp:new', 'local-resume');
    f.messages([{ id: 'msg_goal', role: 'user' }, old, { id: 'local-resume', role: 'user' },
        { id: 'tmp:new', role: 'assistant', meta: { parentClientMessageId: 'local-resume', isThinking: true } }]);
    f.view.add('goal_A', 'local-resume', 'msg_old');
    expect(f.lookup('ses_A', 'msg_old')).toBe(true); expect(f.lookup('ses_A', 'local-resume')).toBe(true);
    expect(f.lookup('ses_A', 'tmp:new')).toBe(false); expect(f.view.display('goal_A')).toBe('tmp:new');
    expect(old.meta.isThinking).toBe(false); f.view.dispose();
});

test('resume control keeps its local identity through promotion and reload without an alias map', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal'); f.current('tmp:new', 'local-resume');
    f.view.add('goal_A', 'local-resume', 'msg_old');
    f.aliases.set('local-resume', 'msg_resume'); f.view.sync();
    const links = JSON.parse(JSON.stringify(f.save.mock.calls.at(-1)![0]));
    const views = JSON.parse(JSON.stringify(f.saveViews.mock.calls.at(-1)![0])); f.view.dispose();
    const restored = fixture(links, views);
    restored.messages([{ id: 'msg_goal', role: 'user' }, { id: 'local-resume', role: 'user', text: '/goal resume' },
        { id: 'msg_hydrated', role: 'user', text: '/goal resume', meta: { clientId: 'local-resume' } },
        { id: 'msg_manual', role: 'user', text: '/goal resume' }]); restored.view.sync();
    expect(restored.lookup('ses_A', 'local-resume', 'user')).toBe(true);
    expect(restored.lookup('ses_A', 'msg_hydrated', 'user')).toBe(true);
    expect(restored.lookup('ses_A', 'msg_manual', 'user')).toBe(false);
    expect(restored.lookup('ses_B', 'local-resume', 'user')).toBe(false);
    restored.appended.add('msg_hydrated'); expect(restored.lookup('ses_A', 'msg_hydrated', 'user')).toBe(false);
    expect(restored.lookup('ses_A', 'msg_goal', 'user')).toBe(false); restored.view.dispose();
});

test('resume control registration survives reload even before either assistant identity exists', () => {
    const f = fixture(); f.current('', 'local-resume'); f.view.add('goal_A', 'local-resume');
    expect(f.lookup('ses_A', 'local-resume', 'user')).toBe(true);
    const links = JSON.parse(JSON.stringify(f.save.mock.calls.at(-1)![0])); f.view.dispose();
    const restored = fixture(links); expect(restored.lookup('ses_A', 'local-resume', 'user')).toBe(true); restored.view.dispose();
});

test('snapshot-native proof hides a historic resume with completely empty Webview state and no current Goal', () => {
    const f = fixture(); f.messages([{ id:'msg_goal', role:'user' }, { id:'msg_resume', role:'user', text:'/goal resume' },
        { id:'msg_manual', role:'user', text:'/goal resume' }]);
    f.view.restoreHistory([{ sessionId:'ses_A', id:'msg_resume', goalId:'goal_A', kind:'resume' },
        { sessionId:'ses_A', id:'msg_goal', goalId:'goal_A', kind:'root' }], 'ses_A');
    expect(f.lookup('ses_A','msg_resume','user')).toBe(true); expect(f.lookup('ses_A','msg_goal','user')).toBe(false);
    expect(f.lookup('ses_A','msg_manual','user')).toBe(false);
    f.view.restoreHistory([{ sessionId:'ses_B', id:'msg_manual', goalId:'goal_A', kind:'resume' }], 'ses_B');
    expect(f.lookup('ses_A','msg_manual','user')).toBe(false); f.view.dispose();
});
test('native final replaces all Goal intermediates, survives reload, and unrelated prompts remain independent', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal', 1000, 1000);
    f.current('msg_final', 'msg_goal');
    const records: GoalMessage[] = [{ id: 'msg_goal', role: 'user' },
        { id: 'msg_old', role: 'assistant', meta: { parentID: 'msg_goal' } },
        { id: 'msg_final', role: 'assistant', meta: { parentID: 'msg_goal', isThinking: false } },
        { id: 'msg_other_user', role: 'user' }, { id: 'msg_other_reply', role: 'assistant', meta: { parentID: 'msg_other_user' } }];
    f.messages(records); f.view.observe(goal('complete', 9000), 'msg_goal', undefined, 9000);
    expect(f.view.display('goal_A')).toBe('msg_final'); expect(f.lookup('ses_A', 'msg_old')).toBe(true);
    expect(f.lookup('ses_A', 'msg_other_reply')).toBe(false);
    const saved = JSON.parse(JSON.stringify(f.saveViews.mock.calls.at(-1)![0])); f.view.dispose();
    const reload = fixture([], saved); reload.messages(records); reload.current('msg_other_reply', 'msg_other_user'); reload.view.sync();
    expect(reload.view.display('goal_A')).toBe('msg_final'); expect(reload.lookup('ses_A', 'msg_old')).toBe(true); reload.view.dispose();
});
test('alias handoff keeps one canonical visible reply and preserves actual appended requirements', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal', 1000, 1000);
    f.current('tmp:new', 'local-resume');
    f.messages([{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant', meta: { parentID: 'msg_goal' } },
        { id: 'local-resume', role: 'user' }, { id: 'tmp:new', role: 'assistant', meta: { parentClientMessageId: 'local-resume' } }]);
    f.view.add('goal_A', 'local-resume', 'msg_old');
    f.aliases.set('local-resume', 'msg_resume'); f.aliases.set('tmp:new', 'msg_final'); f.current('msg_final', 'msg_resume');
    f.messages([{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant' }, { id: 'msg_resume', role: 'user' },
        { id: 'msg_final', role: 'assistant', meta: { parentID: 'msg_resume' } }]); f.view.sync();
    expect(f.view.display('goal_A')).toBe('msg_final'); expect(f.lookup('ses_A', 'local-resume')).toBe(true);
    f.appended.add('msg_resume'); expect(f.lookup('ses_A', 'msg_resume')).toBe(false); f.view.dispose();
});
test('a missing successor cannot hide the existing reply and selected/reverted records are never resurrected', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal', 1000, 1000);
    f.current('tmp:absent', 'local-resume'); f.view.add('goal_A', 'local-resume', 'msg_old');
    expect(f.lookup('ses_A', 'msg_old')).toBe(false);
    f.current('msg_final', 'local-resume'); f.messages([{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant' },
        { id: 'msg_final', role: 'assistant', meta: { parentID: 'local-resume' } }]); f.view.sync();
    f.hiddenRecords.add('msg_final'); f.view.sync();
    expect(f.view.display('goal_A')).toBe('msg_final'); expect(f.lookup('ses_A', 'msg_old')).toBe(true);
    expect(f.hiddenRecords.has('msg_final')).toBe(true); f.view.dispose();
});
test('background identity promotion cannot render another selected session', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal', 1000, 1000); f.current('tmp:new', 'local-resume');
    f.view.add('goal_A', 'local-resume', 'msg_old'); const count = f.refresh.mock.calls.length;
    f.session('ses_B'); f.aliases.set('local-resume', 'msg_resume'); f.view.sync();
    expect(f.lookup('ses_B', 'msg_old')).toBe(false); expect(f.refresh).toHaveBeenCalledTimes(count); f.view.dispose();
});
test('all explicit Goal/Append descendants use one reply slot, without hiding ordinary user input', () => {
    const f = fixture(); f.view.observe(goal(), 'msg_goal', 1000, 1000); f.current('', 'msg_other');
    f.messages([{ id: 'msg_goal', role: 'user', meta: { appendedPrompts: [{ appendUserMsgId: 'msg_append' }] } },
        { id: 'msg_old', role: 'assistant', meta: { parentID: 'msg_goal' } }, { id: 'msg_append', role: 'user' },
        { id: 'msg_appended_reply', role: 'assistant', meta: { parentID: 'msg_append' } },
        { id: 'msg_manual_resume', role: 'user' }, { id: 'msg_manual_reply', role: 'assistant', meta: { parentID: 'msg_manual_resume' } }]);
    f.view.sync(); expect(f.lookup('ses_A', 'msg_old')).toBe(true); expect(f.lookup('ses_A', 'msg_append')).toBe(false);
    expect(f.view.display('goal_A')).toBe('msg_appended_reply'); expect(f.lookup('ses_A', 'msg_manual_reply')).toBe(false); f.view.dispose();
});

test('invalid persisted clock records cannot break mounting or conceal canonical messages', () => {
    const invalid = { sessionId: 'ses_A', goalId: 'goal_A', rootId: 'msg_goal', members: ['msg_old'], clock: null };
    const f = fixture([], [invalid as unknown as GoalReplyView]);
    expect(() => f.view.sync()).not.toThrow();
    expect(f.lookup('ses_A', 'msg_old')).toBe(false); f.view.dispose();
});

test('the original Goal user message stays visible during unpaused progress and completion, even with stale resume membership', () => {
    const f = fixture([{ sessionId: 'ses_A', goalId: 'goal_A', controlId: 'msg_goal', previousId: 'msg_goal', assistantId: 'msg_old' }]);
    f.view.observe(goal(), 'msg_goal', 1000, 1000);
    expect(f.lookup('ses_A', 'msg_goal', 'user')).toBe(false);
    f.current('msg_final', 'msg_goal');
    f.messages([{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant', meta: { parentID: 'msg_goal' } },
        { id: 'msg_final', role: 'assistant', meta: { parentID: 'msg_goal' } }]);
    f.view.observe(goal('complete', 5000), 'msg_goal', undefined, 5000);
    expect(f.lookup('ses_A', 'msg_goal', 'user')).toBe(false);
    expect(f.lookup('ses_A', 'msg_old', 'assistant')).toBe(true);
    f.view.dispose();
});

test('retired assistant membership cannot hide a user message after identity handoff', () => {
    const f = fixture([], [{ sessionId: 'ses_A', goalId: 'goal_A', rootId: 'msg_goal', members: ['msg_other_user', 'msg_old'] }]);
    f.current('msg_final', 'msg_goal');
    f.messages([{ id: 'msg_goal', role: 'user' }, { id: 'msg_other_user', role: 'user' },
        { id: 'msg_final', role: 'assistant', meta: { parentID: 'msg_goal' } }]);
    f.view.sync();
    expect(f.lookup('ses_A', 'msg_other_user', 'user')).toBe(false); f.view.dispose();
});
