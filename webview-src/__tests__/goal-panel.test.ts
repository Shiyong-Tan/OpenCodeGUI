import { mountGoal, type GoalUiHost, type GoalEndAction } from '../goal/panel';
class Element {
    id = ''; className = ''; textContent = ''; title = ''; disabled = false; type = ''; value = ''; maxLength = 0;
    dataset: Record<string, string> = {}; parentElement: Element | null = null; children: Element[] = [];
    onclick?: () => void; onkeydown?: (event: unknown) => void;
    get parentNode() { return this.parentElement; }
    get nextSibling() { return null; }
    get firstChild() { return this.children[0] || null; }
    setAttribute() {} focus() {} scrollIntoView() {}
    append(...nodes: Element[]) { nodes.forEach(n => this.appendChild(n)); }
    appendChild(node: Element) { node.remove(); node.parentElement = this; this.children.push(node); }
    insertBefore(node: Element, before: Element | null = null) { node.remove(); const i = before ? this.children.indexOf(before) : -1; node.parentElement = this; this.children.splice(i < 0 ? this.children.length : i, 0, node); }
    remove() { const p = this.parentElement; if (p) p.children.splice(p.children.indexOf(this), 1); this.parentElement = null; }
    replaceChildren() { for (const c of this.children) c.parentElement = null; this.children = []; }
    querySelector(selector: string): Element | null {
        for (const child of this.children) {
            if (selector.startsWith('.') && child.className.split(' ').includes(selector.slice(1))) return child;
            const nested = child.querySelector(selector); if (nested) return nested;
        }
        return null;
    }
}
const goal = { id: 'goal_A', objective: '<script> must remain text', status: 'active', rounds: 1, maxRounds: 50, updatedAt: 10 };
function fixture(saved: Record<string, string> = {}, renderSubagents?: GoalUiHost['renderSubagents'], savedResumes: unknown = []) {
    const body = new Element(), head = new Element(), composer = new Element(), chat = new Element(), bubble = new Element();
    body.append(composer, chat); bubble.dataset.messageId = 'msg_A'; chat.append(bubble);
    let sessionId = 'ses_A', busy = false, appendAllowed = false;
    let sendBlock: ((id: string) => string) | undefined;
    let endAction: GoalEndAction | undefined;
    let messages: ReturnType<GoalUiHost['messages']> = [{ id: 'msg_A', role: 'user', meta: { clientId: 'local-A' } }];
    const document = { head, body, createElement: () => new Element(), querySelector: () => composer,
        getElementById: () => chat, querySelectorAll: () => chat.children.filter(n => n !== composer) } as unknown as Document;
    let receive!: (value: unknown) => void;
    const append = jest.fn(), send = jest.fn(), write = jest.fn(), writeResumes = jest.fn(), start = jest.fn(() => 'local-A');
    const mounted = mountGoal(document, { sessionId: () => sessionId, busy: () => busy, messages: () => messages, currentAssistantId: () => 'tmp:new', canAppend: () => appendAllowed, append, renderSubagents, start,
        setSendBlock: (lookup, end) => { sendBlock = lookup; endAction = end; return () => { sendBlock = undefined; endAction = undefined; }; } }, send,
        handler => receive = handler, { read: () => ({ ...saved }), write, writeResumes, readResumes: () => savedResumes });
    const answer = (fields: Record<string, unknown> = {}) => receive({ ...send.mock.calls.at(-1)![0], goal, supported: true, replyPending: false, ...fields, type: 'goalState' });
    return { body, composer, chat, bubble, element: () => new Element(), send, write, writeResumes, start, append,
        canEnd: (id = sessionId) => endAction?.canEnd(id) || false, end: (id = sessionId) => endAction?.end(id),
        sendBlock: (id = sessionId) => sendBlock?.(id) || '', allowAppend(value: boolean) { appendAllowed = value; }, mounted, answer, receive,
        select(id: string) { sessionId = id; }, busy(value: boolean) { busy = value; }, messages(value: typeof messages) { messages = value.map(m => m.role === 'assistant' && !m.parentId && !m.parentID && !m.meta?.parentID ? { ...m, meta: { ...m.meta, parentID: 'msg_A' } } : m); } };
}
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });
test('composer End goal uses the card clear command once, scoped to the current native Goal', () => {
    const f = fixture({ 'ses_A:goal_A':'msg_A' }); expect(f.canEnd()).toBe(false); f.answer();
    expect(f.canEnd()).toBe(true); expect(f.canEnd('ses_B')).toBe(false);
    const before = f.send.mock.calls.length; f.end('ses_B'); expect(f.send).toHaveBeenCalledTimes(before);
    f.end(); expect(f.send.mock.calls.at(-1)![0]).toMatchObject({ type:'goalCommand', sessionId:'ses_A', action:{ kind:'clear' }, expectedGoalId:'goal_A' });
    expect(f.canEnd()).toBe(false); f.end(); expect(f.send).toHaveBeenCalledTimes(before+1);
    f.answer({ goal:null }); expect(f.canEnd()).toBe(false); expect(f.sendBlock()).toBe('');
    expect(f.start).not.toHaveBeenCalled(); f.mounted.dispose(); expect(f.canEnd()).toBe(false);
});

