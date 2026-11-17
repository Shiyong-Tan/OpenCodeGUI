import type { GoalAction, GoalSnapshot } from './GoalProtocol';
export interface GoalCommandHost {
    read(sessionId: string): Promise<GoalSnapshot>;
    command(sessionId: string, action: GoalAction, expectedGoalId?: string): Promise<void>;
}
/** Per-session single-flight commands. Selection never owns or cancels server work. */
export class GoalCommandController {
    private readonly pending = new Set<string>();
    constructor(private readonly host: GoalCommandHost) {}
    async handle(data: Record<string, unknown>, post: (value: unknown) => void): Promise<void> {
        const sessionId = data.sessionId, requestId = data.requestId;
        if (typeof sessionId !== 'string' || (sessionId !== '' && !/^ses_[\w-]{1,252}$/.test(sessionId)) ||
            typeof requestId !== 'string' || requestId.length > 256) return;
        const mutation = data.type === 'goalCommand';
        let acquired = false;
        try {
            if (mutation) {
                if (!sessionId) throw new Error('Missing Goal session');
                if (this.pending.has(sessionId)) throw new Error('A Goal command is already pending. Refresh its state before retrying.');
                const action = data.action as GoalAction | undefined;
                if (!action || typeof action !== 'object' || !['pause', 'clear'].includes(action.kind)) throw new Error('Invalid Goal action');
                if (data.expectedGoalId !== undefined && typeof data.expectedGoalId !== 'string') throw new Error('Invalid Goal identity');
                this.pending.add(sessionId); acquired = true;
                await this.host.command(sessionId, action, data.expectedGoalId as string | undefined);
            }
            const snapshot = await this.host.read(sessionId);
            post({ type: 'goalState', sessionId, requestId, ...snapshot });
        } catch (error) {
            post({ type: 'goalState', sessionId, requestId,
                error: error instanceof Error ? error.message : 'Goal request failed. Refresh before retrying.' });
        } finally { if (acquired) this.pending.delete(sessionId); }
    }
}
