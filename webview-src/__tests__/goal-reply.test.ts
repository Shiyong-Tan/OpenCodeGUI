import { GoalReplyReceiver } from '../goal/reply';
import { GoalResumePresentation, type GoalMessage } from '../goal/resume-presentation';
import { goalReplyMessage, type GoalReply } from '../../src/goal/GoalReplyProtocol';
const goal = { id: 'goal_A', objective: 'Build', status: 'active' as const, rounds: 1, maxRounds: 50, updatedAt: 1000 };
const reply = (id = 'msg_progress', closed = false, text = 'New progress'): GoalReply => ({
    sessionId: 'ses_A', goalId: 'goal_A', rootId: 'msg_root', parentId: 'msg_report', id, text,
    createdAt: 2000, observedAt: 4000, closed, ...(closed ? { completedAt: 3000 } : {}),
    precedingIds: ['msg_root', 'msg_old', 'msg_report', 'msg_progress', 'msg_final'], version: (closed ? 'b' : 'a').repeat(64) });
function fixture() {
    let session = 'ses_A', busy = false;
    const old = Object.freeze({ id: 'msg_old', role: 'assistant', text: 'Waiting for coder.', meta: Object.freeze({ parentID: 'msg_root', isThinking: false }) });
    const messages: GoalMessage[] = [{ id: 'msg_root', role: 'user', text: 'Goal' }, old];
    const hidden = new Set<string>(), refresh = jest.fn();
    let lookup!: (s: string, id: string, client?: string, role?: string) => boolean;
    const host = { sessionId: () => session, busy: () => busy, messages: () => messages, refresh,
        hidden: (_s: string, id: string) => hidden.has(id),
        writeReply: jest.fn((_s: string, m: ReturnType<typeof goalReplyMessage>) => {
            const index = messages.findIndex(old => old.id === m.id), item = m as unknown as GoalMessage;
            if (index < 0) messages.push(item); else messages[index] = { ...messages[index], ...item, meta: { ...messages[index].meta, ...item.meta } };
        }),
        setResumeHidden: (fn: typeof lookup) => { lookup = fn; return () => {}; },
    };
    const receiver = new GoalReplyReceiver(host), view = new GoalResumePresentation({ querySelectorAll: () => [] } as unknown as Document, host, [], () => {});
    view.observe(goal, 'msg_root', 1000, 1000);
    return { messages, old, receiver, view, host, hidden, lookup: (id: string) => lookup(session, id),
        busy(value: boolean) { busy = value; }, select(id: string) { session = id; } };
}
test('real later progress and final records replace the visible Goal body while prior sealed replies stay immutable', () => {
    const f = fixture(); expect(f.receiver.accept(reply(), goal.id, 'msg_root')).toBe(true); f.view.sync();
    expect(f.view.display(goal.id)).toBe('msg_progress'); expect(f.lookup('msg_old')).toBe(true);
    const text = '# Actual final\n' + '完整报告 '.repeat(8000);
    expect(f.receiver.accept(reply('msg_final', true, text), goal.id, 'msg_root')).toBe(true); f.view.sync();
    expect(f.view.display(goal.id)).toBe('msg_final'); expect(f.messages.at(-1)!.text).toBe(text);
    expect(f.messages.find(m => m.id === 'msg_progress')!.meta!.isThinking).toBe(false);
    expect(f.old.text).toBe('Waiting for coder.'); expect(f.old.meta.isThinking).toBe(false);
    expect(f.receiver.accept({ ...reply('msg_final', false, 'Late partial'), observedAt: 5000 }, goal.id, 'msg_root')).toBe(false);
    expect(f.messages.at(-1)!.text).toBe(text); f.view.dispose();
});
test('foreground ownership, session switch, undo and an unrelated newer boundary cannot be overwritten', () => {
    const f = fixture(); f.busy(true); expect(f.receiver.accept(reply(), goal.id, 'msg_root')).toBe(false); f.busy(false);
    f.select('ses_B'); expect(() => f.receiver.accept(reply(), goal.id, 'msg_root')).toThrow(/identity/); f.select('ses_A');
    f.hidden.add('msg_root'); expect(f.receiver.accept(reply(), goal.id, 'msg_root')).toBe(false); f.hidden.clear();
    f.messages.push({ id: 'msg_new_user', role: 'user' });
    expect(f.receiver.accept(reply(), goal.id, 'msg_root')).toBe(false); expect(f.host.writeReply).not.toHaveBeenCalled(); f.view.dispose();
});
test('an unsealed hydrated Goal record can finish, while an already sealed normal answer cannot be repaired by guessing', () => {
    const f = fixture(); f.messages.push({ id: 'msg_final', role: 'assistant', text: 'Partial', meta: { isThinking: true } });
    expect(f.receiver.accept(reply('msg_final', true, 'Full answer'), goal.id, 'msg_root')).toBe(true);
    expect(f.messages.at(-1)!.text).toBe('Full answer');
    expect(f.receiver.accept({ ...reply('msg_final', true, 'Changed after sealing'), version: 'c'.repeat(64) }, goal.id, 'msg_root')).toBe(false);
    expect(f.messages.at(-1)!.text).toBe('Full answer'); f.view.dispose();
});
