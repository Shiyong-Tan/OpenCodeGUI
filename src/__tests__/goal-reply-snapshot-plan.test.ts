import { appendGoalReply, preserveGoalReplySuffix } from '../goal/GoalReplySnapshot';
import type { GoalReply } from '../goal/GoalReplyProtocol';
import type { SessionMessage } from '../changes/ChangeListInjection';
const reply: GoalReply = { sessionId: 'ses_A', goalId: 'goal_A', rootId: 'msg_root', id: 'msg_final', parentId: 'msg_report',
    text: 'Full final answer', createdAt: 2000, observedAt: 4000, closed: true, completedAt: 3000,
    precedingIds: ['msg_root', 'msg_old', 'msg_report', 'msg_final', 'msg_idle'], version: 'a'.repeat(64) };
function snapshot(): { sessionId: string; sessionData: { messages: SessionMessage[]; meta: { timelineMessageIds: string[] }; segments: unknown[] } } {
    return { sessionId: 'ses_A', sessionData: { messages: [
        Object.freeze({ id: 'msg_root', role: 'user', text: 'Goal' }),
        Object.freeze({ id: 'msg_old', role: 'assistant', text: 'Prior sealed reply' })],
        meta: { timelineMessageIds: ['msg_root', 'msg_old'] }, segments: [] as unknown[] } };
}
test('the proposed pure snapshot plan appends a proven final while preserving the sealed prefix exactly', () => {
    const old = snapshot(), result = appendGoalReply(old, reply) as ReturnType<typeof snapshot>;
    expect(result.sessionData.messages[1]).toBe(old.sessionData.messages[1]);
    expect(result.sessionData.messages.at(-1)!.text).toBe('Full final answer');
    expect(result.sessionData.meta.timelineMessageIds).toEqual(['msg_root', 'msg_old', 'msg_final']);
    expect(appendGoalReply(result, { ...reply, text: 'Late changed text' })).toBe(result);
});
test('the proposed plan refuses pending replies, missing roots, newer unrelated boundaries and undo backing', () => {
    const old = snapshot(); expect(appendGoalReply(old, { ...reply, closed: false })).toBe(old);
    const hiddenRoot = snapshot(); hiddenRoot.sessionData.meta.timelineMessageIds = ['msg_old'];
    expect(appendGoalReply(hiddenRoot, reply)).toBe(hiddenRoot);
    const newer = snapshot(); newer.sessionData.meta.timelineMessageIds.push('msg_other');
    expect(appendGoalReply(newer, reply)).toBe(newer);
    const undone = snapshot(); undone.sessionData.segments.push({ memberKeys: ['msg_final'] });
    expect(appendGoalReply(undone, reply)).toBe(undone);
});
test('a stale normal snapshot payload can retain a committed Goal suffix without rewriting unrelated records', () => {
    const base = snapshot(), committed = appendGoalReply(base, reply);
    const result = preserveGoalReplySuffix(committed, base) as ReturnType<typeof snapshot>;
    expect(result.sessionData.messages[0]).toBe(base.sessionData.messages[0]);
    expect(result.sessionData.messages.at(-1)!.id).toBe('msg_final');
});

test('a stale same-ID partial cannot overwrite a committed native final or remove its Goal ownership', () => {
    const committed = appendGoalReply(snapshot(), reply);
    const stale = snapshot(); stale.sessionData.messages.push({ id: 'msg_final', role: 'assistant', text: 'Outdated partial' });
    stale.sessionData.meta.timelineMessageIds.push('msg_final');
    const result = preserveGoalReplySuffix(committed, stale) as ReturnType<typeof snapshot>;
    expect(result.sessionData.messages.at(-1)!.text).toBe('Full final answer');
    expect(result.sessionData.meta.timelineMessageIds).toEqual(stale.sessionData.meta.timelineMessageIds);
});
