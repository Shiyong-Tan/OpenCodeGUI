import type { GoalState } from '../../src/goal/GoalProtocol';
import type { GoalReply } from '../../src/goal/GoalReplyProtocol';
import { parseGoalHistory } from '../../src/goal/GoalHistoryProtocol';
import { formatProcessingDuration } from '../rendering/processing-time';
import { goalElapsed, observeGoalClock, type GoalClock } from './clock';
export interface GoalMessage {
    id: string; role?: string; text?: string; parentId?: string; parentID?: string;
    meta?: { clientId?: string; timeCreated?: number; processingStartedAt?: number; isThinking?: boolean;
        parentID?: string; parentId?: string; parentClientMessageId?: string;
        goalReply?: Omit<GoalReply, 'text'> & { pending: boolean };
        appendedPrompts?: Array<{ appendUserMsgId?: string; clientMessageId?: string; inboxId?: string }> };
}
export interface ResumeLink { sessionId: string; goalId: string; controlId: string; previousId?: string; assistantId?: string; controlAliases?: string[] }
export interface GoalReplyView {
    sessionId: string; goalId: string; rootId: string; members: string[]; displayId?: string;
    clock?: GoalClock; closedAt?: number;
}
export interface ResumeHost {
    sessionId(): string; messages(): GoalMessage[];
    canonicalId?(sessionId: string, id: string): string;
    currentAssistantId?(): string;
    assistantForControl?(sessionId: string, controlId: string): string | undefined;
    setResumeHidden?(lookup: (sessionId: string, id: string, clientId?: string, role?: string) => boolean): () => void;
    refresh?(): void; hasControlAppend?(sessionId: string, controlId: string): boolean;
    hasMessage?(sessionId: string, id: string): boolean;
}
const validId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 256;
/** Goal-owned visibility and timing. Canonical messages and turn finality are never rewritten. */
export class GoalResumePresentation {
    private links: ResumeLink[];
    private views: GoalReplyView[];
    private readonly detach?: () => void;
    private hidden = new Set<string>();
    private clientSession = '';
    private clientIds = new Map<string, string>();
    private requests = new Map<string, { pause?: number; resume?: number }>();
    constructor(private readonly document: Document, private readonly host: ResumeHost,
        saved: unknown, private readonly save: (links: ResumeLink[]) => void,
        savedViews?: unknown, private readonly saveViews: (views: GoalReplyView[]) => void = () => {}) {
        this.links = Array.isArray(saved) ? saved.filter((v): v is ResumeLink => !!v &&
            ['sessionId', 'goalId', 'controlId'].every(k => validId(v[k])) &&
            ['previousId', 'assistantId'].every(k => v[k] === undefined || validId(v[k])) &&
            (v.controlAliases === undefined || Array.isArray(v.controlAliases) && v.controlAliases.length <= 8 && v.controlAliases.every(validId))).slice(-256) : [];
        this.views = Array.isArray(savedViews) ? savedViews.filter((v): v is GoalReplyView => !!v &&
            validId(v.sessionId) && validId(v.goalId) && validId(v.rootId) && Array.isArray(v.members) &&
            v.members.length <= 4096 && v.members.every(validId) && (v.displayId === undefined || validId(v.displayId)) &&
            (v.closedAt === undefined || typeof v.closedAt === 'number' && Number.isFinite(v.closedAt) && v.closedAt > 0) &&
            (v.clock === undefined || v.clock && typeof v.clock === 'object' && ['active', 'paused', 'complete'].includes(v.clock.phase) &&
                ['pausedMs', 'revision'].every(k => typeof v.clock[k] === 'number' && Number.isFinite(v.clock[k]) && v.clock[k] >= 0) &&
                ['startedAt', 'pausedAt', 'completedAt'].every(k => v.clock[k] === undefined || typeof v.clock[k] === 'number' && Number.isFinite(v.clock[k]) && v.clock[k] > 0))).slice(-128) : [];
        this.detach = host.setResumeHidden?.((session, id, clientId, role) => !this.isRoot(session, id, clientId) &&
            (role !== 'user' && this.hidden.has(session + ':' + this.canonical(session, id)) ||
            this.isControl(session, id, clientId)));
    }
    private canonical(session: string, id: string): string { return this.host.canonicalId?.(session, id) || id; }
    private isControl(session: string, id: string, clientId?: string): boolean {
        return this.links.some(link => {
            if (link.sessionId !== session) return false;
            const aliases = [link.controlId, ...(link.controlAliases || [])];
            const localId = clientId || (session === this.clientSession ? this.clientIds.get(id) : undefined);
            const matches = aliases.some(key => this.canonical(session, key) === this.canonical(session, id) || key === localId);
            return matches && ![id, ...aliases].some(key => this.host.hasControlAppend?.(session, key));
        });
    }
    private isRoot(session: string, id: string, clientId?: string): boolean {
        return this.views.some(v => v.sessionId === session &&
            (this.canonical(session, v.rootId) === this.canonical(session, id) || v.rootId === clientId));
    }
    display(goalId: string): string | undefined { return this.views.find(v => v.sessionId === this.host.sessionId() && v.goalId === goalId)?.displayId; }
    target(rootId: string | undefined): string | undefined {
        if (!rootId) return;
        const view = this.views.find(v => v.sessionId === this.host.sessionId() && this.canonical(v.sessionId, v.rootId) === this.canonical(v.sessionId, rootId));
        return view?.displayId;
    }
    control(goalId: string): string | undefined { return this.links.filter(l => l.sessionId === this.host.sessionId() && l.goalId === goalId).at(-1)?.controlId; }
    request(goalId: string, kind: 'pause' | 'resume', now = Date.now()): void {
        this.requests.set(goalId, { ...this.requests.get(goalId), [kind]: now });
    }
    observe(goal: GoalState | null, rootId?: string, startedAt?: number, now = Date.now()): void {
        const session = this.host.sessionId();
        for (const old of this.views.filter(v => v.sessionId === session && v.goalId !== goal?.id)) old.closedAt ??= now;
        if (goal && rootId) {
            let view = this.views.find(v => v.sessionId === session && v.goalId === goal.id);
            if (!view) { view = { sessionId: session, goalId: goal.id, rootId, members: [] }; this.views.push(view); }
            view.rootId = rootId;
            view.clock = observeGoalClock(view.clock, goal, now, startedAt, this.requests.get(goal.id));
            if (goal.status === 'active') this.requests.delete(goal.id);
        }
        this.views = this.views.slice(-128); this.saveViews(this.views); this.sync();
    }
    add(goalId: string, controlId: string, previousId?: string): void {
        const assistantId = this.host.currentAssistantId?.() || undefined;
        this.links.push({ sessionId: this.host.sessionId(), goalId, controlId, previousId, assistantId });
        this.links = this.links.slice(-256); this.save(this.links); this.sync();
    }
    restoreHistory(value: unknown, sessionId: string): void {
        if (sessionId !== this.host.sessionId()) return;
        let changed = false;
        for (const proof of parseGoalHistory(value, sessionId)) {
            if (proof.kind !== 'resume' || this.links.some(l => l.sessionId === sessionId && l.controlId === proof.id)) continue;
            this.links.push({ sessionId, goalId: proof.goalId, controlId: proof.id }); changed = true;
        }
        if (changed) { this.links = this.links.slice(-256); this.save(this.links); this.sync(); this.host.refresh?.(); }
    }
    sync(): void {
        const before = JSON.stringify([this.links, this.views]);
        for (const link of this.links) {
            link.controlAliases = [...new Set([...(link.controlAliases || []), link.controlId, this.canonical(link.sessionId, link.controlId)])].slice(-8);
            link.assistantId = this.host.assistantForControl?.(link.sessionId, link.controlId) || link.assistantId;
            for (const key of ['controlId', 'previousId', 'assistantId'] as const) if (link[key]) link[key] = this.canonical(link.sessionId, link[key]!);
        }
        const session = this.host.sessionId(), messages = this.host.messages();
        this.clientSession = session;
        this.clientIds = new Map(messages.filter(m => !!m.meta?.clientId).map(m => [m.id, m.meta!.clientId!]));
        for (const view of this.views.filter(v => v.sessionId === session)) {
            const rootMessage = messages.find(m => m.role === 'user' && (m.id === view.rootId || m.meta?.clientId === view.rootId));
            view.rootId = this.canonical(session, rootMessage?.id || view.rootId);
            const roots = new Set([view.rootId]);
            const members = new Set(view.members.map(id => this.canonical(session, id)));
            for (const link of this.links.filter(l => l.sessionId === session && l.goalId === view.goalId)) {
                roots.add(link.controlId);
                for (const alias of link.controlAliases || []) roots.add(this.canonical(session, alias));
                if (link.previousId) members.add(link.previousId);
                if (link.assistantId) members.add(link.assistantId);
            }
            // Expand only explicit Append parentage, never text or whichever reply is last.
            for (let pass = 0; pass < 32; pass++) {
                const size = roots.size;
                for (const m of messages.filter(m => m.role === 'user' && roots.has(this.canonical(session, m.id))))
                    for (const item of m.meta?.appendedPrompts || []) {
                        const id = item.appendUserMsgId || item.inboxId || item.clientMessageId;
                        if (id) roots.add(this.canonical(session, id));
                    }
                if (size === roots.size) break;
            }
            for (const root of roots) {
                const id = this.host.assistantForControl?.(session, root); if (id) members.add(this.canonical(session, id));
            }
            const eligible: GoalMessage[] = [];
            for (const m of messages) {
                const parent = m.parentId || m.parentID || m.meta?.parentID || m.meta?.parentId || m.meta?.parentClientMessageId;
                const id = this.canonical(session, m.id);
                const receipt = m.meta?.goalReply;
                const goalOwned = receipt?.goalId === view.goalId && this.canonical(session, receipt.rootId) === view.rootId;
                if (m.role !== 'assistant' || !(goalOwned || members.has(id) || parent && roots.has(this.canonical(session, parent)))) continue;
                members.add(id);
                eligible.push(m);
            }
            view.members = [...members].slice(-4096);
            view.displayId = eligible.length ? this.canonical(session, eligible.at(-1)!.id) : undefined;
        }
        const hidden = new Set<string>();
        for (const v of this.views) if (v.displayId &&
            (this.host.hasMessage?.(v.sessionId, v.displayId) ?? (v.sessionId === session && messages.some(m => m.id === v.displayId))))
            for (const id of v.members) if (!this.isRoot(v.sessionId, id) && this.canonical(v.sessionId, id) !== this.canonical(v.sessionId, v.displayId)) hidden.add(v.sessionId + ':' + this.canonical(v.sessionId, id));
        const visibleKeys = (keys: Set<string>) => [...keys].filter(key => key.startsWith(session + ':'));
        const visibilityChanged = JSON.stringify(visibleKeys(hidden)) !== JSON.stringify(visibleKeys(this.hidden));
        this.hidden = hidden;
        if (before !== JSON.stringify([this.links, this.views])) { this.save(this.links); this.saveViews(this.views); }
        if (visibilityChanged) this.host.refresh?.();
        if (!this.host.setResumeHidden) return;
        for (const node of Array.from(this.document.querySelectorAll<HTMLElement>('#chat .message[data-message-id]'))) this.prepareNode(node, session);
    }
    /** Apply existing visibility/clock projection before a detached root is measured. */
    prepare(root: HTMLElement, session: string): void {
        if (!this.host.setResumeHidden || session !== this.host.sessionId()) return;
        const node = root.matches('.message[data-message-id]') ? root : root.querySelector<HTMLElement>(':scope > .message[data-message-id]');
        if (node) this.prepareNode(node, session);
    }
    private prepareNode(node: HTMLElement, session: string): void {
        const view = this.views.find(v => v.sessionId === session && v.displayId === node.dataset.messageId);
        const row = node.closest<HTMLElement>('.message-row');
        node.classList.toggle('oc-goal-resume-control', !this.isRoot(session, node.dataset.messageId || '') && this.isControl(session, node.dataset.messageId || ''));
        if (!row) return;
        row.classList.toggle('oc-goal-view-row', !!view);
        if (!view) { row.querySelector('.oc-goal-time')?.remove(); return; }
        let timer = row.querySelector<HTMLElement>('.oc-goal-time');
        if (!timer) { timer = this.document.createElement('div'); timer.className = 'oc-goal-time'; row.appendChild(timer); }
        const elapsed = goalElapsed(view.clock, view.closedAt ?? Date.now());
        const text = elapsed === undefined ? 'Goal time unavailable' : formatProcessingDuration(elapsed);
        if (timer.textContent !== text) timer.textContent = text;
        timer.title = 'Goal elapsed time; paused intervals excluded, background waiting included';
    }

    dispose(): void {
        this.detach?.();
        if (!this.host.setResumeHidden) return;
        for (const node of Array.from(this.document.querySelectorAll<HTMLElement>('#chat .oc-goal-time'))) node.remove();
        for (const row of Array.from(this.document.querySelectorAll<HTMLElement>('#chat .oc-goal-view-row'))) row.classList.remove('oc-goal-view-row');
    }
}
