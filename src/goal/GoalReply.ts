import { stripReplyMetadata } from '../association/ReplyMetadata';
import { createHash } from 'crypto';
import type { BackendMessage } from '../transport/protocol/BackendContract';
import { BackendOperationError } from '../transport/protocol/BackendContract';
import type { V2Backend } from '../transport/protocol/V2Backend';
import type { GoalReply, GoalReplyScope } from './GoalReplyProtocol';
import type { BackendEvent } from '../transport/protocol/V2EventAdapter';
import type { NativeReceipt } from '../supervisor/native-supervision-protocol';
export type { GoalReply, GoalReplyScope } from './GoalReplyProtocol';
interface Cursor {
    backend: V2Backend; boundary: string; precedingIds: string[]; owned: boolean;
    parentId: string; latestParentId?: string; assistantId?: string; latest?: BackendMessage; completedAt?: number;
}
/** Full native assistant records, never the bounded activity preview. Reads stop at a proven Goal cursor. */
export class GoalReplyReader {
    private epoch=0;
    constructor(private readonly alertReceipt?:(session:string,id:string)=>Promise<Readonly<NativeReceipt>|undefined>){}
    private readonly cursors = new Map<string, Cursor>();
    private readonly notices = new Map<string, number>();
    clear(): void { this.epoch++;this.cursors.clear(); this.notices.clear(); }
    owns(sessionId: string): boolean { return [...this.cursors.keys()].some(k => k.startsWith(sessionId + ':')); }
    shouldRefresh(event: BackendEvent, now = Date.now()): boolean {
        const id = event.sessionId;
        if (!id || !this.owns(id) || !['text', 'step', 'tool', 'execution', 'inbox'].includes(event.category)) return false;
        if (event.category !== 'execution' && now - (this.notices.get(id) || 0) < 1000) return false;
        this.notices.set(id, now);
        while (this.notices.size > 128) this.notices.delete(this.notices.keys().next().value!);
        return true;
    }
    async read(backend: V2Backend, sessionId: string, scope: GoalReplyScope): Promise<GoalReply | undefined> {
        const epoch=this.epoch;
        const key = [sessionId, scope.goalId, scope.rootId].join(':');
        const cached = this.cursors.get(key);
        let cursor = cached?.backend === backend ? { ...cached, precedingIds: [...cached.precedingIds] } : undefined;
        if (!cursor) {
            const root = await backend.sessions.message(sessionId, scope.rootId);
            const metadata = root.native.metadata as Record<string, unknown> | undefined;
            if (root.sessionId !== sessionId || root.kind !== 'synthetic' || metadata?.source !== 'goal' || metadata.goalID !== scope.goalId)
                throw new Error('Goal reply root identity mismatch');
            cursor = { backend, boundary: root.id, precedingIds: [], owned: true, parentId: root.id };
        }
        const incoming: BackendMessage[] = [], seen = new Set<string>();
        let pageCursor: string | undefined, limit = 6, found = false;
        for (let page = 0; page < 4096 && !found;) {
            let result;
            try { result = await backend.sessions.messages(sessionId, { order: 'desc', limit, cursor: pageCursor }); }
            catch (error) {
                if (!(error instanceof BackendOperationError) || error.operation !== 'V2 response bound' || limit === 1) throw error;
                limit = Math.max(1, Math.floor(limit / 2)); continue;
            }
            page++;
            for (const record of result.items) {
                if (record.sessionId !== sessionId || seen.has(record.id)) throw new Error('Goal reply transcript identity mismatch');
                seen.add(record.id); incoming.push(record);
                if (record.id === cursor.boundary) { found = true; break; }
                if (incoming.length >= 4096) throw new Error('Goal reply cursor is outside the bounded suffix');
            }
            if (found || !result.next) break;
            if (result.next === pageCursor) throw new Error('Goal reply pagination did not advance');
            pageCursor = result.next;
        }
        if (!found) throw new Error('Goal reply suffix continuity unavailable');
        const known = new Set(cursor.precedingIds);
        for (const record of incoming.reverse()) {
            if (!known.has(record.id)) { cursor.precedingIds.push(record.id); known.add(record.id); }
            if (cursor.precedingIds.length > 4096) throw new Error('Goal reply proof bound exceeded');
            if (record.kind === 'user') cursor.owned = false;
            if (record.kind === 'synthetic') {
                const meta = record.native.metadata as Record<string, unknown> | undefined;
                if (meta?.source === 'goal') cursor.owned = meta.goalID === scope.goalId;
                else if(meta?.source==='supervisor'){
                    const receipt=await this.alertReceipt?.(sessionId,record.id);
                    cursor.owned=receipt?.parentSessionId===sessionId&&receipt.messageId===record.id&&receipt.rootId===scope.rootId;
                }
                else if (meta?.source !== 'subagent') cursor.owned = false;
                cursor.parentId = record.id;
            }
            if (record.kind === 'assistant' && cursor.owned) {
                if (record.id !== cursor.assistantId) cursor.completedAt = undefined;
                cursor.assistantId = record.id;
                const parts = record.native.content;
                const text = Array.isArray(parts) ? parts.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => stripReplyMetadata(p.text as string)).join('\n\n') : '';
                if (text.trim()) { cursor.latest = record; cursor.latestParentId = cursor.parentId; cursor.completedAt = undefined; }
            }
            if (record.kind === 'idle' && cursor.owned && record.outcome && cursor.latest?.id === cursor.assistantId)
                cursor.completedAt = record.createdAt;
            cursor.boundary = record.id;
        }
        const active = await backend.controls.active();
        if(epoch!==this.epoch)throw Error('Goal reply observation binding changed');
        this.cursors.delete(key); this.cursors.set(key, cursor);
        while (this.cursors.size > 32) this.cursors.delete(this.cursors.keys().next().value!);
        if (!cursor.owned || !cursor.latest) return;
        const latest = cursor.latest, content = latest.native.content as Array<{ type?: string; text?: string }>;
        const text = content.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => stripReplyMetadata(p.text as string)).join('\n\n');
        const closed = active[sessionId] !== 'running' && cursor.completedAt !== undefined;
        const version = createHash('sha256').update(JSON.stringify([latest.id, text, closed, cursor.completedAt])).digest('hex');
        return { ...scope, sessionId, id: latest.id, text, parentId: cursor.latestParentId || scope.rootId, createdAt: latest.createdAt,
            observedAt: Date.now(), closed, ...(closed ? { completedAt: cursor.completedAt } : {}),
            precedingIds: [...cursor.precedingIds], version };
    }
}
