import { goalReplyMessage, parseGoalReply } from '../../src/goal/GoalReplyProtocol';
import type { SessionMessage } from '../../src/changes/ChangeListInjection';
import type { ResumeHost } from './resume-presentation';
export interface GoalReplyHost extends ResumeHost {
    busy(): boolean;
    foregroundBusy?(): boolean;
    hidden?(sessionId: string, id: string): boolean;
    writeReply?(sessionId: string, message: SessionMessage & { id: string }): void;
}
/** Imports only new native Goal records or its own pending records; never reopens a sealed chat generation. */
export class GoalReplyReceiver {
    private readonly versions = new Map<string, string>();
    constructor(private readonly host: GoalReplyHost) {}
    version(goalId: string): string | undefined { return this.versions.get(this.host.sessionId() + ':' + goalId); }
    accept(value: unknown, goalId: string, rootId: string): boolean {
        const sessionId = this.host.sessionId(), reply = parseGoalReply(value, sessionId, goalId, rootId);
        if (!this.host.writeReply || (this.host.foregroundBusy?.() ?? this.host.busy())) return false;
        const messages = this.host.messages();
        const canonical = (id: string) => this.host.canonicalId?.(sessionId, id) || id;
        const root = messages.find(m => m.role === 'user' && canonical(m.id) === rootId);
        if (!root || this.host.hidden?.(sessionId, root.id) || this.host.hidden?.(sessionId, reply.id)) return false;
        const existing = messages.find(m => canonical(m.id) === reply.id);
        const receipt = existing?.meta?.goalReply;
        const adopt = existing?.role === 'assistant' && !receipt && existing.meta?.isThinking === true;
        if (existing && !adopt && (!receipt?.pending || receipt.goalId !== goalId || receipt.rootId !== rootId)) {
            // A regular final may already have arrived through the ordinary SSE owner.
            if (existing.role === 'assistant' && existing.text === reply.text && reply.closed) this.remember(goalId, reply.version);
            return false;
        }
        if (receipt?.version === reply.version) { this.remember(goalId, reply.version); return false; }
        if (receipt && receipt.observedAt > reply.observedAt) return false;
        if (!existing) {
            const boundary = messages.filter(m => canonical(m.id).startsWith('msg_')).at(-1);
            if (!boundary || !reply.precedingIds.includes(canonical(boundary.id))) return false;
        }
        for (const old of messages) {
            const r = old.meta?.goalReply;
            if (old.id !== reply.id && r?.pending && r.goalId === goalId && r.rootId === rootId && old.meta?.isThinking === true)
                this.host.writeReply(sessionId, { id: old.id, role: 'assistant', text: old.text || '', meta: { isThinking: false } });
        }
        this.host.writeReply(sessionId, goalReplyMessage(reply)); this.remember(goalId, reply.version);
        this.host.refresh?.(); return true;
    }
    private remember(goalId: string, version: string): void {
        this.versions.set(this.host.sessionId() + ':' + goalId, version);
        while (this.versions.size > 128) this.versions.delete(this.versions.keys().next().value!);
    }
}
