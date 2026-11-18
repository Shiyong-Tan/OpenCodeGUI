import vm from 'vm';
const { extractCurrentMainFunction } = require('../../scripts/chat-window-adaptive-range-harness.js');

test('the actual send guard blocks keyboard and button submissions during a Goal without cancelling its execution', () => {
    const gate = jest.fn(), post = jest.fn(), cancel = jest.fn();
    const context = vm.createContext({ appendInputMode:null, getGoalSendBlock: () => 'Goal is running', updateSendGate: gate,
        vscode: { postMessage: post }, cancelLocalTurn: cancel });
    vm.runInContext(extractCurrentMainFunction('    function handlePrimarySendClick('), context);
    context.handlePrimarySendClick(); expect(gate).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
});

test('the actual send button shows Goal stop, disables unknown or pending actions, and restores ordinary sending', () => {
    let block = 'Goal is running', endReady = false; const attributes = new Map<string, string>();
    const button = { innerHTML: '', disabled: false, title: '', dataset: {} as Record<string,string>,
        classList: { toggle: jest.fn(), remove: jest.fn() },
        setAttribute: (k: string,v: string) => attributes.set(k,v), removeAttribute: (k: string) => attributes.delete(k) };
    const context = vm.createContext({ sendBtn: button, sendButtonSendIconHtml: 'SEND', sendButtonStopIconHtml: 'STOP',
        getGoalSendBlock: () => block, canEndActiveGoal: () => endReady, isActiveSessionBusy: () => false, appendInputMode: null,
        setSendBlockedNotice: jest.fn(), baselinePreparing: false,
        getModelStateController: () => ({ getModels: () => ['model'] }), getSessionState: () => ({}),
        activeSessionId: 'ses_A', getHeaderStateController: () => ({ isCompacting: () => false }), isSendBlockedByPendingState: () => false,
        SEND_BLOCK_NOTICE: 'pending', BASELINE_PREPARING_NOTICE: 'baseline', COMPACTION_RUNNING_NOTICE: 'compacting' });
    vm.runInContext(extractCurrentMainFunction('function syncSendButtonBusyVisual(') + '\n' + extractCurrentMainFunction('function updateSendGate('), context);
    context.updateSendGate(); expect(button.disabled).toBe(true); expect(button.innerHTML).toBe('SEND');
    expect(button.title).toBe(block); endReady = true; context.updateSendGate();
    expect(button.disabled).toBe(false); expect(button.innerHTML).toBe('STOP'); expect(button.title).toBe('End goal');
    expect(button.classList.toggle).toHaveBeenLastCalledWith('is-busy', true);
    endReady = false; context.updateSendGate(); expect(button.disabled).toBe(true);
    block = ''; context.updateSendGate();
    expect(button.disabled).toBe(false); expect(button.innerHTML).toBe('SEND'); expect(button.title).toBe(''); expect(attributes.has('aria-label')).toBe(false);
});

test('Goal stop click delegates to End goal and never falls through to normal send or session cancellation', () => {
    const end = jest.fn(), preventDefault = jest.fn(), stopImmediatePropagation = jest.fn();
    const context = vm.createContext({ appendInputMode:null, activeSessionId:'ses_A', window:{ __ocGoalEnd:{ canEnd:(id: string)=>id==='ses_A', end } } });
    vm.runInContext(extractCurrentMainFunction('function handleGoalEndClick('),context);
    context.handleGoalEndClick({preventDefault,stopImmediatePropagation});
    expect(end).toHaveBeenCalledWith('ses_A'); expect(preventDefault).toHaveBeenCalledTimes(1); expect(stopImmediatePropagation).toHaveBeenCalledTimes(1);
    context.activeSessionId='ses_B'; context.handleGoalEndClick({preventDefault,stopImmediatePropagation}); expect(end).toHaveBeenCalledTimes(1);
});

