import { BackendOperationError } from '../transport/protocol/BackendContract';
import { identity, object } from '../transport/protocol/V2Codec';
import { V2Transport } from '../transport/protocol/V2Transport';
import { parseGoal, goalCommand, type GoalAction, type GoalSnapshot } from './GoalProtocol';
/** Native RPC is a POST read. Never retry commands or emulate Goal with chat prompts. */
export class V2GoalAdapter {
    constructor(private readonly transport: V2Transport) {}
    async read(sessionId: string): Promise<GoalSnapshot> {
        if (sessionId) identity(sessionId, 'ses_');
        // The built-in Goal is absent from command.list on 2.2.1. Its schema
        // accepts an empty session string for this read-only capability probe.
        try {
            const result = object(await this.transport.request('POST', '/api/rpc/opencode.goal/get?directory=' +
                encodeURIComponent(this.transport.connection.directory), { input: { sessionID: sessionId } }));
            return { supported: true, goal: parseGoal(result.output) };
        } catch (error) {
            if (error instanceof BackendOperationError && (error.reason === 'unsupported' || error.reason === 'rejected' && error.status === 400)) return { supported: false, goal: null };
            throw error;
        }
    }
    async command(sessionId: string, action: GoalAction, expectedGoalId = action.expectedGoalId): Promise<void> {
        const id = identity(sessionId, 'ses_'), text = goalCommand(action);
        const current = await this.read(id);
        if (expectedGoalId !== undefined && (current.goal?.id ?? null) !== expectedGoalId) throw new Error('Goal changed; refresh before trying again.');
        if (!current.supported) throw new Error('This OpenCode service does not provide Goal.');
        if (action.kind === 'pause' && current.goal?.status !== 'active' ||
            action.kind === 'resume' && current.goal?.status !== 'paused' ||
            action.kind === 'clear' && !current.goal) throw new Error('Goal changed; refresh before trying again.');
        await this.transport.request('POST', `/api/session/${encodeURIComponent(id)}/command`, { name: 'goal', text });
    }
}
