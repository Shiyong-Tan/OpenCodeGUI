import { stripReplyMetadata } from '../association/ReplyMetadata';
jest.mock('vscode', () => ({
    workspace: { workspaceFolders: [{ uri: { fsPath: '/fixture' } }], getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
    window: { createOutputChannel: () => ({ appendLine() {}, append() {}, dispose() {} }) },
    Uri: { file: (path: string) => ({ toString: () => `file://${path}` }) },
}), { virtual: true });
import { OpenCodeClient } from '../OpenCodeClient';
import { decodeV2Event } from '../transport/protocol/V2EventAdapter';
import { projectHistory } from '../transport/protocol/V2HistoryProjection';
import { message } from '../transport/protocol/V2Codec';
import { PermissionReviewService } from '../permissions/PermissionReviewService';

test.each(['answer', 'reject'] as const)('child question omitted by location list recovers and routes %s to its owner', async response => {
    const { client, native } = harness();
    client.getServerConn = jest.fn(async () => ({ baseUrl: 'http://127.0.0.1:42000' }));
    native.controls.active.mockResolvedValue({ ses_child: 'running' });
    (native.sessions as any).getSession = jest.fn(async (id: string) => ({ id, parentId: id === 'ses_child' ? 'ses_parent' : undefined }));
    (native as any).sessionInfo = jest.fn(async (id: string) => ({ id, directory: '/fixture', parentID: id === 'ses_child' ? 'ses_parent' : undefined }));
    let pending = true;
    const form = { id: 'frm_child', sessionId: 'ses_child', title: 'Choose', fields: [{ key: 'choice', type: 'string', required: true }], native: {} };
    const interactions = { forms: jest.fn(async (id?: string) => pending && id === 'ses_child' ? [form] : []),
        replyForm: jest.fn(async () => { pending = false; }), cancelForm: jest.fn(async () => { pending = false; }) };
    (native as any).interactions = interactions;
    const service = () => new PermissionReviewService(id => client.connectRequestReview(id), 'question');
    const first = (await service().snapshot('ses_parent')).requests[0];
    expect(first).toMatchObject({ sessionId: 'ses_child', requestId: 'frm_child', state: 'pending', nativeForm: form });
    const reloaded = service(), card = (await reloaded.snapshot('ses_parent')).requests[0];
    expect(card.reviewToken).not.toBe('');
    await reloaded.respond({ ...card, response, answers: { choice: 'Continue' } });
    if (response === 'answer') expect(interactions.replyForm).toHaveBeenCalledWith('ses_child', 'frm_child', { choice: 'Continue' });
    else expect(interactions.cancelForm).toHaveBeenCalledWith('ses_child', 'frm_child', 'User rejected this question.');
    expect((await service().snapshot('ses_parent')).requests).toEqual([]);
    await expect(service().respond({ ...first, response, answers: { choice: 'Continue' } })).rejects.toThrow(/expired|belongs/);
    expect(interactions.replyForm.mock.calls.length + interactions.cancelForm.mock.calls.length).toBe(1);
});

function harness() {
    const client = new OpenCodeClient() as any;
    const native = { sessions: { admit: jest.fn(async (sessionId: string, value: any) => ({ sessionId, id: value.id, delivery: value.delivery })),
        interrupt: jest.fn(async () => ({ interrupted: true })), createSession: jest.fn(async () => ({ id: 'ses_new' })) },
        controls: { selectModel: jest.fn(async () => undefined), selectAgent: jest.fn(async () => undefined), active: jest.fn(async () => ({})),
            models: jest.fn(async () => [{ ref: { id: 'model', providerID: 'provider' }, name: 'Model', enabled: true, variants: ['high'], contextLimit: 1000 }]) },
        transport: { connection: { directory: '/fixture' } },
        history: jest.fn(async () => []), sessionInfo: jest.fn(async (id: string) => ({ id, title: 'Fixture' })) };
    client.protocolBinding = { native, identity: { family: 'v2', version: '2.99.0' }, generation: 7, isCurrent: () => true };
    client.ensureServer = jest.fn(async () => undefined);
    client.requestJson = jest.fn(async () => { throw new Error('Unexpected V1 request'); });
    client.repairFailedCompaction = jest.fn(async () => { throw new Error('Unexpected V1 compaction repair'); });
    return { client, native };
}

function upgradeFixture(){
    const f=harness(),state={assistantMsgId:'msg_stage',pendingUserLocalKey:'local_A',assistantMessageIds:new Set(['msg_stage','msg_final'])};
    f.client.turnStateBySession.set('ses_A',state);f.client.currentTurnUserMsgIdBySession.set('ses_A','msg_user');f.client.gitUndoAvailable=false;
    const frame={messages:[{info:{id:'msg_stage',role:'assistant',parentID:'msg_user'},parts:[]},
        {info:{id:'msg_final',role:'assistant',parentID:'msg_user',finish:'stop'},parts:[]}]};
    const window=jest.fn(async()=>frame);(f.native as any).executionProjection=window;
    f.client.exportSessionRecent=jest.fn(async()=>frame);f.client.exportSession=jest.fn(async()=>frame);
    return {...f,state,frame,window};
}

test('native final ID upgrades use the exact current execution window, never a recent/full export',async()=>{
    const f=upgradeFixture();const result=await f.client.resolveUserMessageUpgrade('ses_A');
    expect(result).toMatchObject({status:'ok',localKey:'local_A',userMsgId:'msg_user',assistantMsgId:'msg_final'});
    expect(f.window).toHaveBeenCalledWith('ses_A','msg_user','msg_stage');
    expect(f.client.exportSessionRecent).not.toHaveBeenCalled();expect(f.client.exportSession).not.toHaveBeenCalled();
});

test('native completion recovery also uses the current execution window instead of a full projection',async()=>{
    const f=upgradeFixture();(f.native as any).projection=jest.fn();
    f.client.handleClassifiedServerEvent=jest.fn();f.client.markTurnFinal=jest.fn();f.client.resolveTurnFinal=jest.fn();
    await f.client.reconcileNativeExecution('ses_A');
    expect(f.window).toHaveBeenCalledWith('ses_A','msg_user');expect((f.native as any).projection).not.toHaveBeenCalled();
    expect(f.client.resolveTurnFinal).toHaveBeenCalledWith('ses_A','native-execution-ended');
});

test('native ID upgrade cannot adopt a foreign prompt or retry an unrelated export',async()=>{
    const f=upgradeFixture();f.frame.messages[0].info.parentID='msg_other';
    expect(await f.client.resolveUserMessageUpgrade('ses_A')).toMatchObject({status:'pending',reason:'stale-parent-mismatch'});
    expect(f.client.exportSession).not.toHaveBeenCalled();
});

test('superseded ID upgrade leaves the next turn intact',async()=>{
    const f=upgradeFixture(),next={assistantMsgId:'msg_next'};
    f.window.mockImplementationOnce(async()=>{f.client.turnStateBySession.set('ses_A',next);return f.frame;});
    expect(await f.client.resolveUserMessageUpgrade('ses_A')).toMatchObject({status:'pending',reason:'stale-upgrade-binding'});
    expect(next).toEqual({assistantMsgId:'msg_next'});
});

test('native ID upgrades choose the latest completed answer using projected info timestamps',async()=>{
    const f=upgradeFixture();f.frame.messages.unshift({info:{id:'msg_earlier',role:'assistant',parentID:'msg_user',finish:'stop'},parts:[]});
    Object.assign(f.frame.messages[0].info,{time:{created:1,completed:2}});
    Object.assign(f.frame.messages.at(-1)!.info,{time:{created:3,completed:4}});
    expect(await f.client.resolveUserMessageUpgrade('ses_A')).toMatchObject({status:'ok',assistantMsgId:'msg_final',chosenTimeCompleted:4});
});

test('a connection replacement invalidates a pending ID upgrade',async()=>{
    const f=upgradeFixture();
    f.window.mockImplementationOnce(async()=>{f.client.protocolBinding={...f.client.protocolBinding,generation:8};return f.frame;});
    expect(await f.client.resolveUserMessageUpgrade('ses_A')).toMatchObject({status:'pending',reason:'stale-upgrade-binding'});
});

test('V1 ID upgrade retains its existing recent-export path',async()=>{
    const f=upgradeFixture();f.client.protocolBinding=undefined;
    expect(await f.client.resolveUserMessageUpgrade('ses_A')).toMatchObject({status:'ok',assistantMsgId:'msg_final'});
    expect(f.client.exportSessionRecent).toHaveBeenCalledWith('ses_A',120);expect(f.window).not.toHaveBeenCalled();
});

test('native resolve recovery uses execution reconciliation instead of the V1 finish scan', async () => {
    const { client } = harness();
    client.reconcileNativeExecution = jest.fn(async () => undefined);
    client.resyncLimited = jest.fn();
    await client.resyncForChatResolve('ses_A');
    expect(client.reconcileNativeExecution).toHaveBeenCalledWith('ses_A');
    expect(client.resyncLimited).not.toHaveBeenCalled();
});

test('native recovery rejects explicit foreign ancestry even within the old two-second fallback window',async()=>{
    const {client,native}=harness(),started=10000;
    client.setCurrentTurnUserMsgId('ses_A','msg_current');client.currentTurnStartedAtBySession.set('ses_A',started);
    expect(client.shouldReplayResyncMessage('ses_A',{id:'msg_foreign',role:'assistant',parentID:'msg_old_report',time:{created:started-1}})).toBe(false);
    expect(client.shouldReplayResyncMessage('ses_A',{id:'msg_unknown',role:'assistant',time:{created:started}})).toBe(false);
    expect(client.shouldReplayResyncMessage('ses_A',{id:'msg_current_reply',role:'assistant',parentID:'msg_current',time:{created:started}})).toBe(true);
    client.turnStateBySession.set('ses_A',{assistantMessageIds:new Set(),turnMessageIds:new Set()});
    (native as any).projection=jest.fn(async()=>({active:false,outcome:'succeeded',messages:[
        {info:{id:'msg_foreign',role:'assistant',parentID:'msg_old_report',time:{created:started-1},finish:'stop'},parts:[]},
        {info:{id:'msg_current_reply',role:'assistant',parentID:'msg_current',time:{created:started},finish:'stop'},parts:[]},
    ]}));
    client.handleClassifiedServerEvent=jest.fn();client.markTurnFinal=jest.fn();client.resolveTurnFinal=jest.fn();
    await client.reconcileNativeExecution('ses_A');
    expect(client.handleClassifiedServerEvent.mock.calls.every(([,payload]:any[])=>payload.info?.id!=='msg_foreign')).toBe(true);
    expect(client.markTurnFinal).toHaveBeenCalledWith('ses_A','msg_current_reply','sse');
});

test('native content and file events retain their emitting prompt identity across delayed listeners',()=>{
    const {client}=harness();client.setCurrentTurnUserMsgId('ses_A','msg_A');
    const received:any[]=[];client.addChatEventListener((event:any)=>received.push(event));
    client.emitChatEvents([{type:'text',sessionId:'ses_A',assistantMsgId:'msg_replyA',text:'A'},
        {type:'files',sessionId:'ses_A',files:[]}]);
    client.setCurrentTurnUserMsgId('ses_A','msg_B');
    expect(received.map(e=>e.foregroundUserMsgId)).toEqual(['msg_A','msg_A']);
    client.emitChatEvents([{...received[0]}]);expect(received[2].foregroundUserMsgId).toBe('msg_A');
});

test('live text and repeated mixed-content history replay append each text part exactly once', () => {
    const { client } = harness();
    client.setCurrentTurnUserMsgId('ses_A', 'msg_user');
    client.acceptNativeStep(decodeV2Event({ id: 'evt_step', type: 'session.step.started',
        data: { sessionID: 'ses_A', assistantMessageID: 'msg_answer', started: Date.now() } }));
    const emit = (id: string, type: string, more: object) => client.acceptNativeText(decodeV2Event({ id, type,
        data: { sessionID: 'ses_A', assistantMessageID: 'msg_answer', ordinal: 0, ...more } }));
    emit('evt_delta', 'session.text.delta', { delta: 'Same' });
    emit('evt_ended', 'session.text.ended', { text: 'Same' });
    const projected = projectHistory('ses_A', [message({ id: 'msg_answer', type: 'assistant', time: { created: Date.now() },
        content: [{ type: 'reasoning', text: '' }, { type: 'text', text: 'Same' }, { type: 'text', text: 'Same' }] }, 'ses_A')], true);
    for (let i = 0; i < 2; i++) for (const part of projected.messages[0].parts)
        client.handleClassifiedServerEvent('message.part.updated', { part }, 'sse', 0);
    expect(client.getAssistantText('msg_answer')).toBe('SameSame');
});

test('native child final recovers its own user anchor without finalizing the parent or sibling', async () => {
    const { client, native } = harness();
    client.registerSubagentSession('ses_child', 'ses_parent');
    client.setCurrentTurnUserMsgId('ses_parent', 'msg_parent');
    client.setCurrentTurnUserMsgId('ses_sibling', 'msg_sibling');
    (native as any).projection = jest.fn(async () => ({ messages: [
        { info: { id: 'msg_child_user', role: 'user' }, parts: [] },
        { info: { id: 'msg_old', role: 'assistant', parentID: 'msg_old_user', finish: 'stop' }, parts: [] },
        { info: { id: 'msg_child_answer', sessionID: 'ses_child', role: 'assistant', parentID: 'msg_child_user',
            finish: 'stop', time: { created: 10, completed: 11 } }, parts: [] },
    ], controls: [], outcome: 'succeeded', active: false }));
    const dispatch = jest.spyOn(client, 'handleClassifiedServerEvent');
    client.emitChatEvents = jest.fn(); client.resolveTurnFinal = jest.fn();
    await client.reconcileNativeExecution('ses_child');
    expect(client.currentTurnUserMsgIdBySession.get('ses_child')).toBe('msg_child_user');
    expect(client.currentTurnUserMsgIdBySession.get('ses_parent')).toBe('msg_parent');
    expect(client.currentTurnUserMsgIdBySession.get('ses_sibling')).toBe('msg_sibling');
    expect(dispatch.mock.calls.some(([type, payload]: any[]) =>
        type === 'message.updated' && payload.info.id === 'msg_child_answer' && payload.info.finish === 'stop')).toBe(true);
    expect(dispatch.mock.calls.some(([, payload]: any[]) => payload.info?.id === 'msg_old')).toBe(false);
    expect(client.emitChatEvents.mock.calls.flatMap(([events]: any[]) => events)).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'assistantMessageMeta', sessionId: 'ses_child',
            assistantMsgId: 'msg_child_answer', completedAt: 11, parentSessionId: 'ses_parent' }),
    ]));
    expect(client.resolveTurnFinal).not.toHaveBeenCalled();
});

