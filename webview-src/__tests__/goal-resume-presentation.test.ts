import { GoalResumePresentation, type GoalMessage, type ResumeHost, type ResumeLink } from '../goal/resume-presentation';

function fixture(saved: ResumeLink[] = []) {
    let sessionId = 'ses_A', current = 'tmp:new', control = 'local-resume';
    let messages: GoalMessage[] = [{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant' }];
    const aliases = new Map<string, string>(), appended = new Set<string>();
    const canonical = (id: string) => aliases.get(id) || id;
    let hidden!: (session: string, id: string, client?: string) => boolean;
    const rows: ReturnType<typeof row>[] = [];
    function row(id: string, top: number, bottom: number) {
        const classes = new Set<string>();
        const element = { dataset: { messageId: id }, closest: () => element,
            get nextElementSibling() { return rows[rows.indexOf(element) + 1] || null; },
            getBoundingClientRect: () => ({ top, bottom }),
            classList: { toggle: (key: string, on: boolean) => on ? classes.add(key) : classes.delete(key), remove: (...keys: string[]) => keys.forEach(key => classes.delete(key)) },
            style: { setProperty: jest.fn() }, classes };
        return element;
    }
    const document = { querySelectorAll: () => rows } as unknown as Document;
    const host: ResumeHost = { sessionId: () => sessionId, messages: () => messages,
        hasControlAppend: (_session, id) => appended.has(canonical(id)),
        canonicalId: (_session, id) => canonical(id), currentAssistantId: () => current,
        assistantForControl: (session, id) => session === sessionId && canonical(id) === canonical(control) ? current : undefined,
        setResumeHidden: lookup => { hidden = lookup; return jest.fn(); }, refresh: jest.fn() };
    const save = jest.fn(), view = new GoalResumePresentation(document, host, saved, save);
    return { view, refresh: host.refresh as jest.Mock, hidden: (...args: Parameters<typeof hidden>) => hidden(...args), save, aliases, appended, rows,
        addRow(id: string, top: number, bottom: number) { const r = row(id, top, bottom); rows.push(r); return r; },
        session(id: string) { sessionId = id; }, messages(items: GoalMessage[]) { messages = items; },
        current(id: string, user = control) { current = id; control = user; } };
}

test('explicit Continue hides only its control, joins adjacent canonical rows and preserves both message records', () => {
    const f = fixture(), old = f.addRow('msg_old', 0, 100), next = f.addRow('tmp:new', 108, 180);
    expect(f.view.target(undefined)).toBeUndefined();
    expect(f.view.target('msg_goal')).toBe('msg_old');
    f.view.add('goal_A', 'local-resume', 'msg_old');
    expect(f.hidden('ses_A', 'local-resume')).toBe(true);
    expect(f.hidden('ses_B', 'local-resume')).toBe(false);
    expect(f.hidden('ses_A', 'msg_old')).toBe(false);
    expect(old.classes.has('oc-goal-join-after')).toBe(true);
    expect(next.classes.has('oc-goal-join-before')).toBe(true);
    expect(next.style.setProperty).toHaveBeenCalledWith('--oc-goal-gap', '8px');
    f.view.dispose(); expect(old.classes.size).toBe(0); expect(next.classes.size).toBe(0);
});

test('canonical handoff and reload retain the resume relation without reviving or rewriting old finals', () => {
    const f = fixture(); f.view.add('goal_A', 'local-resume', 'msg_old');
    f.aliases.set('local-resume', 'msg_resume'); f.aliases.set('tmp:new', 'msg_new'); f.current('msg_new');
    const old = Object.freeze({ id: 'msg_old', role: 'assistant', meta: Object.freeze({ timeCreated: 1 }) });
    f.messages([{ id: 'msg_goal', role: 'user' }, old, { id: 'msg_resume', role: 'user' }, { id: 'msg_new', role: 'assistant' }]);
    f.view.sync();
    expect(f.hidden('ses_A', 'local-resume')).toBe(true);
    const saved = JSON.parse(JSON.stringify(f.save.mock.calls.at(-1)![0]));
    expect(saved[0]).toMatchObject({ controlId: 'msg_resume', previousId: 'msg_old', assistantId: 'msg_new' });
    expect(f.view.target('msg_goal')).toBe('msg_new'); f.view.dispose();
    const reloaded = fixture(saved); reloaded.current('msg_other', 'local-other');
    expect(reloaded.hidden('ses_A', 'msg_resume')).toBe(true);
    reloaded.view.sync(); expect(reloaded.hidden('ses_A', 'local-other')).toBe(false);
    reloaded.view.dispose();
});

test('unrelated prompts and manually typed resume text never become implicit Goal continuations', () => {
    const f = fixture();
    f.messages([{ id: 'msg_goal', role: 'user' }, { id: 'msg_old', role: 'assistant' },
        { id: 'msg_manual_resume', role: 'user' }, { id: 'msg_unrelated', role: 'assistant' }]);
    expect(f.view.target('msg_goal')).toBeUndefined();
    expect(f.hidden('ses_A', 'msg_manual_resume')).toBe(false);
    f.view.dispose();
});

test('intervening rows, virtual unmount and session selection cannot join unrelated bubbles', () => {
    const f = fixture(), old = f.addRow('msg_old', 0, 100);
    f.addRow('system:changeList:old', 108, 150); const next = f.addRow('tmp:new', 158, 220);
    f.view.add('goal_A', 'local-resume', 'msg_old'); expect(old.classes.size).toBe(0); expect(next.classes.size).toBe(0);
    f.rows.splice(1, 1); f.view.sync(); expect(old.classes.size).toBe(0); // gap is not a normal neighboring-message gap
    f.rows.splice(0, 1); f.view.sync(); expect(next.classes.size).toBe(0);
    f.session('ses_B'); f.view.sync(); expect(next.classes.size).toBe(0); f.view.dispose();
});

test('repeated Continue forms one visual chain while each execution retains its own control and assistant ID', () => {
    const f = fixture(), old = f.addRow('msg_old', 0, 100), middle = f.addRow('tmp:new', 108, 180);
    f.view.add('goal_A', 'local-resume', 'msg_old');
    f.current('tmp:second', 'local-second'); const last = f.addRow('tmp:second', 188, 240);
    f.view.add('goal_A', 'local-second', 'tmp:new');
    expect(old.classes.has('oc-goal-join-after')).toBe(true);
    expect(middle.classes.has('oc-goal-join-before')).toBe(true); expect(middle.classes.has('oc-goal-join-after')).toBe(true);
    expect(last.classes.has('oc-goal-join-before')).toBe(true);
    expect(f.hidden('ses_A', 'local-resume')).toBe(true); expect(f.hidden('ses_A', 'local-second')).toBe(true);
    f.view.dispose();
});


test('promoting a background session link persists its identity without rendering the selected session', () => {
    const f = fixture(); f.view.add('goal_A', 'local-resume', 'msg_old');
    const calls = f.refresh.mock.calls.length;
    f.session('ses_B'); f.aliases.set('local-resume', 'msg_resume'); f.aliases.set('tmp:new', 'msg_new');
    f.view.sync();
    expect(f.save.mock.calls.at(-1)![0][0]).toMatchObject({ controlId: 'msg_resume', assistantId: 'msg_new' });
    expect(f.refresh).toHaveBeenCalledTimes(calls); f.view.dispose();
});


test('actual appended requirements keep their user row visible even though its internal resume text is hidden', () => {
    const f = fixture(); f.view.add('goal_A', 'local-resume', 'msg_old');
    expect(f.hidden('ses_A', 'local-resume')).toBe(true);
    f.appended.add('local-resume'); expect(f.hidden('ses_A', 'local-resume')).toBe(false);
    f.appended.clear(); expect(f.hidden('ses_A', 'local-resume')).toBe(true); f.view.dispose();
});
