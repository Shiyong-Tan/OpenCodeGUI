import { preserveBackgroundRootRepairs } from '../background/BackgroundRootRepair';
import { preserveBackgroundRounds } from '../background/BackgroundSnapshot';
import type { SessionMessage } from '../changes/ChangeListInjection';
import { goalReplyMessage, parseGoalReply, type GoalReply } from './GoalReplyProtocol';
import { retainGoalHistory } from './GoalHistoryProtocol';
import { preserveGoalRoots } from './GoalRootSnapshot';
interface Document {
    sessionId?: string; exportedAt?: number;
    sessionData?: { messages?: SessionMessage[]; meta?: Record<string, unknown>; segments?: unknown[]; [key: string]: unknown };
    [key: string]: unknown;
}
/** Append a native-proven suffix or fill its already-visible backing record; never replace a sealed prefix. */
export function appendGoalReply(snapshot: unknown, reply: GoalReply): unknown {
    const doc = snapshot as Document | null, data = doc?.sessionData;
    if (!reply.closed || !data || doc?.sessionId !== reply.sessionId || !Array.isArray(data.messages)) return snapshot;
    const messages = data.messages;
    if (messages.some(m => m.id === reply.id)) return snapshot;
    const explicit = data.meta?.timelineMessageIds;
    const timeline = Array.isArray(explicit) ? explicit.filter((id): id is string => typeof id === 'string') : messages.map(m => m.id).filter((id): id is string => !!id);
    if (!timeline.includes(reply.rootId) || !messages.some(m => m.id === reply.rootId && m.role === 'user') ||
        JSON.stringify(data.segments || []).includes(JSON.stringify(reply.id))) return snapshot;
    const backing = data.meta?.segmentBackingMessageIds;
    if (Array.isArray(backing) && backing.includes(reply.id)) return snapshot;
    const declared = timeline.includes(reply.id);
    const boundary = [...timeline].reverse().find(id => id.startsWith('msg_'));
    const before = boundary ? reply.precedingIds.indexOf(boundary) : -1;
    if (!declared && (before < 0 || before >= reply.precedingIds.indexOf(reply.id))) return snapshot;
    return { ...doc, exportedAt: Date.now(), sessionData: { ...data,
        messages: [...messages, goalReplyMessage(reply)],
        meta: { ...data.meta, timelineMessageIds: declared ? timeline : [...timeline, reply.id] } } };
}
/** A stale normal snapshot write must retain a concurrently committed, proven Goal suffix. */
export function preserveGoalReplySuffix(previous: unknown, next: unknown): unknown {
    const previousDoc = previous as Document | null;
    const withRoots = preserveBackgroundRounds(previous, preserveBackgroundRootRepairs(previous, preserveGoalRoots(previous, next)));
    const retained = previousDoc?.sessionId ? retainGoalHistory(withRoots, previousDoc.sessionId, previousDoc.sessionData?.meta?.goalHistory) : withRoots;
    const records = (previous as Document | null)?.sessionData?.messages;
    if (!Array.isArray(records)) return retained;
    let result = retained;
    for (const message of records) {
        const receipt = message.meta?.goalReply as GoalReply | undefined;
        if (!receipt?.closed || message.role !== 'assistant') continue;
        try {
            const reply = parseGoalReply({ ...receipt, text: message.text }, receipt.sessionId, receipt.goalId, receipt.rootId);
            const doc = result as Document | null, data = doc?.sessionData;
            const index = data?.messages?.findIndex(m => m.id === reply.id) ?? -1;
            if (doc?.sessionId === reply.sessionId && data?.messages && index >= 0) {
                const current = data.messages[index], currentReceipt = current.meta?.goalReply as GoalReply | undefined;
                if (current.text !== message.text || currentReceipt?.version !== reply.version || !currentReceipt.closed)
                    result = { ...doc, sessionData: { ...data, messages: data.messages.map((m, i) => i === index ? message : m) } };
                continue;
            }
            result = appendGoalReply(result, reply);
        } catch { /* Unproven cached metadata cannot repair history. */ }
    }
    return result;
}