test('detaching a child while its native history read is pending cannot restore its anchor or final', async () => {
    const { client, native } = harness();
    client.registerSubagentSession('ses_child', 'ses_parent');
    (native as any).projection = jest.fn(async () => {
        client.clearSubagentSession('ses_child');
        return { messages: [{ info: { id: 'msg_child_user', role: 'user' }, parts: [] }], controls: [], active: false };
    });
    client.handleClassifiedServerEvent = jest.fn();
    await client.reconcileNativeExecution('ses_child');
    expect(client.currentTurnUserMsgIdBySession.has('ses_child')).toBe(false);
    expect(client.handleClassifiedServerEvent).not.toHaveBeenCalled();
});

test('switch-back reconciles registered completed children once without scanning descendants or touching another parent', async () => {
    const { client, native } = harness();
    client.registerSubagentSession('ses_child', 'ses_parent');
    client.registerSubagentSession('ses_live', 'ses_parent');
    client.registerSubagentSession('ses_other', 'ses_other_parent');
    (native.sessions as any).getSession = jest.fn(async (id: string) => ({ id, parentId: 'ses_parent', native: { outcome: id === 'ses_child' ? 'succeeded' : undefined } }));
    (native as any).projection = jest.fn(async () => ({ messages: [
        { info: { id: 'msg_user', role: 'user' }, parts: [] },
        { info: { id: 'msg_answer', sessionID: 'ses_child', role: 'assistant', parentID: 'msg_user', finish: 'stop', time: { created: 10, completed: 11 } }, parts: [] },
    ], outcome: 'succeeded', active: false }));
    client.emitChatEvents = jest.fn(); client.resolveTurnFinal = jest.fn();
    await client.refreshRegisteredChildCompletions('ses_parent');
    await client.refreshRegisteredChildCompletions('ses_parent');
    const terminal = client.emitChatEvents.mock.calls.flatMap(([events]: any[]) => events).filter((event: any) => event.type === 'subagentTerminated');
    expect(terminal).toEqual([expect.objectContaining({ sessionId: 'ses_child', parentSessionId: 'ses_parent', subagentOutcome: 'done' })]);
    expect((native.sessions as any).getSession).not.toHaveBeenCalledWith('ses_other');
    expect((native as any).projection.mock.calls.every(([id]: string[]) => id === 'ses_child')).toBe(true);
    expect(client.resolveTurnFinal).not.toHaveBeenCalled();
});

