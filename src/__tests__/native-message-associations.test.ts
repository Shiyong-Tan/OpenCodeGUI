import { NativeMessageAssociations } from '../association/NativeMessageAssociations';
import { StagedMessageMatcher, type AssociationCandidate } from '../association/StagedMessageMatcher';
import { message } from '../transport/protocol/V2Codec';
import { projectHistory } from '../transport/protocol/V2HistoryProjection';

function fixture() {
    let now = 100;
    const record = (id: string, type: string, extra: Record<string, unknown> = {}) => message({ id, type, time: { created: ++now }, ...extra }, 'ses_parent');
    const user = (id: string, text: string) => record(id, 'user', { text });
    const assistant = (id: string, text: string, child?: string) => record(id, 'assistant', { finish: child ? 'tool-calls' : 'stop', time: { created: ++now, completed: now + 1 }, content: [
        { type: 'text', text }, ...(child ? [{ type: 'tool', id: 'call_' + child, name: 'subagent', state: { status: 'completed', input: {}, metadata: { sessionID: child, status: 'running' }, content: [] } }] : []),
    ] });
    const report = (id: string, childID: string, text: string) => record(id, 'synthetic', { text, metadata: { source: 'subagent', childID, state: 'completed' } });
    const rows = [user('msg_A', 'Pilot feasibility'), assistant('msg_a', 'Pilot computation is dispatched', 'ses_a'),
        user('msg_B', 'PDF Times typography'), assistant('msg_b', 'PDF font correction is dispatched', 'ses_b'),
        report('msg_report_a', 'ses_a', 'Confirmed pilot report'), assistant('msg_check_a', '', 'ses_other_a'),
        report('msg_report_b', 'ses_b', 'Confirmed PDF report'), assistant('msg_cross', 'PDF renderer has been reassigned', 'ses_c'),
        report('msg_report_c', 'ses_c', 'Inferred child report must not be trusted'), assistant('msg_final', 'The updated PDF is ready')];
    const matcher = new StagedMessageMatcher({ encode: async () => [[1, 0]] });
    const match = jest.spyOn(matcher, 'match').mockResolvedValue({ rootId: 'msg_B', stage: 'report', score: .97, gap: .12 });
    return { rows, user, assistant, report, match, resolver: new NativeMessageAssociations(matcher) };
}
test('cross-notification messages and their children have inferred rather than confirmed ownership', async () => {
    const f = fixture(), result = await f.resolver.resolve('ses_parent', f.rows);
    expect(result.roots.get('msg_cross')).toBe('msg_B');
    expect(result.roots.get('msg_report_c')).toBe('msg_B');
    expect(result.inferred.has('msg_cross')).toBe(true);
    expect(result.inferred.has('msg_report_c')).toBe(true);
    const contexts = f.match.mock.calls.at(-1)![1] as AssociationCandidate[];
    const b = contexts.find(c => c.rootId === 'msg_B')!;
    expect(b.assistant).toBe('PDF font correction is dispatched');
    expect(b.report).toBe('Confirmed PDF report');
    expect(JSON.stringify(contexts)).not.toContain('Inferred child report');
    expect(JSON.stringify(contexts)).not.toContain('PDF renderer has been reassigned');
});
test('abstention preserves the native message without a fabricated prompt parent', async () => {
    const f = fixture(); f.match.mockResolvedValue(undefined);
    const result = await f.resolver.resolve('ses_parent', f.rows);
    expect(result.unresolved.has('msg_cross')).toBe(true);
    const projected = projectHistory('ses_parent', f.rows, false, result);
    expect(projected.messages.find(m => m.info.id === 'msg_cross')?.info).toMatchObject({ association: 'unresolved', parentID: undefined });
    expect(projected.messages.find(m => m.info.id === 'msg_cross')?.parts[0].text).toBe('PDF renderer has been reassigned');
});
test('an unchanged transcript caches decisions while sessions and changed content remain isolated', async () => {
    const f = fixture();
    await f.resolver.resolve('ses_parent', f.rows); const count = f.match.mock.calls.length;
    await f.resolver.resolve('ses_parent', f.rows); expect(f.match).toHaveBeenCalledTimes(count);
    await expect(f.resolver.resolve('ses_other', f.rows)).rejects.toThrow('Mixed');
    const reload = fixture();
    expect([...(await reload.resolver.resolve('ses_parent', reload.rows)).roots]).toEqual([...(await f.resolver.resolve('ses_parent', f.rows)).roots]);
});
test('an old binding cannot publish a delayed semantic decision', async () => {
    const f = fixture(); let release!: () => void;
    let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});
    f.match.mockImplementation(async () => { entered(); await new Promise<void>(resolve => { release = resolve; }); return undefined; });
    const pending = f.resolver.resolve('ses_parent', f.rows.slice(0, 8));
    await ready; f.resolver.clear(); release();
    await expect(pending).rejects.toThrow('connection changed');
});
test('only an explicit append receipt collapses two user inputs', async () => {
    const f = fixture(), rows = [f.user('msg_root', 'Implement first requirement'), f.assistant('msg_first', 'Working on it'),
        f.user('msg_append', 'Also cover errors'), f.assistant('msg_appended_reply', 'Both requirements are covered')];
    const result = await f.resolver.resolve('ses_parent', rows, new Map([['msg_append', 'msg_root']]));
    expect(result.roots.get('msg_appended_reply')).toBe('msg_root');
    expect(f.match).not.toHaveBeenCalled();
});