test('a running Goal can be edited as a draft while replacement waits for the current turn to finish', () => {
    const f=fixture({'ses_A:goal_A':'msg_A'}); f.busy(true); f.answer();
    const card=f.bubble.children[0], actions=card.children.find(c=>c.className==='oc-goal-actions')!;
    const edit=actions.children.find(c=>c.textContent==='Edit goal')!; expect(edit.disabled).toBe(false); edit.onclick!();
    const editor=f.composer.children.find(c=>c.className.includes('oc-goal-editor'))!;
    expect(editor).toBeDefined(); const apply=editor.querySelector('.oc-goal-primary')!; expect(apply.disabled).toBe(true);
    expect(apply.title).toContain('current turn'); expect(f.start).not.toHaveBeenCalled();
    apply.onclick!(); expect(f.start).not.toHaveBeenCalled();
    f.busy(false); jest.advanceTimersByTime(1000); expect(apply.disabled).toBe(false); expect(apply.title).toBe('');
    f.mounted.dispose();
});

test('a prepared replacement card receives new Goal state before the presentation signature advances', () => {
    const f=fixture({'ses_A:goal_A':'msg_A'});f.answer();jest.advanceTimersByTime(6000);
    const original=f.bubble.children[0],prepared=f.element();prepared.className='oc-goal';prepared.dataset.goalCardGoal='goal_A';
    original.remove();f.bubble.append(prepared);
    f.answer({goal:{...goal,status:'paused',updatedAt:20}});
    expect(f.bubble.children[0]).toBe(prepared);
    expect(prepared.children.find(c=>c.className==='oc-goal-actions')!.children.map(c=>c.textContent)).toContain('Continue');
    f.mounted.dispose();
});
test('native Goal execution blocks ordinary sends across idle rounds and reload, and pause or completion releases it', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' });
    expect(f.sendBlock()).toContain('Checking Goal status'); f.answer();
    expect(f.sendBlock()).toContain('Goal is running'); expect(f.sendBlock('ses_B')).toBe('');
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'paused', updatedAt: 20 }, replyPending: true });
    expect(f.sendBlock()).toBe('');
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete', updatedAt: 30 }, replyPending: true });
    expect(f.sendBlock()).toContain('Goal is running');
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete', updatedAt: 30 } });
    expect(f.sendBlock()).toBe(''); f.mounted.dispose(); expect(f.sendBlock()).toBe('');
});

test('unsupported service does not leave an old saved Goal blocking ordinary messages', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }); f.answer({ supported: false, goal: null });
    expect(f.sendBlock()).toBe(''); f.mounted.dispose();
});