test('detached or foreign child identities cannot be completed by a late selection query', async () => {
    const { client, native } = harness();
    client.registerSubagentSession('ses_child', 'ses_parent');
    (native.sessions as any).getSession = jest.fn(async () => {
        client.clearSubagentSession('ses_child');
        return { id: 'ses_child', parentId: 'ses_parent', native: { outcome: 'succeeded' } };
    });
    (native as any).projection = jest.fn();
    await client.refreshRegisteredChildCompletions('ses_parent');
    expect((native as any).projection).not.toHaveBeenCalled();
});

test('native delivered append owns the next step instead of retaining the legacy append root', async () => {
    const { client, native } = harness();
    client.turnStateBySession.set('ses_A', { turnMessageIds: new Set(), assistantMessageIds: new Set() });
    client.setCurrentTurnUserMsgId('ses_A', 'msg_root');
    client.appendTurnStateBySession.set('ses_A', { rootUserMsgId: 'msg_root', pending: [
        { clientMessageId: 'client_append', serverMsgId: 'msg_append', text: 'Pause and report' }],
        appendUserMsgIds: new Set(['msg_append']), emittedAppendUserMsgIds: new Set() });
    (native.sessions as any).message = jest.fn(async () => ({ id: 'msg_append', kind: 'user', createdAt: Date.now(), native: { text: 'Pause and report' } }));
    client.emitChatEvents = jest.fn();
    await client.acceptNativeDelivered('ses_A', 'msg_append');
    expect(client.currentTurnUserMsgIdBySession.get('ses_A')).toBe('msg_append');
    const dispatch = jest.spyOn(client, 'handleClassifiedServerEvent');
    client.acceptNativeStep(decodeV2Event({ id: 'evt_next', type: 'session.step.started',
        data: { sessionID: 'ses_A', assistantMessageID: 'msg_reply', started: Date.now() } }));
    expect(dispatch).toHaveBeenCalledWith('message.updated', { info: expect.objectContaining({ parentID: 'msg_append' }) }, 'sse', 0);
});

test('native child interruption emits one cancellation transition without resolving its parent', async () => {
    const { client, native } = harness();
    client.registerSubagentSession('ses_child', 'ses_parent');
    (native as any).projection = jest.fn(async () => ({ messages: [
        { info: { id: 'msg_child_user', role: 'user' }, parts: [] },
        { info: { id: 'msg_child_answer', sessionID: 'ses_child', role: 'assistant', parentID: 'msg_child_user',
            error: { name: 'MessageAbortedError' }, time: { created: 1, completed: 2 } }, parts: [] },
    ], controls: [], outcome: 'interrupted', active: false }));
    client.handleClassifiedServerEvent = jest.fn(); client.emitChatEvents = jest.fn(); client.resolveTurnFinal = jest.fn();
    await client.reconcileNativeExecution('ses_child'); await client.reconcileNativeExecution('ses_child');
    expect(client.emitChatEvents).toHaveBeenCalledTimes(1);
    expect(client.emitChatEvents).toHaveBeenCalledWith([expect.objectContaining({ type: 'subagentTerminated',
        sessionId: 'ses_child', parentSessionId: 'ses_parent', subagentOutcome: 'cancelled' })]);
    expect(client.resolveTurnFinal).not.toHaveBeenCalled();
});

