import type { V2Backend } from '../transport/protocol/V2Backend';
import { BackendOperationError, type BackendMessage } from '../transport/protocol/BackendContract';
import type { GoalState } from './GoalProtocol';
import { parseGoalRoot, type GoalRootRecovery } from './GoalRootProtocol';
/** Discover an immutable native Goal root and a contiguous window containing its visible neighbors. */
export class GoalRootReader {
    private readonly cache = new WeakMap<V2Backend, Map<string, GoalRootRecovery>>();
    async read(backend: V2Backend, sessionId: string, goal: GoalState, visibleIds: string[]): Promise<GoalRootRecovery | undefined> {
        let cache = this.cache.get(backend); if (!cache) { cache = new Map(); this.cache.set(backend, cache); }
        const key = sessionId + ':' + goal.id, saved = cache.get(key); if (saved) return saved;
        const visible = new Set(visibleIds), records: BackendMessage[] = [], seen = new Set<string>();
        let root: BackendMessage | undefined, cursor: string | undefined, limit = 6, genesis = false, done = false;
        while (!done) {
            let page;
            try { page = await backend.sessions.messages(sessionId, { order:'desc', limit, cursor }); }
            catch (error) {
                if (!(error instanceof BackendOperationError) || error.operation !== 'V2 response bound' || limit === 1) throw error;
                limit = Math.max(1,Math.floor(limit/2)); continue;
            }
            for (const record of page.items) {
                if (record.sessionId !== sessionId || seen.has(record.id)) throw Error('Goal root transcript identity mismatch');
                seen.add(record.id); records.push(record);
                if (records.length > 4096) throw Error('Goal root proof window exceeded');
                const meta = record.native.metadata as Record<string,unknown> | undefined;
                if (record.kind === 'synthetic' && meta?.source === 'goal' && meta.goalID === goal.id && typeof record.native.description === 'string') {
                    if (root) throw Error('Ambiguous native Goal roots'); root = record;
                } else if (root && visible.has(record.id)) { done = true; break; }
            }
            if (!page.next) { genesis = !done; break; }
            if (done) break;
            if (page.next === cursor) throw Error('Goal root cursor did not advance'); cursor = page.next;
        }
        if (!root) return;
        const result = parseGoalRoot({ sessionId, goalId:goal.id, id:root.id, text:goal.objective, createdAt:root.createdAt,
            orderedIds:records.reverse().map(r=>r.id), genesis }, sessionId, goal.id);
        cache.set(key,result); while(cache.size>32) cache.delete(cache.keys().next().value!);
        return result;
    }
}