test('partial text never establishes an inferred root or becomes a trusted anchor',async()=>{
    const f=fixture(),rows=f.rows.slice(0,8);
    delete (rows.at(-1)!.native.time as {completed?:number}).completed;
    const result=await f.resolver.resolve('ses_parent',rows);
    expect(result.unresolved.has('msg_cross')).toBe(true);
    expect(f.match).not.toHaveBeenCalled();
});
test('encoder failure abstains and a new explicit user input remains usable',async()=>{
    const f=fixture();f.match.mockRejectedValue(Error('model offline'));
    const rows=[...f.rows,f.user('msg_C','Separate new request'),f.assistant('msg_C_reply','Independent answer')];
    const result=await f.resolver.resolve('ses_parent',rows);
    expect(result.unresolved.has('msg_cross')).toBe(true);
    expect(result.roots.get('msg_C_reply')).toBe('msg_C');
    expect(result.inferred.has('msg_C_reply')).toBe(false);
});

test('a verified alert proves its own ancestry, not the next interleaved assistant owner',async()=>{
    const f=fixture(),original=f.report('msg_alert','ses_a','Inspect the pilot');
    const alert={...original,native:{...original.native,metadata:{source:'supervisor'}}};
    const matcher=new StagedMessageMatcher({encode:async()=>[[1,0]]});
    const match=jest.spyOn(matcher,'match').mockResolvedValue({rootId:'msg_B',stage:'assistant',score:.95,gap:.1});
    const receipt={schemaVersion:1 as const,integrationId:'a'.repeat(64),parentSessionId:'ses_parent',rootId:'msg_A',assistantId:'msg_a',callId:'call_ses_a',childSessionId:'ses_a',taskId:'task_A',attemptId:'attempt_A',alertId:'alert_A',messageId:'msg_alert'};
    const resolver=new NativeMessageAssociations(matcher,async()=>receipt);
    const rows=[...f.rows.slice(0,4),alert,f.assistant('msg_alert_reply','The PDF fonts are being rebuilt')];
    const result=await resolver.resolve('ses_parent',rows);
    expect(result.roots.get(alert.id)).toBe('msg_A');
    expect(result.roots.get('msg_alert_reply')).toBe('msg_B');
    expect(result.inferred.has('msg_alert_reply')).toBe(true);
    expect(match).toHaveBeenCalledTimes(1);
});