test('native history restores the Goal root without any saved Webview state and requests its full reply', () => {
    const f = fixture();
    f.answer({ replyPending: undefined, goalHistory: [{ sessionId:'ses_A', id:'msg_A', goalId:'goal_A', kind:'root' }] });
    expect(f.write).toHaveBeenCalledWith({ 'ses_A:goal_A':'msg_A' });
    expect(f.send.mock.calls.at(-1)![0]).toMatchObject({ goalId:'goal_A', rootId:'msg_A', historyUserIds:['msg_A'] });
    f.mounted.dispose();
});
test('Goal card restores to the original message, uses text content and preserves stable DOM on unchanged reads', () => {
    const f = fixture({ 'ses_A:goal_A': 'local-A' }); f.answer();
    const card = f.bubble.children[0]; expect(card.className).toBe('oc-goal');
    expect(card.children[1].textContent).toBe(goal.objective);
    const header = card.children[0]; jest.advanceTimersByTime(6000); f.answer();
    expect(card.children[0]).toBe(header); expect(f.start).not.toHaveBeenCalled();
    f.mounted.dispose();
});
test('late responses cannot attach Goal A to B; selection and healthy polling never command a model', () => {
    const f = fixture({ 'ses_A:goal_A': 'local-A' });
    const old = f.send.mock.calls.at(-1)![0]; f.select('ses_B'); jest.advanceTimersByTime(1000);
    f.receive({ ...old, type: 'goalState', goal, supported: true });
    expect(f.bubble.children).toHaveLength(0);
    f.answer({ sessionId: 'ses_B', goal: null });
    expect(f.start).not.toHaveBeenCalled(); expect(f.send.mock.calls.every(([m]) => m.type === 'goalRead')).toBe(true);
    f.mounted.dispose();
});
test('hidden or unmounted original message does not move Goal to another message', () => {
    const f = fixture({ 'ses_A:goal_A': 'local-A' }); f.answer();
    expect(f.bubble.children).toHaveLength(1); f.chat.replaceChildren(); jest.advanceTimersByTime(1000);
    expect(f.chat.children).toHaveLength(0); f.chat.append(f.bubble); jest.advanceTimersByTime(1000);
    expect(f.bubble.children).toHaveLength(1); f.mounted.dispose();
});
test('Pause carries original Goal and session IDs; unavailable state disables decisions', () => {
    const f = fixture({ 'ses_A:goal_A': 'local-A' }); f.answer();
    const card = f.bubble.children[0], pause = card.children[2].children[0]; pause.onclick!();
    expect(f.send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'goalCommand', sessionId: 'ses_A', expectedGoalId: 'goal_A', action: { kind: 'pause' } }));
    f.answer({ error: 'Service unavailable' });
    expect(card.children[0].textContent).toBe('\u25ce Goal');
    expect(card.children[2].children.every(b => b.disabled)).toBe(true); f.mounted.dispose();
});


test('editor starts through the normal turn host and anchors the acknowledged goal; controls cannot silently replace another goal', () => {
    const f = fixture(); f.answer({ goal: null });
    f.body.children.find(e => e.id === 'goal-enable')!.onclick!();
    const editor = f.composer.children[0];
    editor.children[1].children[0].value = 'Finish tests'; editor.children[2].children[0].value = 'All pass';
    editor.children.at(-1)!.children[0].onclick!();
    expect(f.start).toHaveBeenCalledWith({ kind: 'set', objective: 'Finish tests', criteria: 'All pass', expectedGoalId: null });
    jest.advanceTimersByTime(6000); f.answer();
    expect(f.write).toHaveBeenLastCalledWith({ 'ses_A:goal_A': 'msg_A' });
    expect(f.bubble.children).toHaveLength(1); f.mounted.dispose();
});
test('empty conversation uses a read-only capability probe and remains isolated from subsequent selection', () => {
    const f = fixture(); f.select(''); jest.advanceTimersByTime(1000);
    expect(f.send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'goalRead', sessionId: '' }));
    f.answer({ sessionId: '', goal: null });
    expect(f.start).not.toHaveBeenCalled(); f.mounted.dispose();
});


test('explicit local-to-canonical message alias is persisted so reload does not depend on temporary IDs', () => {
    const f = fixture({ 'ses_A:goal_A': 'local-A' }); f.answer();
    expect(f.write).toHaveBeenLastCalledWith({ 'ses_A:goal_A': 'msg_A' }); f.mounted.dispose();
    const reloaded = fixture({ 'ses_A:goal_A': 'msg_A' });
    reloaded.messages([{ id: 'msg_A', role: 'user', meta: { clientId: '' } }]); reloaded.answer();
    expect(reloaded.bubble.children).toHaveLength(1); reloaded.mounted.dispose();
});


test('reload creates a new request generation and rejects an old Webview response for the same session', () => {
    const previous = fixture(), oldRequest = previous.send.mock.calls.at(-1)![0]; previous.mounted.dispose();
    const next = fixture({ 'ses_A:goal_A': 'msg_A' });
    expect(next.send.mock.calls.at(-1)![0].requestId).not.toBe(oldRequest.requestId);
    next.receive({ ...oldRequest, type: 'goalState', goal, supported: true });
    expect(next.bubble.children).toHaveLength(0);
    next.answer(); expect(next.bubble.children).toHaveLength(1); next.mounted.dispose();
});


