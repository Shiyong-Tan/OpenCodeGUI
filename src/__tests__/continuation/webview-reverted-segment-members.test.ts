const { segmentDisplayMembers } = require('../../../webview-src/undo/segment-display-members');
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
const { createSegmentTopology } = require('../../../webview-src/features/segments/segment-topology');

const createUndoRequestController = require('../../../webview-src/undo/undo-request-controller').createUndoRequestController;
const createSessionEventRouter = require('../../../webview-src/continuation/session-event-router').createSessionEventRouter;
const createSessionRenderScheduler = require('../../../webview-src/continuation/session-render-scheduler').createSessionRenderScheduler;
const createAppendSnapshotController = require('../../../webview-src/continuation/append-snapshot-controller').createAppendSnapshotController;

function loadSegmentHarness() {
    const mainPath = path.join(__dirname, '../../../media/main.js');
    const source = fs.readFileSync(mainPath, 'utf8');
    const start = source.indexOf('function computeMemberMsgIdsFromTimeline');
    const end = source.indexOf('function getAnchorOrder');
    if (start < 0 || end < 0 || end <= start) {
        throw new Error('Could not locate segment helper block in media/main.js');
    }

    const posts: any[] = [];
    const sessions = new Map<string, any>();
    const context: any = {
        console,
        Date,
        Map,
        Set,
        Array,
        vscode: {
            postMessage: (message: any) => posts.push(message),
        },
        window: {
            __ocUndo: { segmentDisplayMembers },
            __oc: {
                renderFromState: jest.fn(),
            },
        },
        getSessionState: (sessionId: string) => sessions.get(sessionId),
        formatList: (items: unknown[]) => JSON.stringify(items),
        messageIdentityStore: { store: (messages: Map<string, unknown>, message: { id: string }) => messages.set(message.id, message) },
    };
    context.segmentTopology = createSegmentTopology({
        debug: (payload: string[]) => posts.push({ type: 'ui-debug', payload }), now: () => 100,
    });
    vm.createContext(context);
    vm.runInContext(source.slice(start, end), context);
    const restoreStart = source.indexOf("case 'restoredSegment': {");
    const restoreEnd = source.indexOf("case 'revertedSegmentState':", restoreStart);
    context.getEventSessionId = (message: any) => message.sessionId;
    context.renderIfActive = jest.fn();
    context.scrollToBottom = jest.fn();
    vm.runInContext(`this.receiveRestore = function(message) { switch(message.type) {
        ${source.slice(restoreStart, restoreEnd)} } };`, context);
    return { context, posts, sessions };
}

function createSession(timeline: string[]): any {
    return {
        timeline: [...timeline],
        messagesById: new Map(timeline.map((id, index) => [id, { id, order: index }])),
        hiddenSet: new Set<string>(),
        segmentsByNoticeKey: new Map(),
        undoNoticeKeyByOpId: new Map(),
        pendingUndoByNoticeKey: new Map(),
        clientKeyToServerId: new Map(),
        serverIdToClientKey: new Map(),
    };
}

