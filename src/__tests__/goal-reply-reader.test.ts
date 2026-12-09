import { GoalReplyReader } from '../goal/GoalReply';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';
const session = 'ses_A', scope = { goalId: 'goal_A', rootId: 'msg_root' };
const root = { id: 'msg_root', type: 'synthetic', time: { created: 1000 }, metadata: { source: 'goal', goalID: 'goal_A' } };
const assistant = (id: string, text: string) => ({ id, type: 'assistant', time: { created: 2000 }, content: [{ type: 'text', text }] });
const receipt={schemaVersion:1 as const,integrationId:'a'.repeat(64),parentSessionId:session,rootId:'msg_root',assistantId:'msg_started',callId:'call_A',childSessionId:'ses_child',taskId:'task_A',attemptId:'attempt_A',alertId:'alert_A',messageId:'msg_alert'};
const idle = (id: string) => ({ id, type: 'idle', outcome: 'succeeded', time: { created: 3000 } });
function fixture(initial: unknown[]) {
    let records = initial, active: Record<string, string> = {};
    const backend = { sessions: {
        message: jest.fn(async () => message(root, session)),
        messages: jest.fn(async (_id: string, input: { cursor?: string; limit: number }) => {
            const ordered = [...records].reverse(), start = Number(input.cursor || 0), end = start + input.limit;
            return { items: ordered.slice(start, end).map(r => message(r, session)), ...(end < ordered.length ? { next: String(end) } : {}) };
        }),
    }, controls: { active: jest.fn(async () => active) } } as unknown as V2Backend;
    return { backend, reader: new GoalReplyReader(), records(value: unknown[]) { records = value; }, active(value: Record<string, string>) { active = value; } };
}

test('a completed Goal reads the real final answer beyond earlier idle and child-report boundaries', async () => {
    const text = '# Final report\n' + '完整正文 '.repeat(6000);
    const f = fixture([root, assistant('msg_wait', 'Waiting for the coder.'), idle('msg_idle1'),
        { id: 'msg_report', type: 'synthetic', time: { created: 4000 }, metadata: { source: 'subagent' } },
        assistant('msg_progress', 'Reviewing the returned evidence.'), assistant('msg_final', text), idle('msg_idle2')]);
    const reply = await f.reader.read(f.backend, session, scope);
    expect(reply).toMatchObject({ id: 'msg_final', text, closed: true, goalId: 'goal_A', rootId: 'msg_root' });
    expect(reply!.text.length).toBeGreaterThan(12288);
    expect(reply!.precedingIds).toContain('msg_wait');
});

test('authenticated exceptions retain Goal ownership across unrelated prompts, while forged/foreign proofs are excluded',async()=>{
    const records=[root,assistant('msg_wait','Waiting'),idle('msg_wait_idle'),{id:'msg_B',type:'user',text:'B',time:{created:4000}},assistant('msg_B_reply','B reply'),
        {id:'msg_alert',type:'synthetic',time:{created:5000},metadata:{source:'supervisor'}},assistant('msg_check','Inspecting original Goal'),idle('msg_checked')];
    const f=fixture(records);
    expect(await new GoalReplyReader(async()=>receipt).read(f.backend,session,scope)).toMatchObject({id:'msg_check',text:'Inspecting original Goal',parentId:'msg_alert'});
    expect(await new GoalReplyReader(async()=>({...receipt,rootId:'msg_B'})).read(f.backend,session,scope)).toBeUndefined();
    expect(await new GoalReplyReader().read(f.backend,session,scope)).toBeUndefined();
});

test('clearing a Goal reader during receipt authentication cannot restore the old observation owner',async()=>{
    const f=fixture([root,{id:'msg_alert',type:'synthetic',time:{created:5000},metadata:{source:'supervisor'}},assistant('msg_check','Checking')]);
    let resolve!:(value:typeof receipt)=>void;const lookup=new Promise<typeof receipt>(r=>resolve=r),reader=new GoalReplyReader(()=>lookup);
    const read=reader.read(f.backend,session,scope);
    for(let i=0;i<20;i++)await Promise.resolve();reader.clear();resolve(receipt);
    await expect(read).rejects.toThrow('binding changed');expect(reader.owns(session)).toBe(false);
});