test('editing restores objective and criteria separately rather than duplicating old acceptance criteria', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' });
    f.answer({ goal: { ...goal, objective: 'Finish tests\n\nAcceptance criteria:\nOld criteria' } });
    f.bubble.children[0].children[2].children[1].onclick!();
    const editor = f.composer.children[0];
    expect(editor.children[1].children[0].value).toBe('Finish tests');
    expect(editor.children[2].children[0].value).toBe('Old criteria');
    editor.children[2].children[0].value = 'New criteria'; editor.children.at(-1)!.children[0].onclick!();
    expect(f.start).toHaveBeenCalledWith({ kind: 'set', objective: 'Finish tests', criteria: 'New criteria', expectedGoalId: 'goal_A' });
    f.mounted.dispose();
});


test('after parent final, Goal retains a live footer with the running child until native Goal completion', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), final = f.element();
    final.dataset.messageId = 'msg_final'; f.chat.append(final);
    f.messages([{ id: 'msg_A', role: 'user', meta: { clientId: 'local-A' } }, { id: 'msg_final', role: 'assistant', meta: { clientId: '' } }]);
    const observation = { goalId: 'goal_A', observedAt: Date.now(), available: true, parentRunning: false,
        children: [{ sessionId: 'ses_child', title: 'Implement CSV utility', agent: 'coder', lastActivityAt: Date.now() - 2000, tools: [{ name: 'patch', status: 'completed' }] }] };
    f.answer({ runtime: observation });
    const footer = final.children.find(n => n.className === 'oc-goal-live')!;
    expect(footer.className).toBe('oc-goal-live'); expect(footer.children.at(-1)!.textContent).toBe('Waiting for 1 background task');
    expect(footer.children[0].children[0].textContent).toBe('coder: Implement CSV utility');
    jest.advanceTimersByTime(6000); f.answer({ runtime: { ...observation, observedAt: Date.now(), children: [] } });
    expect(footer.children[0].textContent).toBe('Waiting for continuation...');
    expect(footer.children).toHaveLength(1);
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete', updatedAt: 11, reason: 'All criteria verified' } });
    expect(footer.children).toHaveLength(0);
    expect(f.start).not.toHaveBeenCalled(); f.mounted.dispose();
});


test('completed Goal footer stays with its owning reply rather than tagging later unrelated replies', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), final = f.element(), later = f.element();
    final.dataset.messageId = 'msg_final'; later.dataset.messageId = 'msg_later'; f.chat.append(final, later);
    f.messages([{ id: 'msg_A', role: 'user', meta: { clientId: 'local-A' } }, { id: 'msg_final', role: 'assistant', meta: { clientId: '' } }]);
    f.answer(); const footer = final.children.find(n => n.className === 'oc-goal-live')!;
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete', updatedAt: 11 } });
    f.messages([{ id: 'msg_A', role: 'user', meta: { clientId: 'local-A' } },
        { id: 'msg_final', role: 'assistant', meta: { clientId: '' } }, { id: 'msg_later', role: 'assistant', meta: { clientId: '', parentID: 'msg_other' } }]);
    jest.advanceTimersByTime(1000);
    expect(final.children.find(n => n.className === 'oc-goal-live')!).toBe(footer); expect(later.children).toHaveLength(0); f.mounted.dispose();
});


test('user Goal card contains the objective once and no progress projection, rounds or review reason', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' });
    f.answer({ goal: { ...goal, reason: 'A review detail' } });
    const card = f.bubble.children[0];
    expect(card.children).toHaveLength(4);
    expect(card.children[0].textContent).toBe('\u25ce Goal');
    expect(card.children.filter(c => c.textContent === goal.objective)).toHaveLength(1);
    expect(card.children.some(c => /oc-goal-(live|progress)/.test(c.className))).toBe(false);
    expect(card.children.some(c => c.textContent.includes('A review detail'))).toBe(false);
    f.mounted.dispose();
});