function loadUndoSenderHarness() {
    const mainPath = path.join(__dirname, '../../../media/main.js');
    const source = fs.readFileSync(mainPath, 'utf8');
    const start = source.indexOf('function isHydrationPersistenceArtifact');
    const end = source.indexOf('function createOperationId');
    if (start < 0 || end < 0 || end <= start) {
        throw new Error('Could not locate undo sender helper block in media/main.js');
    }

    const posts: any[] = [];
    const sessions = new Map<string, any>();
    const renderFromState = jest.fn();
    const context: any = {
        console,
        Date,
        Math,
        Map,
        Set,
        Array,
        activeSessionId: 'ses_A',
        sessionsById: sessions,
        sessionStore: {
            entries: () => sessions.entries(),
            getRegistryInfo: (sessionId: string) => ({ size: sessions.size, hasSession: sessions.has(sessionId) }),
        },
        hydrationStateController: {
            isPersistenceArtifact: (id: unknown, message: any) => (
                (typeof id === 'string' && (id.startsWith('system:snapshot:') || id.startsWith('system:changeList:')))
                || message?.meta?.kind === 'snapshotNotice'
                || message?.meta?.kind === 'changeList'
            ),
        },
        vscode: {
            postMessage: (message: any) => posts.push(message),
        },
        getSessionState: (sessionId: string) => sessions.get(sessionId),
        upsertMessage: (session: any, message: any) => session.messagesById.set(message.id, message),
        assertInvariants: jest.fn(),
        setTimeout: jest.fn(),
        clearTimeout: jest.fn(),
        logTimelineSnapshot: jest.fn(),
        window: {
            __oc: {
                renderFromState,
            },
            __ocUndo: {
                createUndoRequestController,
            },
            __ocContinuation: {
                createSessionEventRouter,
                createSessionRenderScheduler,
                createAppendSnapshotController,
                createSessionSelectionController: () => ({
                    select: jest.fn(),
                }),
                selectAssistantUpgradeCandidate: jest.fn(),
                createTurnLifecycleController: () => ({}),
                createMessageIdentityStore: () => {
                  const ensure = (message: any) => {
                        message.meta = {
                            ...(message.meta || {}),
                            identity: message.meta?.identity || { entityId: `entity:${message.id || 'test'}` },
                        };
                        return message.meta.identity;
                  };
                  return {
                    ensure,
                    store: (messagesById: Map<string, any>, message: any) => {
                      ensure(message);
                      messagesById.set(message.id, message);
                      return message;
                    },
                  };
                },
                createMessageRekeyController: () => ({
                    rekey: jest.fn(),
                }),
            },
        },
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.suspendUndoTimeoutForConflictCard = suspendUndoTimeoutForConflictCard;`, context);
    return { context, posts, sessions, renderFromState };
}

describe('WebView revertedSegment explicit member handling', () => {
    it('keeps canonical order through collapse, expansion, restoration and duplicate acknowledgements', () => {
        const { context, sessions } = loadSegmentHarness();
        const order = ['msg_pre', 'msg_user', 'msg_reply', 'msg_tail'];
        const session = createSession(order);
        const other = createSession(['msg_other']);
        sessions.set('ses_A', session); sessions.set('ses_B', other);
        context.applyRevertedSegmentPayload('ses_A', { startMessageId: 'msg_user', endMessageId: 'msg_reply',
            messageIds: ['msg_user', 'msg_reply'], applied: true }, 'undo:one');
        const segment = session.segmentsByNoticeKey.get('undo:one');
        expect([...session.hiddenSet]).toEqual(['msg_user', 'msg_reply']);
        segment.collapsed = false; context.rebuildHiddenSetFromTimeline(session);
        // Expansion renders members inside the segment, never again as top-level messages.
        expect([...session.hiddenSet]).toEqual(['msg_user', 'msg_reply']);
        segment.collapsed = true; context.rebuildHiddenSetFromTimeline(session);
        expect(session.timeline).toEqual(order);
        const ack = { type: 'restoredSegment', sessionId: 'ses_A', noticeKey: 'undo:one', applied: true };
        context.receiveRestore(ack); context.receiveRestore(ack);
        expect(session.timeline).toEqual(order);
        expect([...session.hiddenSet]).toEqual([]);
        expect(session.segmentsByNoticeKey.size).toBe(0);
        expect(other.timeline).toEqual(['msg_other']);
        expect(other.hiddenSet.size).toBe(0);
    });

    it('restores an outer range without reviving discarded nested messages, including after hydration', () => {
        const { context, sessions } = loadSegmentHarness();
        const order = ['msg_pre', 'msg_a', 'msg_b', 'msg_c', 'msg_d', 'msg_tail'];
        const session = createSession(order); sessions.set('ses_A', session);
        const child = { noticeKey: 'undo:discarded', anchorMsgId: 'msg_b', endMsgId: 'msg_c',
            memberMsgIds: ['msg_b', 'msg_c'], applied: true, restoreAllowed: false, collapsed: true };
        const outer = { startMessageId: 'msg_a', endMessageId: 'msg_d',
            messageIds: ['msg_a', 'msg_b', 'msg_c', 'msg_d'], mergedInvalidSegments: [child], applied: true };
        context.applyRevertedSegmentPayload('ses_A', outer, 'undo:outer');
        const saved = JSON.parse(JSON.stringify([...session.segmentsByNoticeKey.values()]));
        session.segmentsByNoticeKey.clear(); session.hiddenSet.clear();
        context.upsertUndoPlaceholder(session, 'undo:outer', 'msg_a', 'msg_d', true);
        context.applyHydratedSegments(session, saved, true);
        expect(session.timeline[1]).toBe('system:undo-seg:undo:outer');
        context.receiveRestore({ type: 'restoredSegment', sessionId: 'ses_A', noticeKey: 'undo:outer', applied: true });
        expect(session.segmentsByNoticeKey.get('undo:discarded')).toMatchObject({ restoreAllowed: false });
        expect([...session.hiddenSet]).toEqual(['msg_b', 'msg_c']);
        expect(session.timeline.filter((id: string) => !id.startsWith('system:'))).toEqual(
            ['msg_pre', 'msg_a', 'msg_c', 'msg_d', 'msg_tail']);
        expect(session.messagesById.has('msg_b')).toBe(true);
        expect(session.messagesById.has('msg_c')).toBe(true);
    });

    it('leaves a collapsed segment intact when restoration fails', () => {
        const { context, sessions } = loadSegmentHarness();
        const session = createSession(['msg_a', 'msg_b']); sessions.set('ses_A', session);
        context.applyRevertedSegmentPayload('ses_A', { startMessageId: 'msg_a', endMessageId: 'msg_b',
            messageIds: ['msg_a', 'msg_b'] }, 'undo:one');
        context.receiveRestore({ type: 'restoredSegment', sessionId: 'ses_A', noticeKey: 'undo:one', applied: false });
        expect([...session.hiddenSet]).toEqual(['msg_a', 'msg_b']);
        expect(session.segmentsByNoticeKey.has('undo:one')).toBe(true);
    });

    it('uses explicit messageIds even when anchor/end timeline indices are inverted', () => {
        const { context, posts, sessions } = loadSegmentHarness();
        const session = createSession(['msg_pre', 'msg_end', 'msg_mid', 'msg_anchor', 'msg_tail']);
        sessions.set('ses_A', session);

        context.applyRevertedSegmentPayload('ses_A', {
            startMessageId: 'msg_anchor',
            endMessageId: 'msg_end',
            messageIds: ['msg_anchor', 'msg_tail'],
            applied: true,
        }, 'system:undo:msg_anchor');

        const segment = session.segmentsByNoticeKey.get('system:undo:msg_anchor');
        expect(segment.memberMsgIds).toEqual(['msg_anchor', 'msg_tail']);
        expect(segment.memberMsgIds).not.toContain('msg_pre');
        expect(session.hiddenSet.has('msg_pre')).toBe(false);
        expect(posts).toContainEqual(expect.objectContaining({
            type: 'ui-debug',
            payload: expect.arrayContaining(['[WV][SEG_MEMBERS]', 'source=explicit', 'count=2']),
        }));
    });

    it('keeps legacy timeline fallback when messageIds are absent and anchor/end order is normal', () => {
        const { context, posts, sessions } = loadSegmentHarness();
        const session = createSession(['msg_pre', 'msg_anchor', 'msg_mid', 'msg_end']);
        sessions.set('ses_A', session);

        context.applyRevertedSegmentPayload('ses_A', {
            startMessageId: 'msg_anchor',
            endMessageId: 'msg_end',
            applied: true,
        }, 'system:undo:msg_anchor');

        const segment = session.segmentsByNoticeKey.get('system:undo:msg_anchor');
        expect(segment.memberMsgIds).toEqual(['msg_anchor', 'msg_mid', 'msg_end']);
        expect(posts).toContainEqual(expect.objectContaining({
            type: 'ui-debug',
            payload: expect.arrayContaining(['[WV][SEG_MEMBERS]', 'source=timeline', 'count=3']),
        }));
    });

    it('drops legacy inverted anchor/end ranges when explicit messageIds are absent', () => {
        const { context, posts, sessions } = loadSegmentHarness();
        const session = createSession(['msg_pre', 'msg_end', 'msg_mid', 'msg_anchor']);
        sessions.set('ses_A', session);

        context.applyRevertedSegmentPayload('ses_A', {
            startMessageId: 'msg_anchor',
            endMessageId: 'msg_end',
            applied: true,
        }, 'system:undo:msg_anchor');

        expect(session.segmentsByNoticeKey.has('system:undo:msg_anchor')).toBe(false);
        expect(session.hiddenSet.size).toBe(0);
        expect(posts).toContainEqual(expect.objectContaining({
            type: 'ui-debug',
            payload: expect.arrayContaining(['[WV][SEG_MEMBERS]', 'source=timeline', 'inverted-range-drop']),
        }));
    });
});

describe('WebView undoToMessage visible range payload', () => {
    it('sends anchor-forward visible msg ids excluding pre-anchor and system ids', () => {
        const { context, posts, sessions } = loadUndoSenderHarness();
        const session = createSession([
            'msg_pre',
            'system:changeList:1',
            'msg_anchor',
            'system:undo:msg_anchor',
            'msg_tail',
            'system:snapshot:1',
            'msg_hidden',
        ]);
        session.hiddenSet.add('msg_hidden');
        session.messagesById.set('system:changeList:1', { id: 'system:changeList:1', meta: { kind: 'changeList' } });
        session.messagesById.set('system:undo:msg_anchor', { id: 'system:undo:msg_anchor', meta: { kind: 'undoNotice' } });
        session.messagesById.set('system:snapshot:1', { id: 'system:snapshot:1', meta: { kind: 'snapshotNotice' } });
        sessions.set('ses_A', session);

        context.handleUndoToMessage('ses_A', 'msg_anchor');

        const undoMessage = posts.find((message) => message?.type === 'undoToMessage');
        expect(undoMessage).toEqual(expect.objectContaining({
            sessionId: 'ses_A',
            messageId: 'msg_anchor',
            visibleMessageIds: ['msg_pre', 'msg_anchor', 'msg_tail'],
            anchorIndex: 1,
            forwardMessageIdsFromAnchor: ['msg_anchor', 'msg_tail'],
        }));
        expect(undoMessage.forwardMessageIdsFromAnchor).not.toContain('msg_pre');
        expect(undoMessage.forwardMessageIdsFromAnchor).not.toContain('system:undo:msg_anchor');
        expect(posts).toContainEqual(expect.objectContaining({
            type: 'ui-debug',
            payload: expect.arrayContaining(['[WV][UNDO_RANGE_TX]', 'sessionId=ses_A', expect.stringContaining('anchorIndex=1')]),
        }));
    });

    it('keeps normal unanswered undo requests timing out', () => {
        const { context, posts, sessions, renderFromState } = loadUndoSenderHarness();
        const session = createSession(['msg_anchor']);
        session.pendingUndo = {
            clientOpId: 'op_undo_1',
            anchorKey: 'msg_anchor',
            noticeKey: 'system:undo:msg_anchor',
            ts: Date.now() - 10001,
            status: 'waiting-response',
        };
        session.pendingUndoByNoticeKey.set('system:undo:msg_anchor', {
            clientOpId: 'op_undo_1',
            noticeKey: 'system:undo:msg_anchor',
        });
        sessions.set('ses_A', session);

        context.handleUndoTimeout('ses_A', 'op_undo_1');

        expect(session.pendingUndo).toBeNull();
        expect(session.messagesById.get('system:undo-timeout:op_undo_1')).toEqual(expect.objectContaining({
            meta: expect.objectContaining({ kind: 'undoTimeout', opId: 'op_undo_1' }),
        }));
        expect(renderFromState).toHaveBeenCalled();
        expect(posts).toContainEqual(expect.objectContaining({
            type: 'ui-debug',
            payload: expect.arrayContaining(['undo', 'timeout', 'clientOpId', 'op_undo_1']),
        }));
    });

    it('suspends undo timeout while a matching conflict card is waiting for decision', () => {
        const { context, posts, sessions } = loadUndoSenderHarness();
        const timeoutId = { id: 'timer' };
        const session = createSession(['msg_anchor']);
        session.pendingUndo = {
            clientOpId: 'op_undo_2',
            anchorKey: 'msg_anchor',
            noticeKey: 'system:undo:msg_anchor',
            ts: Date.now() - 10001,
            status: 'waiting-response',
            timeoutId,
        };
        sessions.set('ses_A', session);

        const suspended = context.suspendUndoTimeoutForConflictCard({
            type: 'conflictCard',
            sessionId: 'ses_A',
            operationId: 'op_undo_2',
            conflictId: 'conflict_1',
            kind: 'undo',
        });
        context.handleUndoTimeout('ses_A', 'op_undo_2');

        expect(suspended).toBe(true);
        expect(context.clearTimeout).toHaveBeenCalledWith(timeoutId);
        expect(session.pendingUndo).toEqual(expect.objectContaining({
            clientOpId: 'op_undo_2',
            status: 'waiting-conflict-decision',
            conflictId: 'conflict_1',
            timeoutId: null,
        }));
        expect(session.messagesById.has('system:undo-timeout:op_undo_2')).toBe(false);
        expect(posts).toContainEqual(expect.objectContaining({
            type: 'ui-debug',
            payload: expect.arrayContaining(['undo', 'timeout-skip-conflict', 'clientOpId', 'op_undo_2']),
        }));
    });
});

it('outer restore retains a three-level nested tree across hydration and later restores',()=>{
 const {context,sessions}=loadSegmentHarness();const order=['msg_a','msg_b','msg_c','msg_d'];
 const session=createSession(order);sessions.set('ses_A',session);
 const grand={noticeKey:'undo:grand',anchorMsgId:'msg_c',endMsgId:'msg_c',memberMsgIds:['msg_c'],restoreAllowed:false,collapsed:false};
 const child={noticeKey:'undo:child',anchorMsgId:'msg_b',endMsgId:'msg_c',memberMsgIds:['msg_b','msg_c'],restoreAllowed:true,collapsed:false,mergedInvalidSegments:[grand]};
 context.applyRevertedSegmentPayload('ses_A',{startMessageId:'msg_a',endMessageId:'msg_d',messageIds:order,mergedInvalidSegments:[child],applied:true},'undo:outer');
 const saved=JSON.parse(JSON.stringify([...session.segmentsByNoticeKey.values()]));
 session.segmentsByNoticeKey.clear();context.applyHydratedSegments(session,saved,true);
 context.receiveRestore({type:'restoredSegment',sessionId:'ses_A',noticeKey:'undo:outer',applied:true});
 const kept=session.segmentsByNoticeKey.get('undo:child');
 expect(kept).toMatchObject({restoreAllowed:true,collapsed:false,mergedInvalidSegments:[expect.objectContaining({noticeKey:'undo:grand',collapsed:false})]});
 expect([...session.hiddenSet]).toEqual(['msg_b','msg_c']);
 context.receiveRestore({type:'restoredSegment',sessionId:'ses_A',noticeKey:'undo:child',applied:true});
 expect([...session.hiddenSet]).toEqual(['msg_c']);
 expect(session.segmentsByNoticeKey.get('undo:grand')).toMatchObject({restoreAllowed:false,collapsed:false});
});

it('new outer Undo nests an existing restorable segment instead of swallowing its receipt',()=>{
 const {context}=loadSegmentHarness();const source=fs.readFileSync(path.join(__dirname,'../../../media/main.js'),'utf8');
 const start=source.indexOf('                    // Merge with any placeholders after anchor within the final range');
 const end=source.lastIndexOf('                    if (mergeApplied) {',source.indexOf('                        endForUpsert = finalEndMsgId;',start));
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 const session=createSession(['msg_a','system:undo-seg:inner','msg_c','msg_d']);
 const grand={noticeKey:'grand',anchorMsgId:'msg_c',endMsgId:'msg_c',memberMsgIds:['msg_c'],restoreAllowed:false};
 const inner={noticeKey:'inner',anchorMsgId:'msg_b',endMsgId:'msg_c',memberMsgIds:['msg_b','msg_c'],applied:true,restoreAllowed:true,collapsed:false,mergedInvalidSegments:[grand]};
 session.segmentsByNoticeKey.set('inner',inner);
 Object.assign(context,{sessionId:'ses_A',session,endForUpsert:'msg_d',memberMsgIds:['msg_a','msg_d'],segPayload:{},normalizedAnchorForUpsert:'msg_a',upsertNoticeKey:'outer'});
 vm.runInContext(source.slice(start,end)+';this.merged=mergedInvalidSegments;',context);
 expect(context.merged).toEqual([expect.objectContaining({noticeKey:'inner',restoreAllowed:true,collapsed:false,mergedInvalidSegments:[expect.objectContaining({noticeKey:'grand'})]})]);
});
