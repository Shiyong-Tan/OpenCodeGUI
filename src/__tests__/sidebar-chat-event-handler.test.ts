import * as fs from 'fs';
import * as path from 'path';
import { handleSidebarChatEvent } from '../events/SidebarChatEventHandler';

test.each(['text','assistantMessageMeta','files','tool','diff'] as const)('a queued A %s cannot mutate B after a new prompt begins',async type=>{
  const postMessage=jest.fn(),host={client:{getCurrentTurnUserMsgId:()=> 'msg_B'},uiDebugChannel:{appendLine:jest.fn()}};
  await handleSidebarChatEvent(host,{type,sessionId:'ses_parent',foregroundUserMsgId:'msg_A',assistantMsgId:'msg_replyA',text:'A'}, {postMessage} as never);
  expect(postMessage).not.toHaveBeenCalled();expect(host.uiDebugChannel.appendLine).toHaveBeenCalledWith(expect.stringContaining('ASYNC_OWNER_DROP'));
});

test('retired side-question sessions cannot finalize into the ordinary conversation after temporary registry release',async()=>{
  const host={sideQuestions:{owns:(id:string)=>id==='ses_side'},smartSearchSessions:{owns:()=>false},finalizeResolvedTurn:jest.fn(),_view:{webview:{postMessage:jest.fn()}}};
  await handleSidebarChatEvent(host,{type:'turnResolved',sessionId:'ses_side',assistantMsgId:'msg_late'},host._view.webview as any);
  expect(host.finalizeResolvedTurn).not.toHaveBeenCalled();expect(host._view.webview.postMessage).not.toHaveBeenCalled();
});

test.each(['done', 'cancelled', 'failed'] as const)('native %s child transitions through its owner and schedules card cleanup', async outcome => {
  const entry = { parentSessionId: 'parent' };
  const host = { smartSearchSessions: { owns: () => false }, activeSubagentSessionIds: new Set(['child']),
    subagentProgressBySession: new Map([['child', entry]]), subagentDoneRetentionMs: 5000,
    transitionSubagentState: jest.fn(), scheduleSubagentRetentionSweep: jest.fn(), emitSubagentStatus: jest.fn() };
  await handleSidebarChatEvent(host, { type: 'subagentTerminated', sessionId: 'child', parentSessionId: 'parent',
    assistantMsgId: 'msg_final', subagentOutcome: outcome }, { postMessage: jest.fn() } as never);
  expect(host.transitionSubagentState).toHaveBeenCalledWith('child', entry, outcome, 'native-execution-ended');
  expect(host.scheduleSubagentRetentionSweep).toHaveBeenCalledTimes(1);
  expect(host.emitSubagentStatus).toHaveBeenCalledTimes(1);
});

test('main replacement metadata contains accumulated text while append successors retain deltas', async () => {
  const webview = { postMessage: jest.fn() };
  const complete = '继续跟踪同一个任务，不重复启动验证，也不重算已有案例。';
  const host = { smartSearchSessions: { owns: () => false }, activeSubagentSessionIds: new Set(),
    client: { getAssistantText: jest.fn(() => complete) }, appendAssistantBuffer: jest.fn(),
    markWebviewActiveTurnUpdated: jest.fn(), isCurrentTurnSynthetic: () => false,
    getAssistantMetaAllowedSessionIds: (id: string) => [id], pendingAssistantTmpKeyBySession: new Map(),
    prepareAppendSnapshotHandoff: jest.fn(), currentSessionId: 'ses_other' };
  const delta = '踪同一个任务，不重复启动验证，也不重算已有案例。';
  const event = { type: 'text', sessionId: 'ses_A', assistantMsgId: 'msg_A', text: delta } as const;
  await handleSidebarChatEvent(host, event, webview as never);
  expect(webview.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'ses_A', lastText: complete }));
  expect(host.appendAssistantBuffer).toHaveBeenCalledWith('ses_A', delta, 'msg_A');
  await handleSidebarChatEvent(host, { ...event, appendFollowup: { kind: 'append-followup', mode: 'same-turn-handoff',
    sessionId: 'ses_A', appendUserMsgId: 'msg_user', predecessorAssistantMsgId: 'msg_old', assistantMsgId: 'msg_A', generation: 1 } }, webview as never);
  expect(webview.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ lastText: delta }));
});

