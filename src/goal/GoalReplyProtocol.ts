import type { SessionMessage } from '../changes/ChangeListInjection';
export interface GoalReplyScope { goalId: string; rootId: string; version?: string }
export interface GoalReply extends GoalReplyScope {
    sessionId: string; id: string; text: string; parentId: string; createdAt: number;
    observedAt: number; closed: boolean; completedAt?: number; precedingIds: string[]; version: string;
}
export function parseGoalReply(value: unknown, sessionId: string, goalId: string, rootId: string): GoalReply {
    const r = value as GoalReply, id = (v: unknown) => typeof v === 'string' && /^msg_[\w-]{1,252}$/.test(v);
    if (!r || r.sessionId !== sessionId || r.goalId !== goalId || r.rootId !== rootId || !id(r.id) || !id(r.parentId) || !id(r.rootId) ||
        typeof r.text !== 'string' || !r.text.trim() || typeof r.closed !== 'boolean' ||
        ![r.createdAt, r.observedAt].every(t => typeof t === 'number' && Number.isFinite(t) && t > 0) ||
        r.completedAt !== undefined && (typeof r.completedAt !== 'number' || !Number.isFinite(r.completedAt) || r.completedAt <= 0) ||
        r.closed && r.completedAt === undefined || typeof r.version !== 'string' || !/^[a-f0-9]{64}$/.test(r.version) ||
        !Array.isArray(r.precedingIds) || r.precedingIds.length > 4096 || !r.precedingIds.every(id) ||
        new Set(r.precedingIds).size !== r.precedingIds.length || !r.precedingIds.includes(rootId) || !r.precedingIds.includes(r.id))
        throw new Error('Invalid Goal reply identity or continuity');
    return r;
}
export function goalReplyMessage(reply: GoalReply): SessionMessage & { id: string } {
    const { text, ...receipt } = reply;
    return { id: reply.id, role: 'assistant', text, meta: { parentID: reply.parentId, timeCreated: reply.createdAt,
        ...(reply.completedAt ? { timeCompleted: reply.completedAt } : {}), isThinking: !reply.closed,
        goalReply: { ...receipt, pending: !reply.closed } } };
}
export function isPendingGoalReply(message: SessionMessage): boolean {
    const receipt = message.meta?.goalReply as Record<string, unknown> | undefined;
    return receipt?.pending === true && typeof receipt.goalId === 'string' && typeof receipt.rootId === 'string';
}
