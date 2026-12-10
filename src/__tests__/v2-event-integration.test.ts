import { V2EventIntegration, nativeToolFragment, type NativeEventOwner } from '../transport/protocol/V2EventIntegration';
import { decodeV2Event } from '../transport/protocol/V2EventAdapter';
import type { V2Backend } from '../transport/protocol/V2Backend';
import { extractFilesFromToolPart } from '../changes/FileChangeExtractor';

const event = (id: string, type: string, data: Record<string, unknown> = {}) => decodeV2Event({ id: `evt_${id}`, type, data: { sessionID: 'ses_A', ...data } });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test('native patch completion carries file diffs into the existing change extractor', () => {
    const started = nativeToolFragment(event('patch-start', 'session.tool.input.started', { assistantMessageID: 'msg_A', id: 'call_patch', name: 'patch' }), undefined)!;
    const completed = nativeToolFragment(event('patch-done', 'session.tool.success', { assistantMessageID: 'msg_A', id: 'call_patch',
        content: [], metadata: { files: [{ file: 'src/a.ts', status: 'modified', patch: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new' }] } }), started)!;
    expect(completed.sessionID).toBe('ses_A'); expect(completed.messageID).toBe('msg_A');
    expect(extractFilesFromToolPart(completed)).toEqual([expect.objectContaining({ filePath: 'src/a.ts', type: 'update', patch: expect.stringContaining('+new') })]);
});
function harness() {
    let current = true;
    const owner: NativeEventOwner = { isCurrent: () => current, accepts: () => true, session: jest.fn(), step: jest.fn(), text: jest.fn(), tool: jest.fn(),
        delivered: jest.fn(async () => undefined), reconcile: jest.fn(async () => undefined), interaction: jest.fn(), failure: jest.fn() };
    const sessionInfo = jest.fn(async (id: string) => ({ id, directory: '/fixture' }));
    return { bridge: new V2EventIntegration({ sessionInfo } as unknown as V2Backend, owner), owner, sessionInfo, replace: () => { current = false; } };
}
test('execution completion reconciles while provider streamed/step ended never finalize the turn', async () => {
    const f = harness();
    f.bridge.receive(event('one', 'session.step.streamed', { assistantMessageID: 'msg_A' }));
    f.bridge.receive(event('two', 'session.step.ended', { assistantMessageID: 'msg_A' }));
    await flush(); expect(f.owner.reconcile).not.toHaveBeenCalled();
    f.bridge.receive(event('three', 'session.execution.succeeded')); await flush();
    expect(f.owner.reconcile).toHaveBeenCalledWith('ses_A', expect.objectContaining({ type: 'session.execution.succeeded' }));
});

test('native revert and compaction invalidate read proofs even without an admitted foreground turn', async () => {
    const f=harness(),invalidate=jest.fn();
    const bridge=new V2EventIntegration({invalidateTranscript:invalidate} as unknown as V2Backend,{...f.owner,accepts:()=>false});
    bridge.receive(event('compact','session.compaction.started'));bridge.receive(event('revert','session.revert.committed'));
    await flush();expect(invalidate.mock.calls).toEqual([['ses_A'],['ses_A']]);
});
test('duplicate live text IDs cannot append the same delta twice', async () => {
    const f = harness(), value = event('one', 'session.text.delta', { assistantMessageID: 'msg_A', ordinal: 0, delta: 'Hello' });
    f.bridge.receive(value); f.bridge.receive(value); await flush();
    expect(f.owner.text).toHaveBeenCalledTimes(1);
});
test('service replacement discards queued old events', async () => {
    const f = harness(); f.bridge.receive(event('one', 'session.execution.succeeded')); f.replace(); await flush();
    expect(f.owner.reconcile).not.toHaveBeenCalled();
});

test('a sealed turn can notify a read-only Goal refresh without admitting its late events to the old turn', async () => {
    const f = harness(); f.owner.accepts = () => false; f.owner.unowned = jest.fn();
    const next = event('goal-next', 'session.text.delta', { assistantMessageID: 'msg_next', ordinal: 0, delta: 'New Goal progress' });
    f.bridge.receive(next); await flush();
    expect(f.owner.unowned).toHaveBeenCalledWith(next); expect(f.owner.text).not.toHaveBeenCalled(); expect(f.owner.reconcile).not.toHaveBeenCalled();
});
test('different sessions make independent progress while one boundary read waits', async () => {
    const f = harness(); let release!: () => void;
    (f.owner.delivered as jest.Mock).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    f.bridge.receive(event('one', 'session.inbox.delivered', { inboxID: 'msg_user' }));
    f.bridge.receive(event('two', 'session.text.delta', { sessionID: 'ses_B', assistantMessageID: 'msg_B', ordinal: 0, delta: 'B' }));
    await flush(); expect(f.owner.text).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'ses_B' })); release(); await flush();
});
test('per-call tool fragments never reopen terminal state or overwrite a different call', () => {
    const started = event('one', 'session.tool.input.started', { assistantMessageID: 'msg_A', id: 'call_A', name: 'shell' });
    const first = nativeToolFragment(started, undefined)!;
    const done = nativeToolFragment(event('two', 'session.tool.success', { assistantMessageID: 'msg_A', id: 'call_A', content: [{ type: 'text', text: 'Done' }] }), first)!;
    expect(done).toMatchObject({ callID: 'call_A', state: { status: 'completed', output: 'Done' } });
    expect(nativeToolFragment(started, done)).toBeUndefined();
});

test('native process metrics remain on the original tool fragment across progress', () => {
    const first = nativeToolFragment(event('metrics-start', 'session.tool.input.started', {
        assistantMessageID: 'msg_A', id: 'call_wait', name: 'supervisor_process_wait' }), undefined)!;
    const running = nativeToolFragment(event('metrics-call', 'session.tool.called', {
        assistantMessageID: 'msg_A', id: 'call_wait', input: { executionId: 'exec_A' } }), first)!;
    const progress = nativeToolFragment(event('metrics-progress', 'session.tool.progress', {
        assistantMessageID: 'msg_A', id: 'call_wait', metadata: { title: 'Elapsed 8m 32s · CPU 95.0%' } }), running)!;
    expect(progress).toMatchObject({ sessionID: 'ses_A', messageID: 'msg_A', callID: 'call_wait',
        state: { status: 'running', input: { executionId: 'exec_A' }, metadata: { title: 'Elapsed 8m 32s · CPU 95.0%' } } });
});


test('parent tool registration completes before later events of that parent are delivered', async () => {
    const f = harness(); let release!: () => void;
    (f.owner.tool as jest.Mock).mockImplementation(() => new Promise<void>(r => { release = r; }));
    f.bridge.receive(event('register', 'session.tool.called', { assistantMessageID: 'msg_A', id: 'call_A', input: { sessionID: 'ses_child' } }));
    f.bridge.receive(event('after-register', 'session.text.delta', { assistantMessageID: 'msg_A', ordinal: 0, delta: 'next' }));
    await flush(); expect(f.owner.text).not.toHaveBeenCalled();
    release(); await flush(); expect(f.owner.text).toHaveBeenCalledTimes(1);
});
