import { readGoalRuntime } from '../goal/GoalRuntime';
import { parseGoalRuntime } from '../goal/GoalProtocol';
import type { V2Backend } from '../transport/protocol/V2Backend';
import { BackendOperationError } from '../transport/protocol/BackendContract';
const row = (id: string, parentId?: string, directory = 'D:/fixture') => ({ id, parentId, title: id, location: { directory }, native: { agent: 'coder', outcome: 'succeeded', time: { updated: 100 } } });
function fixture() {
    const entries = new Map([['ses_parent', row('ses_parent')], ['ses_child', row('ses_child', 'ses_parent')],
        ['ses_grandchild', row('ses_grandchild', 'ses_child')], ['ses_foreign', row('ses_foreign', undefined, 'D:/other')]]);
    const getSession = jest.fn(async (id: string) => entries.get(id)!);
    const active = jest.fn(async () => ({ ses_child: 'running', ses_grandchild: 'running', ses_foreign: 'running' }));
    const messages = jest.fn(async (id: string) => ({ items: [{ id: 'msg_latest', sessionId: id, createdAt: 110,
        native: { time: { streamed: 120 } }, tools: [{ name: 'patch', status: 'completed' }] }], next: undefined }));
    const backend = { transport: { connection: { directory: 'D:/fixture' } }, sessions: { getSession, messages }, controls: { active } } as unknown as V2Backend;
    return { backend, getSession, active, messages, entries };
}
test('parent final and a stale child succeeded outcome do not hide a currently running native child', async () => {
    const f = fixture(), view = await readGoalRuntime(f.backend, 'ses_parent', 'goal_A');
    expect(view).toMatchObject({ available: true, parentRunning: false, goalId: 'goal_A', children: [
        { sessionId: 'ses_child', agent: 'coder', lastActivityAt: 120, tools: [{ name: 'patch', status: 'completed' }] },
        { sessionId: 'ses_grandchild' },
    ] });
    expect(f.messages.mock.calls.map(([id]) => id)).not.toContain('ses_foreign');
    expect(view.parent?.lastActivityAt).toBe(120);
    expect(parseGoalRuntime(view, 'goal_A', 'ses_parent')).toEqual(view);
});
test('fresh active evidence removes completed children without claiming the Goal completed', async () => {
    const f = fixture(); f.active.mockResolvedValueOnce({ ses_child: 'running' } as never).mockResolvedValueOnce({} as never);
    const view = await readGoalRuntime(f.backend, 'ses_parent', 'goal_A');
    expect(view.children).toEqual([]); expect(view).not.toHaveProperty('status');
});
test('scope, ancestry and read failures remain unknown rather than manufacturing healthy progress', async () => {
    const f = fixture(); f.entries.set('ses_parent', row('ses_parent', undefined, 'D:/other'));
    await expect(readGoalRuntime(f.backend, 'ses_parent', 'goal_A')).rejects.toThrow('scope');
    const cyclic = fixture(); cyclic.entries.set('ses_child', row('ses_child', 'ses_grandchild'));
    await expect(readGoalRuntime(cyclic.backend, 'ses_parent', 'goal_A')).rejects.toThrow('cycle');
    const failed = fixture(); failed.messages.mockRejectedValue(new Error('offline'));
    await expect(readGoalRuntime(failed.backend, 'ses_parent', 'goal_A')).rejects.toThrow('offline');
});
test('large observation pages retry only bounded reads and keep the same owner', async () => {
    const f = fixture(); f.active.mockResolvedValue({} as never);
    f.messages.mockRejectedValueOnce(new BackendOperationError('invalid_response', 'V2 response bound'));
    await readGoalRuntime(f.backend, 'ses_parent', 'goal_A');
    expect(f.messages.mock.calls).toEqual([['ses_parent', { limit: 6, order: 'desc' }], ['ses_parent', { limit: 3, order: 'desc' }]]);
});
test('wire observations reject wrong Goal, wrong parent and duplicate child identities', () => {
    const base = { goalId: 'goal_A', observedAt: 100, available: true, parentRunning: false, children: [] };
    expect(() => parseGoalRuntime(base, 'goal_B', 'ses_parent')).toThrow();
    const child = { sessionId: 'ses_child', title: 'Task', tools: [] };
    expect(() => parseGoalRuntime({ ...base, children: [child, child] }, 'goal_A', 'ses_parent')).toThrow();
    expect(() => parseGoalRuntime({ ...base, parent: child }, 'goal_A', 'ses_parent')).toThrow();
});