test.each(['todowrite', 'supervisor_todo_read', 'supervisor_todo_write'])('%s reuses todo cards, including explicit clearing', tool => {
    const { client } = harness(); client.emitChatEvents = jest.fn();
    client.handleClassifiedServerEvent('message.part.updated', { part: { id: 'part_todo', type: 'tool',
        sessionID: 'ses_A', messageID: 'msg_A', callID: 'call_todo', tool,
        state: { status: 'completed', metadata: { todos: [] } } } }, 'sse', 0);
    expect(client.emitChatEvents.mock.calls.flatMap(([events]: any[]) => events)).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'todoUpdate', sessionId: 'ses_A', todos: [] }),
    ]));
});
test('native chat selects the requested role/model then admits exactly one durable prompt', async () => {
    const { client, native } = harness();
    client.turnStateBySession.set('ses_A', { pendingUserLocalKey: 'local-A', turnMessageIds: new Set(), assistantMessageIds: new Set() });
    client.waitForTurnCompletionFinal = jest.fn(async () => 'sse');
    client.handleClassifiedServerEvent = jest.fn();
    await client.chat('Fixture', { sessionId: 'ses_A', model: 'provider/model', variant: 'high', mode: 'researcher' });
    expect(native.controls.selectModel).toHaveBeenCalledWith('ses_A', { providerID: 'provider', id: 'model', variant: 'high' });
    expect(native.controls.selectAgent).toHaveBeenCalledWith('ses_A', 'researcher');
    expect(native.sessions.admit).toHaveBeenCalledTimes(1);
    const admitted = native.sessions.admit.mock.calls[0][1];
    expect(admitted).toMatchObject({ delivery: 'steer', metadata: { ocUiTask: {version:1,sessionId:'ses_A',taskId:admitted.id} } }); expect(admitted.id).toMatch(/^msg_/);
    expect(stripReplyMetadata(admitted.text)).toBe('Fixture');
    expect(client.currentTurnUserMsgIdBySession.get('ses_A')).toBe(admitted.id);
    expect(client.requestJson).not.toHaveBeenCalled(); expect(client.repairFailedCompaction).not.toHaveBeenCalled();
});

test('native question review remains scoped to the bound workspace when a tool changes cwd', async () => {
    const { client } = harness();
    client.lastCwdBySession.set('ses_A', '/fixture/analysis');
    client.getServerConn = jest.fn(async () => ({ baseUrl: 'http://127.0.0.1:42000' }));
    const connection = await client.connectRequestReview('ses_A');
    expect(connection.directory).toBe('/fixture');
});

test('native diff details and permission tool lookups fetch the exact message without exporting history', async () => {
    const { client, native } = harness();
    const detail = { info: { id: 'msg_tool', sessionID: 'ses_A' }, parts: [] };
    (native as any).message = jest.fn(async () => detail);
    client.getServerConn = jest.fn(async () => ({ baseUrl: 'http://127.0.0.1:42000' }));
    expect(await client.getSessionMessageDetail('ses_A', 'msg_tool')).toBe(detail);
    const connection = await client.connectRequestReview('ses_A');
    expect(await connection.native.message('ses_A', 'msg_tool')).toBe(detail);
    expect((native as any).message).toHaveBeenCalledTimes(2);
    expect((native as any).message).toHaveBeenCalledWith('ses_A', 'msg_tool');
    expect(native.history).not.toHaveBeenCalled();
});

test('native permission review distinguishes verified source-less requests from unresolved tool sources', async () => {
    const { client, native } = harness();
    client.getServerConn = jest.fn(async () => ({ baseUrl: 'http://127.0.0.1:42000' }));
    (native.sessions as any).getSession = jest.fn(async (id: string) => ({ id, parentId: 'ses_parent' }));
    (native as any).interactions = { permissions: jest.fn(async (id?: string) => id === 'ses_parent' ? [] : [
        { id: 'per_api', sessionId: 'ses_child', action: 'shell', resources: ['fixture'], native: { metadata: { command: 'fixture' } } },
        { id: 'per_tool', sessionId: 'ses_child', action: 'read', resources: ['file'], native: { source: { type: 'tool', messageID: 'msg_tool', id: 'call_tool' } } },
        { id: 'per_future', sessionId: 'ses_child', action: 'read', resources: ['file'], native: { source: { type: 'future' } } },
    ]) };
    const connection = await client.connectRequestReview('ses_parent');
    expect(await connection.native.requests('permission')).toEqual([
        expect.objectContaining({ id: 'per_api', nativePermission: true, metadata: { command: 'fixture' } }),
        expect.objectContaining({ id: 'per_tool', nativePermission: false, tool: { messageID: 'msg_tool', callID: 'call_tool' } }),
        expect.objectContaining({ id: 'per_future', nativePermission: false }),
    ]);
});
test('native session reads/creation and interrupt route independently of the visible session', async () => {
    const { client, native } = harness(); client.currentSessionId = 'ses_visible';
    expect(await client.createSession()).toEqual({ id: 'ses_new' });
    await client.exportSession('ses_background'); await client.abortSession('ses_background');
    expect(native.history).toHaveBeenCalledWith('ses_background');
    expect(native.sessions.interrupt).toHaveBeenCalledWith('ses_background'); expect(client.requestJson).not.toHaveBeenCalled();
});
test('history ahead of live deltas does not duplicate text or swallow new suffixes after switching', () => {
    const { client } = harness();
    client.startTurn('ses_A', 'local');
    client.setCurrentTurnUserMsgId('ses_A', 'msg_user');
    client.acceptNativeStep(decodeV2Event({ id: 'evt_step', type: 'session.step.started',
        data: { sessionID: 'ses_A', assistantMessageID: 'msg_answer', started: Date.now() } }));
    const replay = (text: string) => client.handleClassifiedServerEvent('message.part.updated', {
        part: { id: 'msg_answer_0', type: 'text', sessionID: 'ses_A', messageID: 'msg_answer', text },
    }, 'sse', 0);
    const delta = (id: string, text: string, ordinal = 0) => client.acceptNativeText(decodeV2Event({ id,
        type: 'session.text.delta', data: { sessionID: 'ses_A', assistantMessageID: 'msg_answer', ordinal, delta: text } }));
    replay('Thank you.');
    delta('evt_first', 'Thank ');
    client.resetSessionState({ preserveInFlightSessionIds: new Set(['ses_A']) });
    delta('evt_rest', 'you. More');
    expect(client.getAssistantText('msg_answer')).toBe('Thank you. More');
    replay('Thank you. More');
    delta('evt_tail', ' text');
    expect(client.getAssistantText('msg_answer')).toBe('Thank you. More text');
    // Equal words in a distinct native ordinal are legitimate content.
    delta('evt_second_part', 'Thank you.', 1);
    expect(client.getAssistantText('msg_answer')).toBe('Thank you. More textThank you.');
});

test('native text delta followed by full ended text cannot append a duplicate answer', () => {
    const { client } = harness(); client.handleClassifiedServerEvent = jest.fn();
    const raw = (id: string, type: string, data: Record<string, unknown>) => decodeV2Event({ id, type, data: {
        sessionID: 'ses_A', assistantMessageID: 'msg_A', ordinal: 0, ...data,
    } });
    client.acceptNativeText(raw('evt_A', 'session.text.delta', { delta: 'Hello' }));
    const key = client.getAssistantTextLengthPartKey('msg_A', { id: 'msg_A_0' });
    expect(client.assistantTextLengthsByPart.get(key)).toBe(5);
    client.acceptNativeText(raw('evt_B', 'session.text.ended', { text: 'Hello' }));
    expect(client.assistantTextLengthsByPart.get(key)).toBe(5);
    expect(client.handleClassifiedServerEvent).toHaveBeenCalledTimes(2);
});

