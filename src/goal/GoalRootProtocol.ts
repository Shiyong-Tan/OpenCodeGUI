import type { SessionMessage } from '../changes/ChangeListInjection';
export interface GoalRootRecovery {
    sessionId: string; goalId: string; id: string; text: string; createdAt: number;
    orderedIds: string[]; genesis: boolean;
}
export function parseGoalRoot(value: unknown, sessionId: string, goalId: string): GoalRootRecovery {
    const r = value as GoalRootRecovery, nativeId = (v: unknown) => typeof v === 'string' && /^msg_[\w-]{1,252}$/.test(v);
    if (!r || r.sessionId !== sessionId || r.goalId !== goalId || typeof r.goalId !== 'string' || !r.goalId || r.goalId.length > 255 || !nativeId(r.id) || typeof r.text !== 'string' || !r.text.trim() ||
        r.text.length > 4000 || typeof r.createdAt !== 'number' || !Number.isFinite(r.createdAt) || r.createdAt <= 0 ||
        typeof r.genesis !== 'boolean' || !Array.isArray(r.orderedIds) || r.orderedIds.length > 4096 || !r.orderedIds.every(nativeId) ||
        !r.orderedIds.includes(r.id) || new Set(r.orderedIds).size !== r.orderedIds.length) throw Error('Invalid Goal root recovery proof');
    return r;
}
/** Return the sole proven gap; existing visible native records cannot change their relative order. */
export function goalRootPosition(timeline: string[], root: GoalRootRecovery): number | undefined {
    if (timeline.includes(root.id)) return;
    const proof = root.orderedIds, at = proof.indexOf(root.id);
    const known = timeline.filter(id => id.startsWith('msg_') && proof.includes(id));
    const before = known.filter(id => proof.indexOf(id) < at).at(-1), after = known.find(id => proof.indexOf(id) > at);
    if (!before && !root.genesis || !before && !after) return;
    const start = before ? timeline.indexOf(before) + 1 : 0, end = after ? timeline.indexOf(after) : timeline.length;
    if (!after && start !== end) return;
    if (start > end || timeline.slice(start, end).some(id => id.startsWith('msg_'))) return;
    const positions = known.map(id => proof.indexOf(id));
    if (positions.some((n,i) => i > 0 && n <= positions[i-1])) return;
    return end;
}
export function goalRootMessage(root: GoalRootRecovery): SessionMessage & { id: string } {
    const { text, ...proof } = root;
    return { id: root.id, role: 'user', text, meta: { timeCreated: root.createdAt, goalRootRecovery: proof } };
}
