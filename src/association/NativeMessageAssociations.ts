import { createHash } from 'crypto';
import type { BackendMessage } from '../transport/protocol/BackendContract';
import { nativeInputRoots } from '../transport/protocol/V2InputOwnership';
import { continuesToolFrame } from '../transport/protocol/NativeFrameBoundary';
import { backgroundChild, retainsBackgroundInvocation } from '../background/BackgroundInvocation';
import { StagedMessageMatcher, type AssociationCandidate, type SemanticDecision } from './StagedMessageMatcher';
import type { NativeReceipt } from '../supervisor/native-supervision-protocol';
import { KeyedSerialQueue } from '../runtime/KeyedSerialQueue';

export interface MessageAssociations {
    roots: ReadonlyMap<string, string>;
    /** Presentation guesses never become file/Undo proof or trusted semantic anchors. */
    inferred: ReadonlySet<string>;
    unresolved: ReadonlySet<string>;
    decisions: ReadonlyMap<string, SemanticDecision>;
}
const textOf = (record: BackendMessage) => Array.isArray(record.native.content)
    ? record.native.content.filter(p => p.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n\n') : '';
interface Child { root?: string; trusted: boolean; pending: boolean }

/** One connection-local authority for inferred presentation ancestry, shared by replay and monitoring. */
export class NativeMessageAssociations {
    private epoch = 0;
    private readonly cache = new Map<string, Promise<MessageAssociations>>();
    private readonly observed = new Map<string, Map<string, string | undefined>>();
    private readonly scans = new KeyedSerialQueue();
    constructor(private readonly matcher: StagedMessageMatcher,
        private readonly alertReceipt?: (session: string, id: string) => Promise<Readonly<NativeReceipt> | undefined>,
        private readonly observe?: (session: string, id: string, root: string | undefined, decision?: SemanticDecision) => void) {}
    clear(): void { this.epoch++; this.cache.clear(); this.observed.clear(); this.matcher.clear(); }
    dispose(): void { this.clear(); this.matcher.dispose(); }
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
                    if (record.kind === 'assistant' && (result.inferred.has(record.id) || result.unresolved.has(record.id)) &&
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
        const roots = new Map(nativeInputRoots(records)), inferred = new Set<string>(), unresolved = new Set<string>();
        const decisions = new Map<string, SemanticDecision>(), tasks = new Map<string, AssociationCandidate>();
        const children = new Map<string, Child>();
        const dispatches = new Map<string, Child & { childId: string }>();
        const positions = new Map(records.map((r, i) => [r.id, i]));
        const rootOf = (id: string) => { const root = appends.get(id); return root && positions.has(root) && positions.get(root)! < positions.get(id)! ? root : id; };
        let owner: string | undefined, trusted = true, previous: BackendMessage | undefined, preceding = '';
        let conflict: Set<string> | undefined;
        const enterNotification = (next: string | undefined, confirmed: boolean) => {
            const pendingOwner = owner && [...children.values()].some(value => value.pending && value.root === owner);
            if (conflict || owner && next && owner !== next && (continuesToolFrame(previous) || pendingOwner)) {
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
                owner = rootOf(record.id); trusted = true; conflict = undefined; previous = undefined;
                const prompt = typeof record.native.text === 'string' ? record.native.text : '';
                if (!tasks.has(owner)) tasks.set(owner, { rootId: owner, task: prompt + (prompt.length < 80 ? '\n' + preceding : '') });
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
                    if (!child.trusted) inferred.add(record.id);
                    const terminal = ['completed', 'failed', 'cancelled', 'succeeded', 'interrupted'].includes(String(meta.state));
                    if (terminal) child.pending = false;
                    const report = typeof record.native.text === 'string' ? record.native.text : textOf(record);
                    if (terminal && child.trusted && report.trim()) { const task = tasks.get(child.root); if (task) task.report = report; }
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
            if (conflict) {
                // A tool-only continuation may follow a chosen presentation root;
                // new text must establish its own decision. Guesses never train us.
                if (text.trim()) {
                    let decision: SemanticDecision | undefined;
                    const completed = (record.native.time as { completed?: unknown } | undefined)?.completed;
                    try { if (typeof completed === 'number' && Number.isFinite(completed) && completed >= record.createdAt)
                        decision = await this.matcher.match(text, [...conflict].flatMap(id => { const task = tasks.get(id); return task ? [task] : []; })); }
                    catch { /* Missing/failed local inference leaves a visible unassigned native message. */ }
                    owner = decision?.rootId;
                    if (decision) decisions.set(record.id, decision);
                }
                trusted = false;
            }
            if (owner) {
                roots.set(record.id, owner);
                if (!trusted) inferred.add(record.id);
                else if (text.trim()) { const task = tasks.get(owner); if (task) task.assistant = text; preceding = text; }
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
        return { roots, inferred, unresolved, decisions };
    }
}
