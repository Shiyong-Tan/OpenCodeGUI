import type { V2Backend } from '../transport/protocol/V2Backend';
import { parseGoalHistory, type GoalHistoryIdentity } from './GoalHistoryProtocol';
/** Native immutable record identities, independent of the current Goal or Webview lifetime. */
export class GoalHistoryReader {
    private caches = new WeakMap<V2Backend, Map<string, GoalHistoryIdentity | null>>();
    clear(): void { this.caches = new WeakMap(); }
    async read(backend: V2Backend, sessionId: string, ids: string[]): Promise<GoalHistoryIdentity[]> {
        let cache = this.caches.get(backend);
        if (!cache) { cache = new Map(); this.caches.set(backend, cache); }
        const candidates = [...new Set(ids.filter(id => /^msg_[\w-]{1,252}$/.test(id)))].slice(-32);
        for (let offset = 0; offset < candidates.length; offset += 4) await Promise.all(candidates.slice(offset, offset + 4).map(async id => {
            const key = sessionId + ':' + id;
            if (!cache!.has(key)) try {
                const record = await backend.sessions.message(sessionId, id), meta = record.native.metadata as Record<string, unknown> | undefined;
                if (record.id !== id || record.sessionId !== sessionId) return;
                const proof = record.kind === 'synthetic' && meta?.source === 'goal'
                    ? parseGoalHistory([{ sessionId, id, goalId: meta.goalID, kind: typeof record.native.description === 'string' ? 'root' : 'resume' }], sessionId)[0] : null;
                cache!.set(key, proof || null);
                while (cache!.size > 256) cache!.delete(cache!.keys().next().value!);
            } catch { /* Failed reads cannot classify a user message; retry on the next observation. */ }
        }));
        return candidates.map(id => cache!.get(sessionId + ':' + id)).filter((v): v is GoalHistoryIdentity => !!v);
    }
}