test('Goal editor is inline in the composer and cancel/switch removes it without starting a task', () => {
    const f = fixture(); f.answer({ goal: null });
    f.body.children.find(e => e.id === 'goal-enable')!.onclick!();
    const editor = f.composer.children[0];
    expect(editor.className).toBe('oc-goal oc-goal-editor');
    expect(f.body.children.includes(editor)).toBe(false);
    editor.children.at(-1)!.children[1].onclick!();
    expect(f.composer.children).toHaveLength(0);
    f.body.children.find(e => e.id === 'goal-enable')!.onclick!();
    const stale = f.composer.children[0];
    stale.children[1].children[0].value = 'Do not start in another session';
    f.select('ses_B');
    stale.children.at(-1)!.children[0].onclick!();
    expect(f.start).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(f.composer.children).toHaveLength(0);
    f.mounted.dispose();
});


test('an inline editor cannot replace a different Goal received after it opened', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }); f.answer();
    f.bubble.children[0].children[2].children[1].onclick!();
    const editor = f.composer.children[0];
    editor.children[1].children[0].value = 'Stale replacement';
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, id: 'goal_B' } });
    editor.children.at(-1)!.children[0].onclick!();
    expect(f.start).not.toHaveBeenCalled();
    expect(editor.children[4].textContent).toContain('Goal changed');
    f.mounted.dispose();
});


test('compact Goal entry stays filled through pause and unavailable reads until completion or clear', () => {
    const f = fixture(); const button = f.body.children.find(e => e.id === 'goal-enable')!;
    expect(button.textContent).toBe('Goal');
    f.answer({ goal: null }); expect(button.dataset.active).toBe('false');
    jest.advanceTimersByTime(6000); f.answer(); expect(button.dataset.active).toBe('true');
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'paused' } });
    expect(button.dataset.active).toBe('true');
    jest.advanceTimersByTime(6000); f.answer({ error: 'Service unavailable' });
    expect(button.dataset.active).toBe('true');
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete' } });
    expect(button.dataset.active).toBe('false');
    jest.advanceTimersByTime(6000); f.answer(); expect(button.dataset.active).toBe('true');
    jest.advanceTimersByTime(6000); f.answer({ goal: null }); expect(button.dataset.active).toBe('false');
    f.mounted.dispose();
});


test('Continue after reload uses persisted Goal provenance for an older resume record', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }, undefined, [{ sessionId: 'ses_A', goalId: 'goal_A', controlId: 'msg_legacy_resume', previousId: 'msg_before_legacy', assistantId: 'msg_legacy_final' }]);
    const final = f.element(); final.dataset.messageId = 'msg_legacy_final'; f.chat.append(final);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_legacy_resume', role: 'user' },
        { id: 'msg_legacy_final', role: 'assistant', meta: { timeCreated: 5 } }]);
    f.answer({ goal: { ...goal, status: 'paused', updatedAt: 10 } });
    f.start.mockReturnValue('local-resume');
    f.bubble.children[0].children[2].children[0].onclick!();
    expect(f.start).toHaveBeenCalledWith({ kind: 'resume', expectedGoalId: 'goal_A' });
    expect(f.writeResumes.mock.calls.at(-1)![0].at(-1)).toMatchObject({ sessionId: 'ses_A', goalId: 'goal_A',
        controlId: 'local-resume', previousId: 'msg_legacy_final', assistantId: 'tmp:new' });
    f.mounted.dispose();
});


test('the Goal card retains Append through the original composer owner after its resume control is hidden', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), final = f.element();
    final.dataset.messageId = 'msg_old'; f.chat.append(final);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_old', role: 'assistant', meta: { timeCreated: 5 } }]);
    f.answer({ goal: { ...goal, status: 'paused' } }); f.start.mockReturnValue('local-resume');
    f.bubble.children[0].children[2].children[0].onclick!();
    f.busy(true); f.allowAppend(true); jest.advanceTimersByTime(1000);
    const append = f.bubble.children[0].children[2].children.find(b => b.textContent === 'Append')!;
    append.onclick!(); expect(f.append).toHaveBeenCalledWith('local-resume');
    expect(f.start).toHaveBeenCalledTimes(1); f.mounted.dispose();
});