test('child progress projects accumulated assistant text rather than replacing it with each delta', async () => {
  const entry = { parentSessionId: 'parent', latestFullText: '' };
  const text = new Map([['msg_A', 'Hello ']]);
  const host = { smartSearchSessions: { owns: () => false }, activeSubagentSessionIds: new Set(['child']),
    subagentProgressBySession: new Map([['child', entry]]),
    client: { getAssistantText: (id: string) => text.get(id) }, transitionSubagentState: jest.fn(), emitSubagentStatus: jest.fn() };
  const webview = { postMessage: jest.fn() };
  await handleSidebarChatEvent(host, { type: 'text', sessionId: 'child', assistantMsgId: 'msg_A', text: 'Hello ' }, webview as never);
  text.set('msg_A', 'Hello world');
  await handleSidebarChatEvent(host, { type: 'text', sessionId: 'child', assistantMsgId: 'msg_A', text: 'world' }, webview as never);
  expect(entry.latestFullText).toBe('Hello world');
  text.set('msg_B', 'Next step');
  await handleSidebarChatEvent(host, { type: 'text', sessionId: 'child', assistantMsgId: 'msg_B', text: 'Next step' }, webview as never);
  expect(entry.latestFullText).toBe('Next step');
  expect(webview.postMessage).not.toHaveBeenCalled();
});

