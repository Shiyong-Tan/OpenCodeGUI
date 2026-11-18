import { GoalCommandController } from '../goal/GoalCommandController';
import { goalCommand, parseGoal } from '../goal/GoalProtocol';
import { V2GoalAdapter } from '../goal/V2GoalAdapter';
import { V2Transport } from '../transport/protocol/V2Transport';
const goal = { id: 'goal_A', objective: 'Finish tests', status: 'active', rounds: 1, maxRounds: 50, updatedAt: 10 };
function fixture(respond: (method: string, url: URL, body: Record<string, unknown>) => unknown = () => ({ output: goal })) {
    const calls: Array<{ method: string; url: URL; body: Record<string, unknown> }> = [];
    const fetcher = jest.fn(async (input: unknown, init?: RequestInit) => {
        const url = new URL(String(input)), body = JSON.parse(String(init?.body || '{}'));
        const method = String(init?.method); calls.push({ method, url, body });
        const value = url.pathname === '/api/command' ? { data: [{ name: 'goal' }] } : respond(method, url, body);
        if (value instanceof Response) return value;
        return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    const transport = new V2Transport({ baseUrl: 'http://127.0.0.1:42100', authorization: 'Basic test', directory: 'D:/fixture', isCurrent: () => true }, fetcher);
    return { adapter: new V2GoalAdapter(transport), calls };
}
test('Goal RPC uses selected location and exact owner; no version allowlist', async () => {
    const { adapter, calls } = fixture();
    expect(await adapter.read('ses_A')).toEqual({ supported: true, goal });
    expect(calls[0].url.pathname).toBe('/api/rpc/opencode.goal/get');
    expect(calls[0].url.searchParams.get('directory')).toBe('D:/fixture');
    expect(calls[0].body).toEqual({ input: { sessionID: 'ses_A' } });
    await adapter.command('ses_A', { kind: 'pause' }, goal.id);
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { name: 'goal', text: 'pause' } });
    expect(calls.at(-1)!.url.pathname).toBe('/api/session/ses_A/command');
});
test('Goal checks capability and never submits on unsupported, malformed or stale state', async () => {
    const { adapter, calls } = fixture(() => ({ output: goal }));
    await expect(adapter.command('ses_A', { kind: 'resume' })).rejects.toThrow('Goal changed');
    await expect(adapter.command('ses_A', { kind: 'pause' }, 'goal_old')).rejects.toThrow('Goal changed');
    expect(calls.every(c => !(c.method === 'POST' && c.url.pathname.endsWith('/command')))).toBe(true);
    const missing = fixture(() => new Response('', { status: 404 }));
    expect(await missing.adapter.read('ses_A')).toEqual({ supported: false, goal: null });
    const bad = fixture(() => ({ output: { ...goal, status: 'done' } }));
    await expect(bad.adapter.command('ses_A', { kind: 'set', objective: 'Work' })).rejects.toThrow('Invalid Goal');
});
test('ambiguous command is submitted once; never retry or fall back to a chat prompt', async () => {
    const { adapter, calls } = fixture((_m, url) => url.pathname.endsWith('/command') ? new Response('unavailable', { status: 500 }) : ({ output: goal }));
    await expect(adapter.command('ses_A', { kind: 'pause' })).rejects.toMatchObject({ reason: 'ambiguous' });
    expect(calls.filter(c => c.method === 'POST' && c.url.pathname.endsWith('/command'))).toHaveLength(1);
});
test('criteria form part of the server objective; reserved words, quotes and excessive input fail locally', () => {
    expect(goalCommand({ kind: 'set', objective: 'Build', criteria: 'Tests pass' })).toBe('Build\n\nAcceptance criteria:\nTests pass');
    for (const objective of ['', 'pause', 'RESUME', 'clear', '"pause"', 'a'.repeat(4001)]) expect(() => goalCommand({ kind: 'set', objective })).toThrow();
    expect(() => parseGoal({ ...goal, updatedAt: NaN })).toThrow();
});
test('commands single-flight per session, A and B isolated; reads do not change execution', async () => {
    let finish!: () => void;
    const command = jest.fn((id: string) => id === 'ses_A' ? new Promise<void>(r => finish = r) : Promise.resolve());
    const read = jest.fn(async () => ({ supported: true, goal: parseGoal(goal) }));
    const controller = new GoalCommandController({ command, read }), post = jest.fn();
    const first = controller.handle({ type: 'goalCommand', sessionId: 'ses_A', requestId: 'A', action: { kind: 'pause' } }, post);
    await controller.handle({ type: 'goalCommand', sessionId: 'ses_A', requestId: 'duplicate', action: { kind: 'pause' } }, post);
    await controller.handle({ type: 'goalCommand', sessionId: 'ses_B', requestId: 'B', action: { kind: 'pause' } }, post);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'ses_A', requestId: 'duplicate', error: expect.stringContaining('pending') }));
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'ses_B', requestId: 'B', goal }));
    finish(); await first; expect(command).toHaveBeenCalledTimes(2);
    await controller.handle({ type: 'goalRead', sessionId: 'ses_A', requestId: 'read' }, post);
    expect(command).toHaveBeenCalledTimes(2);
});

