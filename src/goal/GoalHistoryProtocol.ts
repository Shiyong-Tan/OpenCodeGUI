export interface GoalHistoryIdentity { sessionId: string; id: string; goalId: string; kind: 'root' | 'resume' }
export function parseGoalHistory(value: unknown, sessionId: string): GoalHistoryIdentity[] {
    if (!Array.isArray(value) || value.length > 256) return [];
    return value.filter((v): v is GoalHistoryIdentity => !!v && v.sessionId === sessionId &&
        typeof v.id === 'string' && /^msg_[\w-]{1,252}$/.test(v.id) && typeof v.goalId === 'string' &&
        v.goalId.length > 0 && v.goalId.length < 256 && ['root', 'resume'].includes(v.kind))
        .map(({ sessionId, id, goalId, kind }) => ({ sessionId, id, goalId, kind }));
}
/** Metadata-only proof retention: sealed text, timeline and undo data stay untouched. */
export function retainGoalHistory(snapshot: unknown, sessionId: string, value: unknown): unknown {
    const doc = snapshot as { sessionId?: string; sessionData?: { messages?: Array<{ id?: string; role?: string }>; meta?: Record<string, unknown> } } | null;
    const data = doc?.sessionData;
    if (doc?.sessionId !== sessionId || !Array.isArray(data?.messages)) return snapshot;
    const users = new Set(data.messages.filter(m => m.role === 'user').map(m => m.id));
    const records = new Map(parseGoalHistory(data.meta?.goalHistory, sessionId).map(v => [v.id, v]));
    for (const proof of parseGoalHistory(value, sessionId)) if (users.has(proof.id)) records.set(proof.id, proof);
    const goalHistory = [...records.values()].slice(-256);
    if (!goalHistory.length || JSON.stringify(goalHistory) === JSON.stringify(data.meta?.goalHistory)) return snapshot;
    return { ...doc, sessionData: { ...data, meta: { ...data.meta, goalHistory } } };
}
