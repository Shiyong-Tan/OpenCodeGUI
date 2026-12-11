import { createHash } from 'crypto';
import type { BackendMessage } from '../transport/protocol/BackendContract';
import { nativeInputRoots } from '../transport/protocol/V2InputOwnership';
import { continuesToolFrame } from '../transport/protocol/NativeFrameBoundary';
import { backgroundChild, retainsBackgroundInvocation } from '../background/BackgroundInvocation';
import { taskFromInput, replyTaskId, fileReport, type FileReport } from './ReplyMetadata';
import { reviewTask } from '../background/PromptWatchdog';
export interface AssociationDecision { rootId: string; source: 'marker' | 'dispatch-marker' }
import type { NativeReceipt } from '../supervisor/native-supervision-protocol';
import { KeyedSerialQueue } from '../runtime/KeyedSerialQueue';

export interface MessageAssociations {
    roots: ReadonlyMap<string, string>;
    /** Agent declarations never become native file/Undo ownership proof. */
    declared: ReadonlySet<string>;
    taskIds: ReadonlySet<string>;
    fileReports: ReadonlyMap<string, FileReport>;
    unresolved: ReadonlySet<string>;
    decisions: ReadonlyMap<string, AssociationDecision>;
}
const textOf = (record: BackendMessage) => Array.isArray(record.native.content)
    ? record.native.content.filter(p => p.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n\n') : '';
interface Child { root?: string; trusted: boolean; pending: boolean }

/** One connection-local authority for declared presentation ancestry, shared by replay and monitoring. */
export class NativeMessageAssociations {
    private epoch = 0;
    private readonly cache = new Map<string, Promise<MessageAssociations>>();
    private readonly observed = new Map<string, Map<string, string | undefined>>();
    private readonly scans = new KeyedSerialQueue();
    constructor(private readonly alertReceipt?: (session: string, id: string) => Promise<Readonly<NativeReceipt> | undefined>,
        private readonly observe?: (session: string, id: string, root: string | undefined, decision?: AssociationDecision) => void) {}
    clear(): void { this.epoch++; this.cache.clear(); this.observed.clear(); }
    dispose(): void { this.clear(); }
    root(sessionId: string, messageId: string): string | undefined { return this.observed.get(sessionId)?.get(messageId); }
    has(sessionId: string, messageId: string): boolean { return this.observed.get(sessionId)?.has(messageId) ?? false; }
    resolve(sessionId: string, records: readonly BackendMessage[], appends: ReadonlyMap<string, string> = new Map()): Promise<MessageAssociations> {
        if (records.some(r => r.sessionId !== sessionId)) return Promise.reject(Error('Mixed association sessions'));
        const epoch = this.epoch;
        const key = sessionId + ':' + createHash('sha256').update(JSON.stringify([records.map(r => [r.id, r.kind, r.createdAt,
            r.native.time, r.native.finish, r.native.text, r.native.description, r.native.metadata, textOf(r),
            r.tools.map(t => [t.name, t.status, t.callId, backgroundChild(t), (t.native.state as { input?: unknown } | undefined)?.input])]), [...appends]])).digest('hex');
        let pending = this.cache.get(key);
        if (!pending) {
            pending = this.scans.run(sessionId, () => {
                if (epoch !== this.epoch) throw Error('Association connection changed');
                return this.scan(sessionId, records, appends);
            }).then(result => {
                if (epoch !== this.epoch) throw Error('Association connection changed');
                const observed = this.observed.get(sessionId) ?? new Map<string, string | undefined>();
                for (const record of records) {
                    const root = result.roots.get(record.id);
                    if (record.kind === 'assistant' && (result.declared.has(record.id) || result.unresolved.has(record.id)) &&
                        (!observed.has(record.id) || observed.get(record.id) !== root)) this.observe?.(sessionId, record.id, root, result.decisions.get(record.id));
                    observed.set(record.id, root);
                }
                while (observed.size > 4096) observed.delete(observed.keys().next().value!);
                this.observed.set(sessionId, observed);
                while (this.observed.size > 8) this.observed.delete(this.observed.keys().next().value!);
                if (result.unresolved.size) {
                    const retry = setTimeout(() => { if (this.cache.get(key) === pending) this.cache.delete(key); }, 30000);
                    retry.unref();
                }
                return result;
            });
            this.cache.set(key, pending);
            void pending.catch(() => { if (this.cache.get(key) === pending) this.cache.delete(key); });
            while (this.cache.size > 16) this.cache.delete(this.cache.keys().next().value!);
        }
        return pending;
    }
    private async scan(sessionId: string, records: readonly BackendMessage[], appends: ReadonlyMap<string, string>): Promise<MessageAssociations> {
        const roots = new Map(nativeInputRoots(records)), declared = new Set<string>(), unresolved = new Set<string>();
        const decisions = new Map<string, AssociationDecision>(), taskIds = new Set<string>(), fileReports = new Map<string, FileReport>();
        const children = new Map<string, Child>();
        const dispatches = new Map<string, Child & { childId: string }>();
        const positions = new Map(records.map((r, i) => [r.id, i]));
        const inputs=new Map(appends);
        for(const r of records)if(r.kind==='user'){const task=reviewTask(r.id,sessionId,r.native.metadata);if(task&&records.some(p=>p.kind==='user'&&p.id===task.taskId))inputs.set(r.id,task.taskId);}
        const rootOf = (id: string) => { const root = inputs.get(id); return root && positions.has(root) && positions.get(root)! < positions.get(id)! ? root : id; };
        let owner: string | undefined, trusted = true, previous: BackendMessage | undefined;
        let conflict: Set<string> | undefined;
        const enterNotification = (next: string | undefined, confirmed: boolean) => {
            const pendingOwner = owner && [...children.values()].some(value => value.pending && value.root === owner);
            if (conflict || owner && next && owner !== next && (continuesToolFrame(previous) || pendingOwner || taskIds.has(owner)&&taskIds.has(next))) {
                conflict ??= new Set<string>();
                if (owner) conflict.add(owner);
                if (next) conflict.add(next);
                for (const value of children.values()) if (value.pending && value.root) conflict.add(value.root);
                owner = undefined; trusted = false;
            } else { owner = next; trusted = confirmed; }
            previous = undefined;
        };
        for (const record of records) {
            if (record.kind === 'user') {
                const review=reviewTask(record.id,sessionId,record.native.metadata);
                if(review&&taskIds.has(review.taskId)&&rootOf(record.id)===review.taskId){roots.set(record.id,review.taskId);enterNotification(review.taskId,true);continue;}
                owner = rootOf(record.id); trusted = true; conflict = undefined; previous = undefined;
                const context = taskFromInput(typeof record.native.text === 'string' ? record.native.text : '', record.native.metadata);
                if (context?.sessionId === sessionId && context.taskId === owner) taskIds.add(owner);
                roots.set(record.id, owner);
                continue;
            }
            if (record.kind === 'synthetic') {
                const meta = record.native.metadata as Record<string, unknown> | undefined;
                if (meta?.source === 'supervisor') {
                    const receipt = await this.alertReceipt?.(sessionId, record.id);
                    const dispatch = receipt ? dispatches.get(receipt.assistantId + ':' + receipt.callId) : undefined;
                    const verified = receipt?.parentSessionId === sessionId && receipt.messageId === record.id && dispatch?.trusted &&
                        dispatch.childId === receipt.childSessionId && dispatch.root === rootOf(receipt.rootId);
                    if (verified) { roots.set(record.id, dispatch!.root!); enterNotification(dispatch!.root, true); }
                    else { owner = undefined; trusted = false; conflict = undefined; previous = undefined; roots.delete(record.id); unresolved.add(record.id); }
                    continue;
                }
                if (meta?.source !== 'subagent') { owner = roots.get(record.id); trusted = !!owner; conflict = undefined; previous = undefined; continue; }
                const child = typeof meta.childID === 'string' ? children.get(meta.childID) : undefined;
                if (child?.root) {
                    roots.set(record.id, child.root);
                    if (!child.trusted) declared.add(record.id);
                    const terminal = ['completed', 'failed', 'cancelled', 'succeeded', 'interrupted'].includes(String(meta.state));
                    if (terminal) child.pending = false;

                } else { roots.delete(record.id); unresolved.add(record.id); }
                // A tool frame and a different task's notification can interleave.
                // Neither the previous frame nor the notification proves which task
                // the next assistant addresses. Keep both as candidates.
                enterNotification(child?.root, child?.trusted ?? false);
                continue;
            }
            if (record.kind === 'idle') { previous = undefined; continue; }
            if (record.kind !== 'assistant') continue;
            const text = textOf(record);
            if (conflict || !trusted || !owner) {
                // A leading declaration must select a registered, eligible root.
                // Tool-only dispatches can carry the same context in their prompt.
                const marker = replyTaskId(text);
                const dispatchRoots = new Set(record.tools.filter(t => ['subagent', 'supervisor_dispatch'].includes(t.name)).flatMap(t => {
                    const prompt = (t.native.state as { input?: { prompt?: unknown } } | undefined)?.input?.prompt;
                    const context = typeof prompt === 'string' ? taskFromInput(prompt) : undefined;
                    return context?.sessionId === sessionId ? [context.taskId] : [];
                }));
                const id = marker || (dispatchRoots.size === 1 ? [...dispatchRoots][0] : undefined);
                // A completed child's task can resume while two OTHER tasks are
                // interleaved. The notification candidates are not an exhaustive
                // registry of eligible tasks. Only earlier same-session registered
                // inputs may be selected, and declarations remain non-native proof.
                if (id || conflict || /^\s*<!--\s*oc-ui:reply-to=unknown\s*-->/.test(text) || !continuesToolFrame(previous)) {
                    owner = id && taskIds.has(id) && (!dispatchRoots.size || dispatchRoots.size === 1 && dispatchRoots.has(id)) ? id : undefined;
                }
                if (owner && id) decisions.set(record.id, { rootId: owner, source: marker ? 'marker' : 'dispatch-marker' });
                if (owner) conflict = undefined;
                trusted = false;
            }
            if (owner) {
                roots.set(record.id, owner);
                if (!trusted) declared.add(record.id);
                const report = fileReport(text);
                if (report?.sessionId === sessionId && report.taskId === owner && taskIds.has(owner)) fileReports.set(record.id, report);
            } else { roots.delete(record.id); unresolved.add(record.id); }
            for (const tool of record.tools) {
                const childId = backgroundChild(tool); if (!childId) continue;
                const old = children.get(childId);
                dispatches.set(record.id + ':' + tool.callId, { root: owner, trusted: trusted && !!owner, pending: true, childId });
                if (retainsBackgroundInvocation(tool, old ? { rootId: old.root, pending: old.pending } : undefined, childId)) continue;
                const ambiguous = !!old?.pending && old.root !== owner;
                children.set(childId, { root: ambiguous ? undefined : owner, trusted: trusted && !!owner && !ambiguous, pending: true });
            }
            previous = record;
        }
        return { roots, declared, unresolved, decisions, taskIds, fileReports };
    }
}