test('new temporary text replaces the prior round and full final text replaces a partial without concatenation', async () => {
    const initial = [root, assistant('msg_wait', 'Waiting.'), idle('msg_idle1')];
    const report = { id: 'msg_report', type: 'synthetic', time: { created: 4000 }, metadata: { source: 'subagent' } };
    const f = fixture(initial);
    expect((await f.reader.read(f.backend, session, scope))!.text).toBe('Waiting.');
    f.records([...initial, report, assistant('msg_next', 'Reviewing')]); f.active({ ses_A: 'running' });
    expect(await f.reader.read(f.backend, session, scope)).toMatchObject({ text: 'Reviewing', closed: false });
    f.records([...initial, report, assistant('msg_next', 'Reviewing the complete evidence.'), idle('msg_idle2')]); f.active({});
    expect(await f.reader.read(f.backend, session, scope)).toMatchObject({ text: 'Reviewing the complete evidence.', closed: true });
});

test('foreign Goal roots, unrelated user messages and lost cursor continuity cannot supply a Goal answer', async () => {
    const f = fixture([root, assistant('msg_answer', 'Correct')]);
    await expect(f.reader.read(f.backend, session, { ...scope, goalId: 'goal_other' })).rejects.toThrow(/identity/);
    await f.reader.read(f.backend, session, scope);
    f.records([root, assistant('msg_answer', 'Correct'), { id: 'msg_user', type: 'user', text: 'Unrelated prompt', time: { created: 4000 } }, assistant('msg_unrelated', 'Unrelated answer')]);
    expect(await f.reader.read(f.backend, session, scope)).toBeUndefined();
    f.records([assistant('msg_lost', 'An isolated record')]);
    await expect(f.reader.read(f.backend, session, scope)).rejects.toThrow(/continuity/);
});

test('only verified Goal scopes request throttled post-final refreshes, while execution boundaries are immediate', async () => {
    const f = fixture([root, assistant('msg_answer', 'Progress')]);
    const e = { id: 'evt_one', type: 'session.text.delta', category: 'text' as const, sessionId: session, payload: {} };
    expect(f.reader.shouldRefresh(e, 1000)).toBe(false);
    await f.reader.read(f.backend, session, scope);
    expect(f.reader.shouldRefresh(e, 1000)).toBe(true); expect(f.reader.shouldRefresh(e, 1500)).toBe(false);
    expect(f.reader.shouldRefresh({ ...e, category: 'execution', type: 'session.execution.succeeded' }, 1501)).toBe(true);
    expect(f.reader.shouldRefresh({ ...e, sessionId: 'ses_B' }, 3000)).toBe(false);
    f.reader.clear(); expect(f.reader.shouldRefresh(e, 4000)).toBe(false);
});

test('only verified Goal scopes request throttled post-final refreshes, while execution boundaries are immediate', async () => {
    const f = fixture([root, assistant('msg_answer', 'Progress')]);
    const e = { id: 'evt_one', type: 'session.text.delta', category: 'text' as const, sessionId: session, payload: {} };
    expect(f.reader.shouldRefresh(e, 1000)).toBe(false);
    await f.reader.read(f.backend, session, scope);
    expect(f.reader.shouldRefresh(e, 1000)).toBe(true); expect(f.reader.shouldRefresh(e, 1500)).toBe(false);
    expect(f.reader.shouldRefresh({ ...e, category: 'execution', type: 'session.execution.succeeded' }, 1501)).toBe(true);
    expect(f.reader.shouldRefresh({ ...e, sessionId: 'ses_B' }, 3000)).toBe(false);
    f.reader.clear(); expect(f.reader.shouldRefresh(e, 4000)).toBe(false);
});