test('native idle without an assistant answer resolves only the owning turn with an explicit error', async () => {
    const { client, native } = harness();
    const turn = { turnMessageIds: new Set(), assistantMessageIds: new Set() } as any;
    client.turnStateBySession.set('ses_A', turn);
    (native as any).projection = jest.fn(async () => ({ messages: [], controls: [], outcome: 'succeeded' }));
    client.resolveTurnFinal = jest.fn();
    await client.reconcileNativeExecution('ses_A');
    expect(turn.terminalError).toMatch(/without an answer/);
    expect(client.resolveTurnFinal).toHaveBeenCalledWith('ses_A', 'session-error');
});

test('an existing final with unproven ancestry is deferred instead of falsely reported as no answer', async () => {
    const { client, native } = harness();
    const turn: { terminalError?: string } = {};
    client.turnStateBySession.set('ses_A',turn);client.currentTurnUserMsgIdBySession.set('ses_A','msg_current');
    (native as any).projection=jest.fn(async()=>({active:false,outcome:'succeeded',controls:[],messages:[
        {info:{id:'msg_current',role:'user'},parts:[]},
        {info:{id:'msg_final',role:'assistant',parentID:'msg_unproven_report',finish:'stop'},parts:[{type:'text',text:'Actual final answer'}]},
    ]}));
    client.resolveTurnFinal=jest.fn();
    await client.reconcileNativeExecution('ses_A');
    expect(client.resolveTurnFinal).not.toHaveBeenCalled();expect(turn.terminalError).toBeUndefined();
});

test('a superseded native idle read cannot finalize a newer turn', async () => {
    const { client, native } = harness();
    const first = {}, second = {};
    client.turnStateBySession.set('ses_A', first);
    (native as any).projection = jest.fn(async () => {
        client.turnStateBySession.set('ses_A', second);
        return { messages: [], controls: [], outcome: 'succeeded' };
    });
    client.resolveTurnFinal = jest.fn();
    await client.reconcileNativeExecution('ses_A');
    expect(client.resolveTurnFinal).not.toHaveBeenCalled();
});

test('an accepted native final is not overwritten by the empty-answer fallback before UI finishTurn', async () => {
    const { client, native } = harness();
    const turn = { turnMessageIds: new Set(), assistantMessageIds: new Set() } as any;
    client.turnStateBySession.set('ses_A', turn); client.currentTurnUserMsgIdBySession.set('ses_A', 'msg_user');
    (native as any).projection = jest.fn(async () => ({ messages: [{ info: { id: 'msg_answer', role: 'assistant',
        parentID: 'msg_user', finish: 'stop', time: { created: 1 } }, parts: [] }], controls: [], outcome: 'succeeded' }));
    client.handleClassifiedServerEvent = jest.fn(); client.markTurnFinal = jest.fn(); client.resolveTurnFinal = jest.fn();
    await client.reconcileNativeExecution('ses_A');
    expect(turn.terminalError).toBeUndefined();
    expect(client.resolveTurnFinal).toHaveBeenCalledTimes(1);
    expect(client.resolveTurnFinal).toHaveBeenCalledWith('ses_A', 'native-execution-ended');
});

test('a reviewed native question rejection supplies explicit feedback so the child can report rejection', async () => {
    const { client, native } = harness();
    client.getServerConn = jest.fn(async () => ({ baseUrl: 'http://127.0.0.1:42000' }));
    (native as any).interactions = { cancelForm: jest.fn(async () => undefined) };
    const connection = await client.connectRequestReview('ses_parent');
    await connection.native.respond({ sessionId: 'ses_child', requestId: 'frm_question', response: 'reject' });
    expect((native as any).interactions.cancelForm).toHaveBeenCalledWith('ses_child', 'frm_question', 'User rejected this question.');
});

test.each(['settled', 'append', 'queue', 'permission', 'form', 'active', 'shutdown', 'stale'])(
    'native interruption without idle requires fresh settled evidence: %s', async condition => {
        const { client, native } = harness();
        const turn: { terminalError?: string } = {};
        client.turnStateBySession.set('ses_A', turn);
        client.currentTurnStartedAtBySession.set('ses_A', 100);
        client.currentTurnUserMsgIdBySession.set('ses_A', 'msg_user');
        if (condition === 'append') client.nativeAppendRootsBySession.set('ses_A',new Map([['msg_user','msg_root']]));
        (native as any).projection = jest.fn(async () => ({ outcome: undefined, active: condition === 'active', controls: [],
            messages: [{ info: { id: 'msg_user', role: 'user' }, parts: [] }] }));
        (native.sessions as any).inbox = jest.fn(async () => condition === 'queue' ? [{}] : []);
        (native as any).interactions = {
            permissions: jest.fn(async () => condition === 'permission' ? [{}] : []),
            forms: jest.fn(async () => condition === 'form' ? [{}] : []),
        };
        client.resolveTurnFinal = jest.fn();
        const event = decodeV2Event({ id: 'evt_stop', type: 'session.execution.interrupted',
            created: condition === 'stale' ? 99 : 101, data: { sessionID: 'ses_A', reason: condition === 'shutdown' ? 'shutdown' : 'user' } });
        await client.reconcileNativeExecution('ses_A', event);
        if (condition === 'settled' || condition === 'append') {
            expect(turn.terminalError).toMatch(/interrupted/);
            expect(client.resolveTurnFinal).toHaveBeenCalledWith('ses_A', 'session-error-abort');
        } else expect(client.resolveTurnFinal).not.toHaveBeenCalled();
    });


test('long streamed text remains complete across chunks and session switches', () => {
    const { client } = harness();
    client.startTurn('ses_A', 'local-long');
    client.turnStateBySession.get('ses_A').assistantMsgId = 'msg_long';
    const chunks = ['???'.repeat(2000), '???'.repeat(5000), '???????'];
    client.appendAssistantText('msg_long', chunks[0]);
    client.appendAssistantText('msg_other', 'Other session');
    client.resetSessionState({ preserveInFlightSessionIds: new Set(['ses_A']) });
    client.appendAssistantText('msg_long', chunks[1]);
    client.appendAssistantText('msg_long', chunks[2]);
    expect(client.getAssistantText('msg_long')).toBe(chunks.join(''));
    expect(client.assistantTextLengths.get('msg_long')).toBe(chunks.join('').length);
    expect(client.getAssistantText('msg_long').endsWith('???????')).toBe(true);
});

test('final text reads the exact canonical record and replaces the bounded preview without clipping', async () => {
    const { client, native } = harness();
    const text = 'Final answer '.repeat(600);
    client.assistantTextById.set('msg_final', 'temporary preview');
    (native as any).message = jest.fn(async () => ({ info: { id: 'msg_final', sessionID: 'ses_A', role: 'assistant' },
        parts: [{ type: 'reasoning', text: 'private reasoning' }, { type: 'text', text: text.slice(0, 3000) },
            { type: 'tool', text: 'tool output' }, { type: 'text', text: text.slice(3000) }] }));
    expect(await client.readFinalAssistantText('ses_A', 'msg_final')).toBe(text);
    expect(client.getAssistantText('msg_final')).toBe(text);
    expect((native as any).message).toHaveBeenCalledWith('ses_A', 'msg_final');
    expect(native.history).not.toHaveBeenCalled();
});

