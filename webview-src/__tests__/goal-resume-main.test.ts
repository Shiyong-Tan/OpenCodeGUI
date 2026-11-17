import vm from 'vm';
const { extractCurrentMainFunction } = require('../../scripts/chat-window-adaptive-range-harness.js');

test('the actual render projection suppresses retired Goal progress and the linked resume control, leaving canonical history intact', () => {
    const records = [{ id: 'msg_goal', role: 'user', text: 'Goal' }, { id: 'msg_old', role: 'assistant', text: 'Original final' },
        { id: 'msg_resume', role: 'user', text: '/goal resume' }, { id: 'msg_new', role: 'assistant', text: 'Continuation' },
        { id: 'msg_manual', role: 'user', text: '/goal resume' }];
    const session = { timeline: records.map(m => m.id), messagesById: new Map(records.map(m => [m.id, m])),
        hiddenSet: new Set(), segmentsByNoticeKey: new Map() };
    const lookup = jest.fn((owner: string, id: string) => owner === 'ses_A' && ['msg_resume', 'msg_old'].includes(id));
    const context = vm.createContext({ Map, Set, activeSessionId: 'ses_A', window: { __ocGoalResumeHidden: lookup },
        buildAppendChildPresentationIndex: () => new Map(), stripSystemInjections: (v: string) => v,
        stripAttachmentManifest: (v: string) => v, isAppendChildTopLevelUser: () => false,
        isAppendChainTopLevelAssistantHidden: () => false, shouldHideDcpUiMessage: () => false, sessionConflictStore: new Map() });
    vm.runInContext(extractCurrentMainFunction('function buildKeyedRenderCandidates('), context);
    const candidates = context.buildKeyedRenderCandidates(session);
    expect(candidates.filter((c: { hidden: boolean }) => !c.hidden).map((c: { key: string }) => c.key))
        .toEqual(['msg_goal', 'msg_new', 'msg_manual']);
    expect(session.timeline).toEqual(records.map(m => m.id)); expect(session.hiddenSet.size).toBe(0);
    context.activeSessionId = 'ses_B';
    expect(context.buildKeyedRenderCandidates(session).every((c: { hidden: boolean }) => !c.hidden)).toBe(true);
});

test('the actual direct append path cannot flash a known resume control back into the DOM', () => {
    const message = { id: 'msg_resume', role: 'user', text: '/goal resume' };
    const bail = jest.fn((reason: string) => ({ applied: false, reason }));
    const context = vm.createContext({ Map, chatContainer: {}, activeSessionId: 'ses_A',
        getSessionState: () => ({ timeline: ['msg_old', message.id], messagesById: new Map([[message.id, message]]) }),
        bailUserMessageAppendFastPath: bail, isHiddenControlUserText: () => false,
        window: { __ocGoalResumeHidden: (session: string, id: string) => session === 'ses_A' && id === message.id } });
    vm.runInContext(extractCurrentMainFunction('function tryAppendUserMessageFastPath('), context);
    expect(context.tryAppendUserMessageFastPath('ses_A', message.id)).toEqual({ applied: false, reason: 'hidden-control-user' });
});