test('post-final Goal child details reuse the subagent renderer and observation-age ticks preserve card DOM', () => {
    const render = jest.fn((container: HTMLElement) => {
        const card = new Element(); card.className = 'subagent-inline';
        (container as unknown as Element).appendChild(card); return true;
    });
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }, render), final = f.element();
    final.dataset.messageId = 'msg_final'; f.chat.append(final);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_final', role: 'assistant' }]);
    const child = { sessionId: 'ses_child', title: 'Verify report', agent: 'verifier', text: 'Checking output files.', tools: [] };
    const runtime = { goalId: 'goal_A', observedAt: Date.now(), available: true, parentRunning: false, children: [child] };
    f.answer({ runtime });
    expect(render).toHaveBeenCalledWith(expect.anything(), 'goal_A', 'ses_A', [child]);
    const cards = final.children.find(n => n.className === 'oc-goal-live')!.children[0], card = cards.children[0];
    jest.advanceTimersByTime(1000);
    expect(render).toHaveBeenCalledTimes(1); expect(cards.children[0]).toBe(card);
    jest.advanceTimersByTime(5000); f.answer({ runtime: { ...runtime, observedAt: Date.now(), children: [] } });
    expect(cards.children).toHaveLength(0); expect(final.children.find(n => n.className === 'oc-goal-live')!.children).toHaveLength(1);
    f.mounted.dispose();
});

test('Goal progress renders only child cards while parent text and tools remain owned by the normal reply', () => {
    const render = jest.fn((container: HTMLElement) => { (container as unknown as Element).appendChild(new Element()); return true; });
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }, render), reply = f.element();
    reply.dataset.messageId = 'msg_reply'; reply.textContent = 'Main agent is waiting for independent review.'; f.chat.append(reply);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_reply', role: 'assistant' }]);
    const parent = { sessionId: 'ses_A', title: 'Test section', agent: 'researcher', text: 'Main activity', lastActivityAt: Date.now(), tools: [{ name: 'subagent', status: 'running' }] };
    const child = { sessionId: 'ses_child', title: 'Review JSONL summary', agent: 'reviewer', tools: [] };
    const runtime = { goalId: 'goal_A', available: true, observedAt: Date.now(), parentRunning: true, parent, children: [child] };
    f.answer({ runtime }); const footer = reply.children.find(n => n.className === 'oc-goal-live')!, status = footer.children[1];
    expect(footer.children).toHaveLength(2); expect(status.className).toBe('message-status'); expect(status.textContent).toBe('Running: subagent');
    expect(render).toHaveBeenCalledWith(expect.anything(), 'goal_A', 'ses_A', [child]);
    expect(footer.children.some(n => n.className === 'oc-goal-task')).toBe(false);
    expect(reply.textContent).toBe('Main agent is waiting for independent review.');
    jest.advanceTimersByTime(6000);
    f.answer({ runtime: { ...runtime, observedAt: Date.now(), parent: { ...parent, lastActivityAt: Date.now(), text: 'New main activity' } } });
    expect(footer.children[1]).toBe(status); expect(render).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(6000); f.answer({ runtime: { ...runtime, observedAt: Date.now(), parentRunning: false, children: [] } });
    expect(footer.children).toHaveLength(1); // no duplicate main-agent activity row
    f.mounted.dispose();
});

test('child-only fallback never turns the main researcher into a subagent card', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), reply = f.element();
    reply.dataset.messageId = 'msg_reply'; f.chat.append(reply);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_reply', role: 'assistant' }]);
    f.answer({ runtime: { goalId: 'goal_A', observedAt: Date.now(), available: true, parentRunning: true,
        parent: { sessionId: 'ses_A', title: 'Main task', agent: 'researcher', tools: [] },
        children: [{ sessionId: 'ses_child', title: 'Review', agent: 'reviewer', tools: [] }] } });
    const entries = reply.children.find(n => n.className === 'oc-goal-live')!.children[0].children;
    expect(entries).toHaveLength(1); expect(entries[0].textContent).toBe('reviewer: Review');
    f.mounted.dispose();
});

test('completed Goal user cards are read-only after completion and reload; toolbar starts a new Goal', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }); f.answer();
    expect(f.bubble.children[0].children[2].children.map(b => b.textContent)).toEqual(['Pause', 'Edit goal', 'End goal']);
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete', updatedAt: 11 } });
    const card = f.bubble.children[0]; expect(card.children).toHaveLength(2);
    expect(card.children[1].textContent).toBe(goal.objective);
    const toolbar = f.body.children.find(n => n.id === 'goal-enable')!;
    expect(toolbar.title).toBe('Set a new Goal'); toolbar.onclick!();
    const editor = f.composer.children[0]; expect(editor.children[0].textContent).toBe('New Goal');
    expect(editor.children[1].children[0].value).toBe(''); expect(editor.children[2].children[0].value).toBe('');
    editor.children[1].children[0].value = 'A fresh objective'; editor.children.at(-1)!.children[0].onclick!();
    expect(f.start).toHaveBeenCalledWith({ kind: 'set', objective: 'A fresh objective', criteria: '', expectedGoalId: 'goal_A' });
    f.mounted.dispose();
    const reload = fixture({ 'ses_A:goal_A': 'msg_A' }); reload.answer({ goal: { ...goal, status: 'complete', updatedAt: 11 } });
    expect(reload.bubble.children[0].children).toHaveLength(2); reload.mounted.dispose();
});