test('final record lookup failure or foreign identity never substitutes a preview as authoritative text', async () => {
    const { client, native } = harness();
    client.assistantTextById.set('msg_final', 'preview');
    (native as any).message = jest.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({
        info: { id: 'msg_final', sessionID: 'ses_B', role: 'assistant' }, parts: [{ type: 'text', text: 'foreign' }] });
    expect(await client.readFinalAssistantText('ses_A', 'msg_final')).toBeUndefined();
    expect(await client.readFinalAssistantText('ses_A', 'msg_final')).toBeUndefined();
    expect(client.getAssistantText('msg_final')).toBe('preview');
});

test('late canonical read cannot write after its turn or service owner changes', async () => {
    const { client, native } = harness();
    let resolve!: (value: unknown) => void;
    (native as any).message = jest.fn(() => new Promise(r => { resolve = r; }));
    const pending = client.readFinalAssistantText('ses_A', 'msg_final');
    client.turnStateBySession.set('ses_A', {});
    resolve({ info: { id: 'msg_final', sessionID: 'ses_A', role: 'assistant' }, parts: [{ type: 'text', text: 'old' }] });
    expect(await pending).toBeUndefined(); expect(client.getAssistantText('msg_final')).toBeUndefined();
});


test('native model quota flows through active service credentials rather than host auth.json', async () => {
    const { client, native } = harness();
    (native.controls as any).openAIQuotaAccount = jest.fn(async () => ({ access: 'native-access', accountId: 'native-account' }));
    client.modelQuotaService.readFile = jest.fn(async () => { throw Error('legacy auth must not be read'); });
    client.modelQuotaService.requestJson = jest.fn(async () => ({ rate_limit: { primary_window: { used_percent: 20 } } }));
    expect(await client.fetchModelQuota({ id: 'gpt', fullId: 'openai/gpt', providerId: 'openai', name: 'GPT', variants: [] }))
        .toMatchObject({ summaryRemainingPercent: 80 });
    expect((native.controls as any).openAIQuotaAccount).toHaveBeenCalledTimes(1);
    expect(client.modelQuotaService.readFile).not.toHaveBeenCalled();
    expect(client.modelQuotaService.requestJson.mock.calls[0][1].headers.Authorization).toBe('Bearer native-access');
});


test('native subagent call reopens the verified reused child lifecycle while another session is visible', async () => {
    const { client, native } = harness();
    client.workspaceRoot = '/fixture'; client.currentSessionId = 'ses_visible_B';
    client.scheduleSilenceResync = jest.fn(); client.startTurnWithOp('ses_A', 'parent-turn');
    client.turnFinishedBySession.add('ses_child'); client.turnFinalResolvedBySession.add('ses_child');
    (native.sessions as any).getSession = jest.fn(async () => ({ id: 'ses_child', parentId: 'ses_A', location: { directory: '/fixture' } }));
    client.emitChatEvents = jest.fn(); client.handleClassifiedServerEvent = jest.fn();
    const data = { sessionID: 'ses_A', assistantMessageID: 'msg_parent', id: 'call_reuse' };
    await client.acceptNativeTool(decodeV2Event({ id: 'evt_reuse_start', type: 'session.tool.input.started', data: { ...data, name: 'subagent' } }));
    await client.acceptNativeTool(decodeV2Event({ id: 'evt_reuse_called', type: 'session.tool.called', created: Date.now() + 1,
        data: { ...data, input: { sessionID: 'ses_child', agent: 'coder' } } }));
    expect(client.subagentToParentSessionMap.get('ses_child')).toBe('ses_A');
    expect(client.turnFinishedBySession.has('ses_child')).toBe(false);
    expect(client.turnFinalResolvedBySession.has('ses_child')).toBe(false);
    expect(client.currentSessionId).toBe('ses_visible_B');
    expect(client.emitChatEvents).toHaveBeenCalledWith([expect.objectContaining({ type: 'session', sessionId: 'ses_child',
        parentSessionId: 'ses_A', nativeExecutionStartedAt: expect.any(Number) })]);
    client.reconcileNativeExecution = jest.fn(async () => undefined);
    await client.acceptNativeTool(decodeV2Event({ id: 'evt_reuse_done', type: 'session.tool.success',
        data: { ...data, content: [], metadata: {} } }));
    expect(client.reconcileNativeExecution).toHaveBeenCalledWith('ses_child');
});

test.each(['foreign-parent', 'foreign-workspace', 'superseded-turn', 'finished-parent'])('reused child registration rejects %s', async reason => {
    const { client, native } = harness(); client.workspaceRoot = '/fixture';
    client.scheduleSilenceResync = jest.fn(); client.startTurnWithOp('ses_A', 'parent-turn');
    client.emitChatEvents = jest.fn();
    (native.sessions as any).getSession = jest.fn(async () => {
        if (reason === 'superseded-turn') client.turnStateBySession.set('ses_A', {});
        if (reason === 'finished-parent') client.turnFinishedBySession.add('ses_A');
        return { id: 'ses_child', parentId: reason === 'foreign-parent' ? 'ses_B' : 'ses_A',
            location: { directory: reason === 'foreign-workspace' ? '/other' : '/fixture' } };
    });
    await client.restoreNativeSubagentCall({ id: 'evt_reuse', sessionId: 'ses_A', createdAt: Date.now() + 1 }, 'ses_child', 'coder');
    expect(client.subagentToParentSessionMap.has('ses_child')).toBe(false);
    expect(client.emitChatEvents).not.toHaveBeenCalled();
});


test('a service change during native reuse lookup also drops the delayed parent tool update', async () => {
    const { client, native } = harness(); client.workspaceRoot = '/fixture';
    client.scheduleSilenceResync = jest.fn(); client.startTurnWithOp('ses_A', 'parent-turn');
    client.emitChatEvents = jest.fn(); client.handleClassifiedServerEvent = jest.fn();
    (native.sessions as any).getSession = jest.fn(async () => {
        client.protocolBinding = undefined;
        return { id: 'ses_child', parentId: 'ses_A', location: { directory: '/fixture' } };
    });
    const data = { sessionID: 'ses_A', assistantMessageID: 'msg_A', id: 'call_A' };
    await client.acceptNativeTool(decodeV2Event({ id: 'evt_name', type: 'session.tool.input.started', data: { ...data, name: 'subagent' } }));
    client.handleClassifiedServerEvent.mockClear();
    await client.acceptNativeTool(decodeV2Event({ id: 'evt_call', type: 'session.tool.called', data: { ...data, input: { sessionID: 'ses_child' } } }));
    expect(client.emitChatEvents).not.toHaveBeenCalled(); expect(client.handleClassifiedServerEvent).not.toHaveBeenCalled();
});