test('Goal reply reads keep explicit root ownership and acknowledge unchanged bodies without resending their text', async () => {
    const reply = { version: 'a'.repeat(64), closed: true, text: 'Full final', sessionId: 'ses_A', goalId: 'goal_A',
        rootId: 'msg_root', id: 'msg_final', parentId: 'msg_root', createdAt: 1000, observedAt: 2000, completedAt: 1500,
        precedingIds: ['msg_root', 'msg_final'] };
    const read = jest.fn(async () => ({ supported: true, goal: parseGoal(goal), reply }));
    const command = jest.fn(), controller = new GoalCommandController({ read, command }), post = jest.fn();
    await controller.handle({ type: 'goalRead', sessionId: 'ses_A', requestId: 'reply', goalId: 'goal_A', rootId: 'msg_root' }, post);
    expect(read).toHaveBeenCalledWith('ses_A', { goalId: 'goal_A', rootId: 'msg_root' });
    expect(post.mock.calls.at(-1)![0].reply.text).toBe('Full final');
    await controller.handle({ type: 'goalRead', sessionId: 'ses_A', requestId: 'same', goalId: 'goal_A', rootId: 'msg_root', replyVersion: reply.version }, post);
    expect(post.mock.calls.at(-1)![0]).toMatchObject({ requestId: 'same', reply: undefined, replyPending: false });
    expect(command).not.toHaveBeenCalled();
});


test('capability uses Goal RPC even when command catalog omits it; no session is created for a probe', async () => {
    const { adapter, calls } = fixture(() => ({ output: null }));
    expect(await adapter.read('')).toEqual({ supported: true, goal: null });
    expect(calls).toHaveLength(1); expect(calls[0].url.pathname).toBe('/api/rpc/opencode.goal/get');
    expect(calls[0].body).toEqual({ input: { sessionID: '' } });
    await expect(adapter.command('ses_A', { kind: 'set', objective: 'Work', expectedGoalId: 'old' })).rejects.toThrow('Goal changed');
});

test('Goal observation bounds candidate IDs and returns historic proof even without a current Goal', async () => {
    const goalHistory = [{ sessionId:'ses_A', id:'msg_resume', goalId:'goal_old', kind:'resume' as const }];
    const read = jest.fn(async () => ({ supported:true, goal:null, goalHistory })), post = jest.fn();
    const controller = new GoalCommandController({ read, command:jest.fn() });
    await controller.handle({ type:'goalRead', sessionId:'ses_A', requestId:'history', historyUserIds:[false,'bad',...Array.from({length:40},(_,i)=>'msg_'+i)] }, post);
    expect(read).toHaveBeenCalledWith('ses_A', undefined, Array.from({length:32},(_,i)=>'msg_'+(i+8)));
    expect(post.mock.calls[0][0].goalHistory).toEqual(goalHistory);
});