describe('SidebarChatEventHandler', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('SidebarProvider shadows around a single compatibility delegation', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src', 'SidebarProvider.ts'), 'utf8');
    const start = source.indexOf('private async handleChatEvent(');
    const end = source.indexOf('private async observeTurnRuntimeShadow(', start);
    const method = source.slice(start, end);
    expect(method).toContain('const shadowObservation = this.observeTurnRuntimeShadow(event);');
    expect(method).toContain('await handleSidebarChatEvent(this, event, webview);');
    expect(method).toContain('this.reportTurnRuntimeShadow(event, await shadowObservation);');
    expect(method.match(/handleSidebarChatEvent\(this, event, webview\)/g)).toHaveLength(1);
    expect(source).toContain('void this.chatEventActorRouter.route(event);');
  });

  test('temporary Smart Search sessions never reach the Webview pipeline', async () => {
    const webview = { postMessage: jest.fn() };
    const host = { smartSearchSessions: { owns: () => true } };
    await handleSidebarChatEvent(host, { type: 'assistant', sessionId: 'search-session' } as any, webview as any);
    expect(webview.postMessage).not.toHaveBeenCalled();
  });

  test('routes parent-owned todos with their stable anchor metadata', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      isUserOwnedSession: () => true,
    };
    await handleSidebarChatEvent(host, {
      type: 'todoUpdate', sessionId: 'session-a', todos: [{ content: 'keep order' }],
      assistantMsgId: 'assistant-a', parentSessionId: 'parent-a', agentSessionId: 'agent-a', displayTarget: 'parent',
    } as any, webview as any);
    expect(webview.postMessage).toHaveBeenCalledWith({
      type: 'todoUpdate', todos: [{ content: 'keep order' }], anchorMessageId: 'assistant-a',
      sessionId: 'session-a', parentSessionId: 'parent-a', agentSessionId: 'agent-a', displayTarget: 'parent',
    });
  });

  test('routes background assistant metadata by event owner, not visible session', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      currentSessionId: 'session-B',
      _view: { webview },
      pendingAssistantTmpKeyBySession: new Map([['session-A', 'tmp:A']]),
      pendingLocalKeyBySession: new Map(),
      pendingAssistantTmpKeyByLocalKey: new Map(),
      activeSubagentSessionIds: new Set(),
      subagentProgressBySession: new Map(),
      uiDebugChannel: { appendLine: jest.fn() },
      markWebviewActiveTurnUpdated: jest.fn(),
      isCurrentTurnSynthetic: () => false,
      getAssistantMetaAllowedSessionIds: jest.fn((sessionId: string) => [sessionId]),
    };

    await handleSidebarChatEvent(host as any, {
      type: 'assistantMessageMeta',
      sessionId: 'session-A',
      assistantMsgId: 'msg_A',
      messageIndex: 12,
      lastText: 'A is still running',
    }, webview as any);

    expect(host.getAssistantMetaAllowedSessionIds).toHaveBeenCalledWith('session-A');
    expect(webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'assistantMessageMeta',
      sessionId: 'session-A',
      assistantMsgId: 'msg_A',
      allowedSessionIds: ['session-A'],
    }));
  });

  test('throttles duplicate background activity pulses per owned route', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(1_000);
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      _view: { webview },
      activeSubagentSessionIds: new Set(),
      subagentProgressBySession: new Map(),
    };
    const pulse = {
      type: 'backgroundActivityPulse',
      sessionId: 'session-A',
      parentSessionId: 'session-A',
      agentSessionId: 'agent-A',
      assistantMsgId: 'assistant-A',
      displayTarget: 'parent',
    } as any;

    await handleSidebarChatEvent(host, pulse, webview as any);
    jest.advanceTimersByTime(100);
    await handleSidebarChatEvent(host, pulse, webview as any);
    jest.advanceTimersByTime(150);
    await handleSidebarChatEvent(host, pulse, webview as any);

    expect(webview.postMessage).toHaveBeenCalledTimes(2);
    expect(webview.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'backgroundActivityPulse',
      sessionId: 'session-A',
      agentSessionId: 'agent-A',
    }));
  });

  test('records append user text and rotates snapshot stages before successor text is buffered', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      _view: { webview },
      recordAppendSnapshotUserMessage: jest.fn(),
      prepareAppendSnapshotHandoff: jest.fn(),
      appendAssistantBuffer: jest.fn(),
      markWebviewActiveTurnUpdated: jest.fn(),
      isCurrentTurnSynthetic: () => false,
      getAssistantMetaAllowedSessionIds: (sessionId: string) => [sessionId],
      pendingAssistantTmpKeyBySession: new Map(),
      activeSubagentSessionIds: new Set(),
      subagentProgressBySession: new Map(),
    };
    const followup = {
      kind: 'append-followup',
      mode: 'same-turn-handoff',
      sessionId: 'session-A',
      appendUserMsgId: 'msg_append',
      predecessorAssistantMsgId: 'msg_predecessor',
      assistantMsgId: 'msg_successor',
      generation: 1,
    };

    await handleSidebarChatEvent(host as any, {
      type: 'appendUserMessage',
      sessionId: 'session-A',
      rootUserMsgId: 'msg_root',
      appendUserMsgId: 'msg_append',
      text: 'follow up',
    } as any, webview as any);
    await handleSidebarChatEvent(host as any, {
      type: 'text',
      sessionId: 'session-A',
      assistantMsgId: 'msg_successor',
      appendFollowup: followup,
      text: 'OK',
    } as any, webview as any);

    expect(host.recordAppendSnapshotUserMessage).toHaveBeenCalledWith(
      'session-A', 'msg_root', 'msg_append', 'follow up',
    );
    expect(host.prepareAppendSnapshotHandoff).toHaveBeenCalledWith('session-A', followup);
    expect(host.prepareAppendSnapshotHandoff.mock.invocationCallOrder[0])
      .toBeLessThan(host.appendAssistantBuffer.mock.invocationCallOrder[0]);
    expect(host.appendAssistantBuffer).toHaveBeenCalledWith('session-A', 'OK', 'msg_successor');
  });

  test('drops ownerless asynchronous assistant events instead of using visible session', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      currentSessionId: 'session-B',
      _view: { webview },
      uiDebugChannel: { appendLine: jest.fn() },
    };

    await handleSidebarChatEvent(host as any, {
      type: 'assistantMessageMeta',
      assistantMsgId: 'msg_unknown',
    }, webview as any);
    await handleSidebarChatEvent(host as any, {
      type: 'text',
      text: 'ownerless',
    }, webview as any);

    expect(webview.postMessage).not.toHaveBeenCalled();
    expect(host.uiDebugChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining('reason=missing-event-session'),
    );
  });

  test.each([
    { type: 'error', text: 'failed' },
    { type: 'message', text: 'msg_user' },
    { type: 'files', files: [{ path: 'a.ts' }] },
  ])('drops ownerless $type events before any state mutation', async (event) => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      currentSessionId: 'visible-session',
      _view: { webview },
      uiDebugChannel: { appendLine: jest.fn() },
    };
    await handleSidebarChatEvent(host as any, event as any, webview as any);
    expect(webview.postMessage).not.toHaveBeenCalled();
    expect(host.uiDebugChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining('reason=missing-event-session'),
    );
  });

  test('anchors plan files to the event owner while another session is visible', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      currentSessionId: 'session-B',
      _view: { webview },
      activeSubagentSessionIds: new Set(),
      uiDebugChannel: { appendLine: jest.fn() },
      pickActiveFile: () => ({ file: { filePath: 'docs/plan.md' }, index: 0 }),
      tryOpenDiffForEventFile: jest.fn(),
      client: {
        isInLateDiffGrace: () => false,
        wasTurnFinishedRecently: () => false,
        getTurnAssistantMsgId: jest.fn((sessionId: string) => sessionId === 'session-A' ? 'msg_A' : 'msg_B'),
      },
    };

    await handleSidebarChatEvent(host as any, {
      type: 'files',
      sessionId: 'session-A',
      files: ['docs/plan.md'],
    } as any, webview as any);

    expect(host.client.getTurnAssistantMsgId).toHaveBeenCalledWith('session-A');
    expect(webview.postMessage).toHaveBeenCalledWith({
      type: 'planFileCard',
      files: ['docs/plan.md'],
      anchorMessageId: 'msg_A',
      sessionId: 'session-A',
    });
  });

  test('binds a user acknowledgement to its session-local pending identity', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      currentSessionId: 'session-B',
      _view: { webview },
      activeSubagentSessionIds: new Set(),
      pendingLocalKeyBySession: new Map([
        ['session-A', 'local-A'],
        ['session-B', 'local-B'],
      ]),
      clientMessageIdMap: new Map([
        ['local-A', 'internal-A'],
        ['local-B', 'internal-B'],
      ]),
      rawUserTextByLocalKey: new Map([['local-A', 'prompt A']]),
      rawUserTextByMsgId: new Map(),
      uiDebugChannel: { appendLine: jest.fn() },
      client: {
        getMessageIndex: jest.fn(() => 4),
        registerMessage: jest.fn(),
        aliasMessageId: jest.fn(),
      },
    };

    await handleSidebarChatEvent(host as any, {
      type: 'message',
      sessionId: 'session-A',
      text: 'msg_user_A',
    } as any, webview as any);

    expect(webview.postMessage).toHaveBeenCalledWith({
      type: 'userAckBind',
      sessionId: 'session-A',
      localKey: 'local-A',
      msgId: 'msg_user_A',
    });
    expect(host.pendingLocalKeyBySession.get('session-A')).toBeUndefined();
    expect(host.pendingLocalKeyBySession.get('session-B')).toBe('local-B');
    expect(host.rawUserTextByMsgId.get('msg_user_A')).toBe('prompt A');
    expect(host.client.aliasMessageId).not.toHaveBeenCalledWith('local-B', 'msg_user_A');
  });

  test('does not treat a background transport session event as user selection', async () => {
    const webview = { postMessage: jest.fn() };
    const host = {
      smartSearchSessions: { owns: () => false },
      currentSessionId: 'session-B',
      _view: { webview },
      isUserOwnedSession: (sessionId: string) => sessionId === 'session-A' || sessionId === 'session-B',
      activeSubagentSessionIds: new Set(),
      pendingBaselineTurnKey: undefined,
      uiDebugChannel: { appendLine: jest.fn() },
      client: { setSessionId: jest.fn() },
    };

    await handleSidebarChatEvent(host as any, {
      type: 'session',
      sessionId: 'session-A',
    } as any, webview as any);

    expect(host.currentSessionId).toBe('session-B');
    expect(host.client.setSessionId).not.toHaveBeenCalled();
    expect(webview.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sessionId' }),
    );
    expect(host.uiDebugChannel.appendLine).toHaveBeenCalledWith(
      expect.stringContaining('selectionMutation=false'),
    );
  });
});