test('reuse lookup retains the current child owner and pending changes while that child is already active', async () => {
    const { client, native } = harness(); client.workspaceRoot = '/fixture';
    client.scheduleSilenceResync = jest.fn(); client.startTurnWithOp('ses_A', 'parent-turn'); client.startTurnWithOp('ses_child', 'child-turn');
    client.registerSubagentSession('ses_child', 'ses_A');
    const owner = client.turnStateBySession.get('ses_child');
    const pending = { changes: [{ type: 'update', path: 'a.ts' }] }; client.pendingTurnChangesBySession.set('ses_child', pending);
    client.emitChatEvents = jest.fn();
    (native.sessions as any).getSession = jest.fn(async () => ({ id: 'ses_child', parentId: 'ses_A', location: { directory: '/fixture' } }));
    const dispatch = Date.now() + 1;
    client.currentTurnStartedAtBySession.set('ses_child',dispatch - 900000);
    await client.restoreNativeSubagentCall({ id: 'evt_call', sessionId: 'ses_A', createdAt: dispatch }, 'ses_child');
    expect(client.emitChatEvents).toHaveBeenCalledWith([expect.objectContaining({nativeExecutionStartedAt:dispatch})]);
    expect(client.currentTurnStartedAtBySession.get('ses_child')).toBe(dispatch - 900000);
    expect(client.turnStateBySession.get('ses_child')).toBe(owner); expect(client.pendingTurnChangesBySession.get('ses_child')).toBe(pending);
});


test('Goal start uses the normal active turn with native command and no duplicate prompt admission', async () => {
    const { client, native } = harness();
    const request = jest.fn(async (_method: string, path: string) => {
        if (path.startsWith('/api/command?')) return { data: [{ name: 'goal' }] };
        if (path.startsWith('/api/rpc/')) return { output: null };
        return undefined;
    });
    (native.transport as any).request = request;
    client.scheduleSilenceResync = jest.fn(); client.startTurnWithOp('ses_A', 'local-goal');
    const turn = client.turnStateBySession.get('ses_A');
    client.waitForTurnCompletionFinal = jest.fn(async () => undefined);
    await client.chat('Run tests', { sessionId: 'ses_A', mode: 'researcher', nativeGoal: { kind: 'set', objective: 'Run tests', criteria: 'All pass' } });
    expect(request).toHaveBeenCalledWith('POST', '/api/session/ses_A/command', { name: 'goal', text: 'Run tests\n\nAcceptance criteria:\nAll pass' });
    expect(native.sessions.admit).not.toHaveBeenCalled();
    expect(client.turnStateBySession.get('ses_A')).toBe(turn);
    expect(client.requestJson).not.toHaveBeenCalled();
});

test('Goal synthetic delivery binds the original turn, hides continuations and ignores stale session ownership', async () => {
    const { client, native } = harness();
    client.scheduleSilenceResync = jest.fn(); client.startTurnWithOp('ses_A', 'local-goal');
    client.startTurnWithOp('ses_B', 'local-B');
    client.handleClassifiedServerEvent = jest.fn();
    const record = (id: string) => ({ id, kind: 'synthetic', createdAt: Date.now(), native: { metadata: { source: 'goal', goalID: 'goal_A' } } });
    (native.sessions as any).message = jest.fn(async (_session: string, id: string) => record(id));
    await client.acceptNativeDelivered('ses_A', 'msg_kickoff');
    expect(client.currentTurnUserMsgIdBySession.get('ses_A')).toBe('msg_kickoff');
    expect(client.handleClassifiedServerEvent).toHaveBeenCalledTimes(1);
    await client.acceptNativeDelivered('ses_A', 'msg_continue');
    expect(client.currentTurnUserMsgIdBySession.get('ses_A')).toBe('msg_kickoff');
    expect(client.handleClassifiedServerEvent).toHaveBeenCalledTimes(1);
    expect(client.currentTurnUserMsgIdBySession.has('ses_B')).toBe(false);
    let finish!: (value: unknown) => void;
    (native.sessions as any).message = jest.fn(() => new Promise(r => finish = r));
    const pending = client.acceptNativeDelivered('ses_A', 'msg_late');
    client.startTurnWithOp('ses_A', 'local-new'); finish(record('msg_late')); await pending;
    expect(client.currentTurnUserMsgIdBySession.has('ses_A')).toBe(false);
});


function goalObservationFixture() {
    const f = harness();
    const goal = { id: 'goal_A', objective: 'Finish', status: 'active', rounds: 1, maxRounds: 50, updatedAt: 10 };
    const request = jest.fn(async () => ({ output: goal }));
    (f.native.transport as any).request = request;
    (f.native.sessions as any).getSession = jest.fn(async (id: string) => ({ id, parentId: id === 'ses_child' ? 'ses_A' : undefined,
        title: id, location: { directory: '/fixture' }, native: { time: { updated: 10 }, outcome: 'succeeded' } }));
    (f.native.sessions as any).messages = jest.fn(async () => ({ items: [] }));
    f.native.controls.active.mockResolvedValue({ ses_child: 'running' });
    return { ...f, goal, request };
}

test('missing Goal root recovery verifies the native identity without dispatching or reopening a final turn', async () => {
    const {client,native,goal,request}=goalObservationFixture();
    client.turnFinishedBySession.add('ses_A');
    const records=[message({id:'msg_old',type:'user',time:{created:100}},'ses_A'),
        message({id:'msg_root',type:'synthetic',description:'Goal: Finish',metadata:{source:'goal',goalID:goal.id},time:{created:200}},'ses_A'),
        message({id:'msg_append',type:'user',time:{created:300}},'ses_A')];
    (native.sessions as any).message=jest.fn(async (_s:string,id:string)=>records.find(m=>m.id===id));
    (native.sessions as any).messages=jest.fn(async()=>({items:[...records].reverse()}));
    const result=await client.readGoal('ses_A',undefined,['msg_old','msg_append']);
    expect(result.goalRoot).toMatchObject({sessionId:'ses_A',goalId:goal.id,id:'msg_root',text:'Finish',orderedIds:['msg_old','msg_root','msg_append']});
    expect(client.turnFinishedBySession.has('ses_A')).toBe(true);expect(native.sessions.admit).not.toHaveBeenCalled();
    request.mockResolvedValueOnce({output:goal}).mockResolvedValueOnce({output:{...goal,id:'goal_B'}});
    expect((await client.readGoal('ses_A',undefined,['msg_old'])).goalRoot).toBeUndefined();
});

test('a completed Goal can read the full later native final without reopening the sealed original turn', async () => {
    const { client, native } = harness();
    client.turnFinishedBySession.add('ses_A');
    const start = jest.spyOn(client, 'startTurnWithOp');
    (native.transport as any).request = jest.fn(async () => ({ output: { id: 'goal_A', objective: 'Finish', status: 'complete', rounds: 2, maxRounds: 50, updatedAt: 5000 } }));
    const records = [message({ id: 'msg_root', type: 'synthetic', time: { created: 1000 }, metadata: { source: 'goal', goalID: 'goal_A' } }, 'ses_A'),
        message({ id: 'msg_final', type: 'assistant', time: { created: 2000 }, content: [{ type: 'text', text: 'The real complete final report.' }] }, 'ses_A'),
        message({ id: 'msg_idle', type: 'idle', outcome: 'succeeded', time: { created: 3000 } }, 'ses_A')];
    (native.sessions as any).message = jest.fn(async () => records[0]);
    (native.sessions as any).messages = jest.fn(async () => ({ items: [...records].reverse() }));
    const result = await client.readGoal('ses_A', { goalId: 'goal_A', rootId: 'msg_root' });
    expect(result.reply).toMatchObject({ id: 'msg_final', text: 'The real complete final report.', closed: true });
    expect(client.turnFinishedBySession.has('ses_A')).toBe(true); expect(start).not.toHaveBeenCalled();
    expect(native.sessions.admit).not.toHaveBeenCalled(); expect(client.requestJson).not.toHaveBeenCalled();
});

