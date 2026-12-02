import { TurnFinalizationCoordinator } from '../continuation/TurnFinalizationCoordinator';

describe('TurnFinalizationCoordinator', () => {
    test('preserves canonical finalization ordering and identity binding', async () => {
        const calls: string[] = [];
        const posted: any[] = [];
        const coordinator = new TurnFinalizationCoordinator({
            getAssistantMessageId: () => 'msg_assistant',
            readFinalAssistantText: async (sessionId, id) => { calls.push(`read:${sessionId}:${id}`); return 'Canonical final'; },
            getProcessingStartedAt: () => 1_000,
            getProcessingCompletedAt: () => 76_000,
            getProcessingPausedAt: () => undefined,
            getProcessingPausedMs: () => 12_000,
            emitPhase: (_target, _sessionId, phase) => calls.push(`phase:${phase}`),
            postMessageIndexMap: (_target, sessionId) => calls.push(`index:${sessionId}`),
            buildIdentity: (sessionId, partial) => ({ sessionId, ...partial }),
            commitChanges: async (identity) => {
                calls.push(`commit:${identity.assistantMessageId}`);
                return { status: 'committed', msgToCommit: 'commit-a' };
            },
            finalizeBinding: async () => { calls.push('binding'); },
            resolvePendingUserUpgrade: async () => { calls.push('upgrade'); },
            promoteContinuationOwner: async () => { calls.push('promote'); },
            consolidateContinuationOwner: async () => { calls.push('consolidate'); },
            emitChangeList: async (identity) => { calls.push(`changes:${identity.commitResult?.status}`); },
            writeSnapshot: async () => { calls.push('snapshot'); },
            trackBackgroundRound: async () => { calls.push('background'); },
            clearSendInFlight: () => { calls.push('clear-in-flight'); },
            finishTurn: () => { calls.push('finish'); },
            syncTurnInFlight: () => { calls.push('sync-in-flight'); },
            runSendInitCompensation: async () => { calls.push('compensation'); },
        });
        await coordinator.finalize('session-a', { postMessage: (message) => posted.push(message) });
        expect(posted).toEqual([
            {
                type: 'chatDone',
                assistantText: 'Canonical final',
                sessionId: 'session-a',
                assistantMsgId: 'msg_assistant',
                lastAssistantMsgId: 'msg_assistant',
                processingStartedAt: 1_000,
                completedAt: 76_000,
                processingPausedAt: undefined,
                processingPausedMs: 12_000,
            },
            { type: 'turnInFlight', sessionId: 'session-a', inFlight: false },
        ]);
        expect(calls).toEqual([
            'read:session-a:msg_assistant', 'phase:stream_done', 'index:session-a', 'commit:msg_assistant', 'binding',
            'phase:commit_done', 'upgrade', 'phase:upgrade_done', 'promote', 'consolidate',
            'index:session-a', 'changes:committed', 'snapshot', 'background', 'clear-in-flight', 'finish',
            'sync-in-flight', 'phase:finalize_done', 'compensation',
        ]);
    });

    test('does nothing without a session id', async () => {
        const getAssistantMessageId = jest.fn();
        const coordinator = new TurnFinalizationCoordinator({
            getAssistantMessageId,
        } as any);
        await coordinator.finalize(undefined, { postMessage: jest.fn() });
        expect(getAssistantMessageId).not.toHaveBeenCalled();
    });
});
