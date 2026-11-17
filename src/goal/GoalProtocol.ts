/** Server owns execution; these values are read-only UI projections. */
export interface GoalState {
    id: string; objective: string; status: 'active' | 'paused' | 'complete';
    reason?: string; rounds: number; maxRounds: number; updatedAt: number;
}
export type GoalAction = ({ kind: 'set'; objective: string; criteria?: string } | { kind: 'pause' | 'resume' | 'clear' }) & { expectedGoalId?: string | null };
export interface GoalActivity {
    sessionId: string; title: string; agent?: string; lastActivityAt?: number;
    tools: Array<{ name: string; status: string }>;
}
export interface GoalRuntime {
    goalId: string; observedAt: number; available: boolean; parentRunning: boolean;
    children: GoalActivity[]; parent?: GoalActivity;
}
export interface GoalSnapshot { supported: boolean; goal: GoalState | null; runtime?: GoalRuntime }
export function parseGoal(value: unknown): GoalState | null {
    if (value === null) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Goal response');
    const v = value as Record<string, unknown>;
    if (typeof v.id !== 'string' || !v.id || typeof v.objective !== 'string' || !v.objective ||
        !['active', 'paused', 'complete'].includes(String(v.status)) ||
        !['rounds', 'maxRounds', 'updatedAt'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k]) && Number(v[k]) >= 0) ||
        !Number.isSafeInteger(v.rounds) || !Number.isSafeInteger(v.maxRounds) ||
        v.reason !== undefined && typeof v.reason !== 'string') throw new Error('Invalid Goal response');
    return { id: v.id, objective: v.objective, status: v.status as GoalState['status'], rounds: Number(v.rounds),
        maxRounds: Number(v.maxRounds), updatedAt: Number(v.updatedAt), ...(typeof v.reason === 'string' ? { reason: v.reason } : {}) };
}
export function parseGoalRuntime(value: unknown, goalId: string, sessionId: string): GoalRuntime | undefined {
    if (value === undefined) return undefined;
    const raw = value as GoalRuntime;
    const activity = (row: GoalActivity) => row && typeof row.sessionId === 'string' && /^ses_[\w-]{1,252}$/.test(row.sessionId) &&
        typeof row.title === 'string' && (row.agent === undefined || typeof row.agent === 'string') &&
        (row.lastActivityAt === undefined || typeof row.lastActivityAt === 'number' && Number.isFinite(row.lastActivityAt)) &&
        Array.isArray(row.tools) && row.tools.length <= 3 && row.tools.every(t => t && typeof t.name === 'string' && ['streaming', 'running', 'completed', 'error'].includes(t.status));
    if (!raw || raw.goalId !== goalId || typeof raw.observedAt !== 'number' || !Number.isFinite(raw.observedAt) ||
        typeof raw.available !== 'boolean' || typeof raw.parentRunning !== 'boolean' || !Array.isArray(raw.children) || raw.children.length > 128 ||
        raw.children.some(row => !activity(row) || row.sessionId === sessionId) || new Set(raw.children.map(row => row.sessionId)).size !== raw.children.length ||
        raw.parent !== undefined && (!activity(raw.parent) || raw.parent.sessionId !== sessionId)) throw new Error('Invalid Goal observation');
    return raw;
}
export function goalCommand(action: GoalAction): string {
    if (action.kind !== 'set') {
        if (!['pause', 'resume', 'clear'].includes(action.kind)) throw new Error('Invalid Goal action');
        return action.kind;
    }
    if (typeof action.objective !== 'string' || action.criteria !== undefined && typeof action.criteria !== 'string') throw new Error('Invalid Goal objective');
    const objective = action.objective.trim(), criteria = action.criteria?.trim();
    const text = objective + (criteria ? '\n\nAcceptance criteria:\n' + criteria : '');
    if (!objective || text.length > 4000 || ['pause', 'resume', 'clear'].includes(text.toLowerCase()) ||
        /^(["']).*\1$/s.test(text)) throw new Error('Enter an objective of up to 4,000 characters; reserved control words and outer quotes are not objectives.');
    return text;
}
