import type { V2Backend } from '../transport/protocol/V2Backend';
import { BackendOperationError } from '../transport/protocol/BackendContract';
import type { BackendSession, BackendPage, BackendMessage } from '../transport/protocol/BackendContract';
import type { GoalActivity, GoalRuntime } from './GoalProtocol';
const directoryKey = (value: unknown) => typeof value === 'string' ? value.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^([a-z]):/i, drive => drive.toUpperCase()) : '';
/** A read-only Goal view, independent of finalized chat turns. Never register or resume work. */
export async function readGoalRuntime(backend: V2Backend, scope: string, goalId: string): Promise<GoalRuntime> {
    const [root, active] = await Promise.all([backend.sessions.getSession(scope), backend.controls.active()]);
    const ids = Object.keys(active);
    if (ids.length > 128 || root.id !== scope || !directoryKey(root.location.directory) || directoryKey(root.location.directory) !== directoryKey(backend.transport.connection.directory)) throw new Error('Goal observation scope unavailable');
    const sessions = new Map<string, Promise<BackendSession>>([[scope, Promise.resolve(root)]]);
    const session = (id: string) => {
        let pending = sessions.get(id);
        if (!pending) { pending = backend.sessions.getSession(id); sessions.set(id, pending); }
        return pending;
    };
    const owned = async (id: string): Promise<boolean> => {
        const seen = new Set<string>();
        for (let depth = 0; depth < 32; depth++) {
            if (id === scope) return true;
            if (seen.has(id)) throw new Error('Goal observation ancestry cycle');
            seen.add(id);
            const value = await session(id);
            if (value.id !== id || directoryKey(value.location.directory) !== directoryKey(root.location.directory)) return false;
            if (!value.parentId) return false;
            id = value.parentId;
        }
        throw new Error('Goal observation ancestry bound');
    };
    const activity = async (value: BackendSession): Promise<GoalActivity> => {
        let limit = 6;
        let records: BackendPage<BackendMessage>;
        for (;;) {
            try { records = await backend.sessions.messages(value.id, { order: 'desc', limit }); break; }
            catch (error) {
                if (!(error instanceof BackendOperationError) || error.operation !== 'V2 response bound' || limit === 1) throw error;
                limit = Math.max(1, Math.floor(limit / 2));
            }
        }
        const time = value.native.time as Record<string, unknown> | undefined;
        const stamps = [time?.updated, ...records.items.flatMap(record => {
            const t = record.native.time as Record<string, unknown> | undefined;
            return [t?.created, t?.firstToken, t?.streamed, t?.completed];
        })].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
        const tools = records.items.flatMap(record => record.tools).slice(0, 3).map(tool => ({ name: tool.name, status: tool.status }));
        return { sessionId: value.id, title: value.title || 'Background task',
            ...(typeof value.native.agent === 'string' ? { agent: value.native.agent } : {}),
            ...(stamps.length ? { lastActivityAt: Math.max(...stamps) } : {}), tools };
    };
    const parent = await activity(root);
    const rows: GoalActivity[] = [];
    for (let i = 0; i < ids.length; i += 4) {
        const group = await Promise.all(ids.slice(i, i + 4).map(async id => id !== scope && await owned(id) ? activity(await session(id)) : undefined));
        rows.push(...group.filter((row): row is GoalActivity => row !== undefined));
    }
    // A stale previous outcome is not current completion; the fresh active set owns visibility.
    const latest = await backend.controls.active();
    const visible = rows.filter(row => latest[row.sessionId] === 'running');
    return { goalId, observedAt: Date.now(), available: true, parentRunning: latest[scope] === 'running',
        parent, children: visible.filter(row => row.sessionId !== scope) };
}