test('ordinary main status keeps live tools, suppresses stale completed tools, and yields to foreground status', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), reply = f.element();
    reply.dataset.messageId = 'msg_reply'; f.chat.append(reply);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_reply', role: 'assistant' }]);
    const runtime = { goalId: 'goal_A', observedAt: Date.now(), available: true, parentRunning: true, children: [],
        parent: { sessionId: 'ses_A', title: 'Main task', agent: 'researcher', tools: [
            { name: 'read', status: 'running' }, { name: 'patch', status: 'streaming' }, { name: 'old_tool', status: 'completed' }] } };
    f.busy(true); f.answer({ runtime }); expect(reply.children.map(n => n.className)).toEqual(['oc-goal-badge']);
    f.busy(false); jest.advanceTimersByTime(1000);
    const activity = reply.children.find(n => n.className === 'oc-goal-live')!, status = activity.children[0];
    expect(status.className).toBe('message-status'); expect(status.textContent).toBe('Running: read, patch');
    jest.advanceTimersByTime(5000); f.answer({ runtime: { ...runtime, observedAt: Date.now(), parent: { ...runtime.parent,
        tools: runtime.parent.tools.map(t => ({ ...t, status: 'completed' })) } } });
    expect(activity.children[0]).toBe(status); expect(status.textContent).toBe('Thinking...');
    jest.advanceTimersByTime(21000); expect(status.textContent).toBe('Activity unavailable');
    f.answer({ goal: { ...goal, status: 'complete', updatedAt: 11 } });
    expect(activity.children).toHaveLength(0); f.mounted.dispose();
});

test('a compact top-left Goal badge follows the owning reply through running, pause, completion and selection', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), reply = f.element();
    reply.dataset.messageId = 'msg_reply'; f.chat.append(reply);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_reply', role: 'assistant' }]);
    f.busy(true); f.answer();
    const badge = reply.children[0]; expect(badge.className).toBe('oc-goal-badge');
    expect(badge.textContent).toBe('Goal running'); expect(badge.dataset.state).toBe('active');
    f.busy(false); jest.advanceTimersByTime(6000);
    f.answer({ goal: { ...goal, status: 'paused', updatedAt: 11 } });
    expect(reply.children[0]).toBe(badge); expect(badge.textContent).toBe('Goal paused');
    jest.advanceTimersByTime(6000); f.answer({ error: 'Unavailable' });
    expect(badge.textContent).toBe('Goal status unavailable');
    jest.advanceTimersByTime(6000); f.answer({ goal: { ...goal, status: 'complete', updatedAt: 12 } });
    expect(badge.textContent).toBe('Goal completed'); expect(badge.dataset.state).toBe('complete');
    expect(reply.children.find(n => n.className === 'oc-goal-live')!.children).toHaveLength(0);
    f.select('ses_B'); jest.advanceTimersByTime(1000);
    expect(reply.children.includes(badge)).toBe(false); f.mounted.dispose();
});

test('reload immediately requests the scoped full reply and does not label an old body complete before it arrives', () => {
    const f = fixture({ 'ses_A:goal_A': 'msg_A' }), reply = f.element();
    reply.dataset.messageId = 'msg_reply'; f.chat.append(reply);
    f.messages([{ id: 'msg_A', role: 'user' }, { id: 'msg_reply', role: 'assistant', text: 'Waiting for coder' }]);
    f.answer({ goal: { ...goal, status: 'complete', updatedAt: 11 }, replyPending: undefined });
    expect(f.send.mock.calls.at(-1)![0]).toMatchObject({ type: 'goalRead', sessionId: 'ses_A', goalId: 'goal_A', rootId: 'msg_A' });
    expect(reply.children[0].textContent).toBe('Goal finishing');
    f.answer({ goal: { ...goal, status: 'complete', updatedAt: 11 }, replyPending: true });
    expect(reply.children[0].textContent).toBe('Goal finishing'); f.mounted.dispose();
});