test('cleared Goal still verifies historic native controls without admitting or restarting execution', async () => {
    const { client, native } = harness();
    (native.transport as any).request = jest.fn(async () => ({ output: null }));
    (native.sessions as any).message = jest.fn(async () => message({ id:'msg_resume', type:'synthetic', time:{ created:1000 },
        metadata:{ source:'goal', goalID:'goal_old' } }, 'ses_A'));
    const result = await client.readGoal('ses_A', undefined, ['msg_resume']);
    expect(result).toMatchObject({ goal:null, goalHistory:[{ sessionId:'ses_A', id:'msg_resume', goalId:'goal_old', kind:'resume' }] });
    expect(native.sessions.admit).not.toHaveBeenCalled();
});
test('Goal observations continue after chat final without reopening, polling a model or reviving legacy subagent state', async () => {
    const { client, goal, request } = goalObservationFixture();
    const finished = client.turnFinishedBySession; finished.add('ses_A');
    const start = jest.spyOn(client, 'startTurnWithOp');
    const result = await client.readGoal('ses_A');
    expect(result).toMatchObject({ goal, runtime: { goalId: 'goal_A', parentRunning: false, children: [{ sessionId: 'ses_child' }] } });
    expect(client.turnFinishedBySession).toBe(finished); expect(finished.has('ses_A')).toBe(true); expect(start).not.toHaveBeenCalled();
    expect(request.mock.calls.every((call: unknown[]) => String(call[1]).startsWith('/api/rpc/opencode.goal/get'))).toBe(true);
});
test('Goal identity fence discards a child observation when the native goal changes during the read', async () => {
    const { client, goal, request } = goalObservationFixture();
    request.mockResolvedValueOnce({ output: goal }).mockResolvedValueOnce({ output: { ...goal, id: 'goal_B' } });
    const result = await client.readGoal('ses_A'); expect(result.goal?.id).toBe('goal_B'); expect(result.runtime).toBeUndefined();
});
test('failed runtime reads preserve native Goal state as observation unavailable', async () => {
    const { client, native } = goalObservationFixture(); native.controls.active.mockRejectedValue(new Error('offline'));
    expect(await client.readGoal('ses_A')).toMatchObject({ goal: { status: 'active' }, runtime: { available: false } });
});

test.each(['complete','missing-input','superseded','pending','queued','multiple'])('native append replay scopes the latest root reply to the delivered input: %s', async mode => {
    const { client, native } = harness();
    client.turnStateBySession.set('ses_A', { turnMessageIds:new Set(), assistantMessageIds:new Set() });
    client.currentTurnUserMsgIdBySession.set('ses_A','msg_append');
    client.nativeAppendRootsBySession.set('ses_A',new Map([['msg_append','msg_root']]));
    if(mode==='queued'||mode==='multiple'){
        client.nativeAppendRootsBySession.get('ses_A').set('msg_next','msg_root');
        client.appendTurnStateBySession.set('ses_A',{rootUserMsgId:'msg_root',appendUserMsgIds:new Set(['msg_append','msg_next'])});
    }
    const input=(id:string)=>({info:{role:'user',id},parts:[]});
    const reply=(id:string,parentID:string,finish?:string)=>({info:{role:'assistant',id,parentID,finish},parts:[]});
    (native as any).executionProjection=jest.fn(async()=>{
        if(mode==='superseded')client.currentTurnUserMsgIdBySession.set('ses_A','msg_next');
        return { outcome:'succeeded', messages:[
            input('msg_root'),reply('msg_old','msg_root','stop'),
            ...(mode==='missing-input'?[]:[input('msg_append')]),
            reply('msg_progress','msg_root'),reply('msg_foreign','msg_other','stop'),
            ...(mode==='pending'?[]:[reply('msg_answer','msg_root','stop')]),
            ...(mode==='multiple'?[input('msg_next'),reply('msg_latest','msg_root','stop')]:[])
        ]};
    });
    client.handleClassifiedServerEvent=jest.fn();client.markTurnFinal=jest.fn();client.resolveTurnFinal=jest.fn();
    await client.reconcileNativeExecution('ses_A');
    expect((native as any).executionProjection).toHaveBeenCalledWith('ses_A','msg_root');
    expect(client.markTurnFinal.mock.calls.map((args:any[])=>args[1])).toEqual(mode==='complete'?['msg_answer']:mode==='multiple'?['msg_latest']:[]);
    expect(client.resolveTurnFinal).toHaveBeenCalledTimes(mode==='complete'||mode==='multiple'?1:0);
    expect(client.handleClassifiedServerEvent.mock.calls.some(([,p]:any[])=>['msg_old','msg_foreign'].includes(p.info.id))).toBe(false);
});

test.each(['question-cleared','permission-cleared'])('resume native final checks before a final is marked after %s',reason=>{
    const {client}=harness();
    client.turnFinalWaitersBySession.set('ses_A',[jest.fn()]);
    client.startRescueTimer=jest.fn();
    client.reconcileNativeExecution=jest.fn(async()=>{});
    client.pendingPermissionIdsBySession.set('ses_A',new Set(['pending']));
    client.resumeRescueIfInteractiveCleared('ses_A',reason);
    expect(client.reconcileNativeExecution).not.toHaveBeenCalled();
    client.pendingPermissionIdsBySession.clear();
    client.resumeRescueIfInteractiveCleared('ses_A',reason);
    expect(client.startRescueTimer).toHaveBeenCalledWith('ses_A');
    expect(client.reconcileNativeExecution).toHaveBeenCalledWith('ses_A',undefined,true);
});

test.each(['session.execution.succeeded','session.inbox.delivered'].flatMap(type=>
    ['owned','foreign','empty'].map(kind=>({type,kind}))))('background $type checks only a proven foreground final: $kind',async ({type,kind})=>{
    const {client,native}=harness();
    client.turnStateBySession.set('ses_A',{turnMessageIds:new Set(),assistantMessageIds:new Set()});
    client.currentTurnUserMsgIdBySession.set('ses_A','msg_foreground');
    (native as any).projection=async()=>({outcome:'succeeded',active:false,messages:kind==='empty'?[]:[
        {info:{role:'assistant',id:'msg_final',parentID:kind==='owned'?'msg_foreground':'msg_background',finish:'stop'},parts:[]}
    ]});
    client.handleClassifiedServerEvent=jest.fn();client.markTurnFinal=jest.fn();client.resolveTurnFinal=jest.fn();
    client.backgroundRouter.accepts=async()=>false;
    expect(await client.routeNativeEvent({sessionId:'ses_A',type})).toBe(false);
    expect(client.resolveTurnFinal).toHaveBeenCalledTimes(kind==='owned'?1:0);
    expect(client.turnStateBySession.get('ses_A').terminalError).toBeUndefined();
});
