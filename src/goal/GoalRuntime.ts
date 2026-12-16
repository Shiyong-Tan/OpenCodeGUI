import { stripReplyMetadata } from '../association/ReplyMetadata';
import type { V2Backend } from '../transport/protocol/V2Backend';
import { BackendOperationError } from '../transport/protocol/BackendContract';
import type { BackendSession, BackendPage, BackendMessage } from '../transport/protocol/BackendContract';
import type { GoalActivity, GoalRuntime } from './GoalProtocol';
const directoryKey = (value: unknown) => typeof value === 'string' ? value.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^([a-z]):/i, drive => drive.toUpperCase()) : '';
/** A read-only Goal view, independent of finalized chat turns. Never register or resume work. */
export async function readSessionRuntime(backend: V2Backend, scope: string, goalId: string, childStarts?: ReadonlyMap<string,number>): Promise<GoalRuntime> {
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
        // A reused child can be active before its new input or first text is
        // visible. Never borrow an earlier run's answer, tools or progress.
        const start = childStarts?.get(value.id);
        if (start !== undefined) {
            const boundary = records.items.findIndex(row => row.createdAt < start || row.kind === 'idle' || row.kind === 'user');
            if (boundary >= 0) records = { ...records, items: records.items.slice(0, boundary) };
        }
        const time = value.native.time as Record<string, unknown> | undefined;
        const stamps = [time?.updated, ...records.items.flatMap(record => {
            const t = record.native.time as Record<string, unknown> | undefined;
            return [t?.created, t?.firstToken, t?.streamed, t?.completed];
        })].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
        const assistants = records.items.filter(record => record.kind === 'assistant');
        const latest = assistants[0]?.native;
        const ref = latest?.model && typeof latest.model === 'object' ? latest.model as Record<string, unknown> : undefined;
        const text = assistants.map(record => Array.isArray(record.native.content) ? record.native.content
            .filter((part): part is { type: 'text'; text: string } => !!part && part.type === 'text' && typeof part.text === 'string')
            .map(part => stripReplyMetadata(part.text)).join('\n\n') : '').find(value => value.trim());
        const sampled = records.items.flatMap(record => record.tools);
        const tools = [...sampled.filter(tool => tool.status === 'running' || tool.status === 'streaming'),
            ...sampled.filter(tool => tool.status === 'completed' || tool.status === 'error')].slice(0, 32).map(tool => {
            const state = tool.native?.state as Record<string, unknown> | undefined;
            const input = state?.input && typeof state.input === 'object' ? state.input as Record<string, unknown> : undefined;
            const detail = input?.filePath || input?.path || input?.pattern || input?.query || input?.command;
            const metadata=state?.metadata as Record<string,unknown>|undefined;
            const progress=tool.name==='supervisor_process_wait'&&typeof input?.executionId==='string'&&/^[\w-]{1,180}$/.test(input.executionId)
                ? {executionId:input.executionId,progressText:(typeof state?.title==='string'?state.title:typeof metadata?.title==='string'?metadata.title:'Observation unavailable').slice(0,256),
                    progressObservedAt:typeof metadata?.processObservedAt==='number'&&Number.isFinite(metadata.processObservedAt)&&metadata.processObservedAt>0?metadata.processObservedAt:0}:{};
            return { name: tool.name, status: tool.status,
                ...progress,
                ...(tool.callId && tool.assistantMessageId ? { sessionId: value.id, assistantMessageId: tool.assistantMessageId, callId: tool.callId } : {}),
                ...(typeof detail === 'string' ? { input: detail.slice(0, 2048) } : {}) };
        });
        return { sessionId: value.id, title: value.title || 'Background task',
            ...(typeof latest?.agent === 'string' ? { agent: latest.agent } : typeof value.native.agent === 'string' ? { agent: value.native.agent } : {}),
            ...(typeof ref?.id === 'string' ? { model: ref.id } : {}), ...(typeof ref?.providerID === 'string' ? { providerId: ref.providerID } : {}),
            ...(text ? { text: text.slice(0, 12288), ...(text.length > 12288 ? { textTruncated: true } : {}) } : {}),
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
    if(Object.keys(latest).length>128)throw Error('Goal observation active bound');
    for(const id of Object.keys(latest))if(id!==scope&&!ids.includes(id)&&await owned(id))throw Error('Goal observation changed during sampling');
    const visible = rows.filter(row => latest[row.sessionId] === 'running');
    return { goalId, observedAt: Date.now(), available: true, parentRunning: latest[scope] === 'running',
        parent, children: visible.filter(row => row.sessionId !== scope) };
}

export const readGoalRuntime = readSessionRuntime;