test('explicit Goal Append keeps its send arrow, keyboard submission and original append routing ahead of End goal', () => {
    let allowed = true;
    const append = jest.fn(() => true), end = jest.fn(), exit = jest.fn();
    const attributes = new Map(), button = { innerHTML:'', disabled:false, title:'', dataset:{goalBlocked:'true'},
        classList:{toggle:jest.fn(),remove:jest.fn()},setAttribute:(k: string,v: string)=>attributes.set(k,v),removeAttribute:(k: string)=>attributes.delete(k),click:jest.fn() };
    const context = vm.createContext({sendBtn:button,sendButtonSendIconHtml:'SEND',sendButtonStopIconHtml:'STOP',activeSessionId:'ses_A',
        window:{__ocGoalEnd:{canEnd:()=>true,end}},appendInputMode:{sessionId:'ses_A',rootUserKey:'msg_goal'},
        getGoalSendBlock:()=> 'Goal is running', isActiveSessionBusy:()=>true,canSendAppendFromInput:()=>allowed,
        submitAppendMessage:append,exitAppendInputMode:exit,input:{value:'Additional requirement'},setSendBlockedNotice:jest.fn(),SEND_BLOCK_NOTICE:'pending'});
    for (const marker of ['function canEndActiveGoal(','function handleGoalEndClick(','function syncSendButtonBusyVisual(','function updateSendGate(','    function handlePrimarySendClick('])
        vm.runInContext(extractCurrentMainFunction(marker),context);
    context.updateSendGate(); expect(button.innerHTML).toBe('SEND'); expect(button.disabled).toBe(false); expect(button.title).toBe('');
    const event = {preventDefault:jest.fn(),stopImmediatePropagation:jest.fn()}; context.handleGoalEndClick(event);
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled(); expect(end).not.toHaveBeenCalled();
    button.click.mockImplementation(()=>context.handlePrimarySendClick());
    vm.runInContext('this.keyboardSend = '+extractCurrentMainFunction('        onSend: () => {').replace('onSend:',''),context);
    context.keyboardSend(); expect(append).toHaveBeenCalledWith('ses_A','msg_goal','Additional requirement'); expect(exit).toHaveBeenCalledTimes(1);
    allowed=false; context.updateSendGate(); expect(button.disabled).toBe(true); context.handlePrimarySendClick(); expect(append).toHaveBeenCalledTimes(1);
    expect(end).not.toHaveBeenCalled();
});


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
    expect(lookup).toHaveBeenCalledWith('ses_A', 'msg_goal', undefined, 'user');
    expect(lookup).toHaveBeenCalledWith('ses_A', 'msg_old', undefined, 'assistant');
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

test('a blocked Goal submission cannot reuse the previous Goal user anchor or become an Append', () => {
    const host = { busy: () => false, lastSubmission: 'local-previous' as string | undefined };
    const input = { value: 'Saved draft' }, send = jest.fn();
    const attachments = { getItems: () => [], clear: jest.fn(), replace: jest.fn() };
    const contextState = { getContextItems: () => [], getFileRefs: () => [], clear: jest.fn() };
    const context = vm.createContext({ window: { __ocGoalHost: host }, input, appendInputMode: null,
        getComposerContextStateController: () => contextState, getAttachmentStateController: () => attachments,
        handlePrimarySendClick: send, renderAttachments: jest.fn(), renderContextTokens: jest.fn(),
        activeSessionId: 'ses_A', getSessionState: () => ({}), captureSessionComposerState: jest.fn() });
    const start = extractCurrentMainFunction('        start: (action) => {').replace('start:', '');
    vm.runInContext('this.startGoal = ' + start, context);
    expect(context.startGoal({ kind: 'set', objective: 'New work' })).toBe(false);
    expect(input.value).toBe('Saved draft'); expect(host.lastSubmission).toBeUndefined();
    context.appendInputMode = { sessionId: 'ses_A', rootUserKey: 'msg_goal' }; send.mockClear();
    expect(context.startGoal({ kind: 'set', objective: 'New work' })).toBe(false);
    expect(send).not.toHaveBeenCalled(); expect(input.value).toBe('Saved draft');
    context.appendInputMode = null;
    send.mockImplementation(() => { host.lastSubmission = 'local-fresh'; });
    expect(context.startGoal({ kind: 'set', objective: 'New work' })).toBe('local-fresh');
});
