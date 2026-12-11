import { createUndoRequestController } from '../undo/undo-request-controller';

function createHarness() {
  const posts: any[] = [];
  const sessions = new Map<string, any>();
  const render = jest.fn();
  let now = 100;
  const controller = createUndoRequestController({
    getSession: (id) => sessions.get(id),
    getActiveSessionId: () => 'session-a',
    getSessionRegistryInfo: (id) => ({ size: sessions.size, hasSession: sessions.has(id) }),
    isPersistenceArtifact: (_id, message) => message?.meta?.kind === 'changeList',
    upsertMessage: (session, message) => session.messagesById.set(message.id, message),
    assertInvariants: jest.fn(),
    render,
    postMessage: (message) => posts.push(message),
    setTimeout: (callback) => ({ callback }),
    clearTimeout: jest.fn(),
    now: () => now,
    random: () => 0.5,
    timeoutMs: 10_000,
  });
  return { posts, sessions, render, controller, setNow: (value: number) => { now = value; } };
}

function session(timeline: string[]): any {
  return {
    timeline,
    messagesById: new Map(timeline.map((id) => [id, { id, meta: id.startsWith('system:') ? { kind: 'changeList' } : {} }])),
    hiddenSet: new Set<string>(),
    undoNoticeKeyByOpId: new Map(),
    pendingUndoByNoticeKey: new Map(),
    segmentsByNoticeKey: new Map(),
    pendingUndo: null,
  };
}

describe('undo request controller', () => {
  test.each(['discarded', 'busy'])('rejects a stale restore click when the live segment becomes %s', (reason) => {
    const harness = createHarness(), state = session(['msg_a']);
    state.segmentsByNoticeKey.set('undo:a', { noticeKey: 'undo:a', anchorMsgId: 'msg_a',
      restoreAllowed: reason !== 'discarded' });
    state.backendTurnInFlight = reason === 'busy';
    harness.sessions.set('session-a', state);
    harness.controller.handleRestoreSegment('session-a', 'undo:a');
    expect(harness.posts.some(message => message.type === 'restoreSegment')).toBe(false);
  });
  test('sends the anchor-forward visible range with the owning session id', () => {
    const harness = createHarness();
    const state = session(['msg_pre', 'system:change', 'msg_anchor', 'msg_tail']);
    harness.sessions.set('session-a', state);
    harness.controller.handleUndoToMessage('session-a', 'msg_anchor');
    expect(harness.posts).toContainEqual(expect.objectContaining({
      type: 'undoToMessage',
      sessionId: 'session-a',
      messageId: 'msg_anchor',
      visibleMessageIds: ['msg_pre', 'msg_anchor', 'msg_tail'],
      anchorIndex: 1,
      forwardMessageIdsFromAnchor: ['msg_anchor', 'msg_tail'],
    }));
    expect(state.pendingUndo.noticeKey).toBe('system:undo:msg_anchor');
  });

  test('suspends a matching undo timeout while conflict resolution owns the operation', () => {
    const harness = createHarness();
    const state = session(['msg_anchor']);
    state.pendingUndo = { clientOpId: 'op_1', timeoutId: {}, status: 'waiting-response' };
    harness.sessions.set('session-a', state);
    expect(harness.controller.suspendTimeoutForConflictCard({ sessionId: 'session-a', operationId: 'op_1', conflictId: 'conflict', kind: 'undo' })).toBe(true);
    expect(state.pendingUndo).toMatchObject({ status: 'waiting-conflict-decision', conflictId: 'conflict', timeoutId: null });
  });

  test('times out only the still-matching pending operation', () => {
    const harness = createHarness();
    const state = session(['msg_anchor']);
    state.pendingUndo = { clientOpId: 'op_1', anchorKey: 'msg_anchor', ts: 100, status: 'waiting-response' };
    harness.sessions.set('session-a', state);
    harness.setNow(10_101);
    harness.controller.handleTimeout('session-a', 'op_1');
    expect(state.messagesById.get('system:undo-timeout:op_1')).toBeDefined();
    expect(state.pendingUndo).toBeNull();
    expect(harness.render).toHaveBeenCalledTimes(1);
  });

  test('routes restore with a fresh operation id and exact segment bounds', () => {
    const harness = createHarness();
    const state = session([]);
    state.segmentsByNoticeKey.set('system:undo:msg_a', { noticeKey: 'system:undo:msg_a', anchorMsgId: 'msg_a', endMsgId: 'msg_b' });
    harness.sessions.set('session-a', state);
    harness.controller.handleRestoreSegment('session-a', 'seg:system:undo:msg_a');
    expect(harness.posts).toContainEqual(expect.objectContaining({
      type: 'restoreSegment', sessionId: 'session-a', noticeKey: 'system:undo:msg_a', anchorMsgId: 'msg_a', endMsgId: 'msg_b',
    }));
  });
});

test('an explicit rejection clears only its matching request and cannot later time out',()=>{
 const h=createHarness(),a=session(['msg_a']),b=session(['msg_b']);h.sessions.set('session-a',a);h.sessions.set('session-b',b);
 h.controller.handleUndoToMessage('session-a','msg_a');
 const op=a.pendingUndo.clientOpId;b.pendingUndo={clientOpId:'op_b'};
 expect(h.controller.rejectPending({sessionId:'session-a',operationId:op,meta:{undoRejected:true}})).toBe(true);
 expect(a.pendingUndo).toBeNull();expect(a.pendingUndoByNoticeKey.size).toBe(0);expect(b.pendingUndo.clientOpId).toBe('op_b');
 h.setNow(20000);h.controller.handleTimeout('session-a',op);
 expect(a.timeline.some((id:string)=>id.includes('undo-timeout'))).toBe(false);
});
test('a stale or untyped rejection never cancels a different pending operation',()=>{
 const h=createHarness(),a=session(['msg_a']);h.sessions.set('session-a',a);a.pendingUndo={clientOpId:'op_current'};
 for(const reply of [{sessionId:'session-a',operationId:'op_old',meta:{undoRejected:true}},{sessionId:'session-a',operationId:'op_current'},{sessionId:'session-other',operationId:'op_current',meta:{undoRejected:true}}])expect(h.controller.rejectPending(reply)).toBe(false);
 expect(a.pendingUndo.clientOpId).toBe('op_current');
});