test('subagent permission events bypass the generic child branch without changing session ownership', async () => {
  const webview = { postMessage: jest.fn() };
  const host = { smartSearchSessions: { owns: () => false }, _view: { webview },
    currentSessionId: 'ses_parent', activeSubagentSessionIds: new Set(['ses_child']),
    subagentProgressBySession: new Map([['ses_child', { parentSessionId: 'ses_parent' }]]) };
  await handleSidebarChatEvent(host, { type: 'permissionRequest', sessionId: 'ses_child', permissionId: 'per_a',
    requestId: 'per_a', permission: 'read', patterns: ['fixture.txt'] }, webview as any);
  expect(webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'permissionOverlay', sessionId: 'ses_child', permissionId: 'per_a' }));
  await handleSidebarChatEvent(host, { type: 'permissionReplied', sessionId: 'ses_child', permissionId: 'per_a', response: 'reject' }, webview as any);
  expect(webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'permissionOverlayClose', sessionId: 'ses_child', permissionId: 'per_a' }));
  expect(host.currentSessionId).toBe('ses_parent');
});


test('child question refresh reaches parent UI without entering generic child routing', async () => {
  const webview = { postMessage: jest.fn() };
  const host = { smartSearchSessions: { owns: () => false }, _view: { webview }, currentSessionId: 'ses_parent' };
  await handleSidebarChatEvent(host, { type: 'questionChanged', sessionId: 'ses_child' }, webview as any);
  expect(webview.postMessage).toHaveBeenCalledWith({ type: 'questionChanged', sessionId: 'ses_child' });
  expect(host.currentSessionId).toBe('ses_parent');
});
