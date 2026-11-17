export interface GoalMessage {
    id: string; role?: string; meta?: { clientId?: string; timeCreated?: number };
}
export interface ResumeLink {
    sessionId: string; goalId: string; controlId: string; previousId: string; assistantId: string;
}
export interface ResumeHost {
    sessionId(): string;
    messages(): GoalMessage[];
    canonicalId?(sessionId: string, id: string): string;
    currentAssistantId?(): string;
    assistantForControl?(sessionId: string, controlId: string): string | undefined;
    setResumeHidden?(lookup: (sessionId: string, id: string, clientId?: string) => boolean): () => void;
    refresh?(): void;
    hasControlAppend?(sessionId: string, controlId: string): boolean;
}
/** Only explicit Continue clicks create these presentation links. Execution IDs remain separate. */
export class GoalResumePresentation {
    private links: ResumeLink[];
    private readonly detach?: () => void;
    constructor(private readonly document: Document, private readonly host: ResumeHost,
        saved: unknown, private readonly save: (links: ResumeLink[]) => void) {
        this.links = Array.isArray(saved) ? saved.filter((v): v is ResumeLink => !!v &&
            ['sessionId', 'goalId', 'controlId', 'previousId', 'assistantId'].every(k =>
                typeof v[k] === 'string' && v[k].length > 0 && v[k].length < 256)).slice(-256) : [];
        this.detach = host.setResumeHidden?.((session, id, clientId) => this.links.some(link =>
            link.sessionId === session && (link.controlId === id || link.controlId === clientId ||
                !!host.canonicalId && host.canonicalId(session, link.controlId) === host.canonicalId(session, id)) &&
                !host.hasControlAppend?.(session, link.controlId)));
    }
    target(rootId: string | undefined): string | undefined {
        if (!rootId) return;
        const messages = this.host.messages(), root = messages.findIndex(m => m.id === rootId || m.meta?.clientId === rootId);
        if (root < 0) return;
        let previous: string | undefined;
        for (const message of messages.slice(root + 1)) {
            if (message.role === 'user' && !this.links.some(link => link.sessionId === this.host.sessionId() &&
                (link.controlId === message.id || link.controlId === message.meta?.clientId ||
                    this.host.canonicalId?.(link.sessionId, link.controlId) === message.id))) return;
            if (message.role === 'assistant' && message.id.startsWith('msg_')) previous = message.id;
        }
        return previous;
    }
    control(goalId: string): string | undefined {
        return this.links.filter(link => link.sessionId === this.host.sessionId() && link.goalId === goalId).at(-1)?.controlId;
    }
    add(goalId: string, controlId: string, previousId?: string): void {
        const assistantId = this.host.currentAssistantId?.();
        if (!previousId || !assistantId) return;
        this.links.push({ sessionId: this.host.sessionId(), goalId, controlId, previousId, assistantId });
        this.links = this.links.slice(-256); this.save(this.links); this.host.refresh?.(); this.sync();
    }
    sync(): void {
        let changed = false, visibleChanged = false;
        for (const link of this.links) {
            const before = JSON.stringify(link);
            const assistant = this.host.assistantForControl?.(link.sessionId, link.controlId);
            if (assistant && assistant !== link.assistantId) { link.assistantId = assistant; changed = true; }
            for (const key of ['controlId', 'previousId', 'assistantId'] as const) {
                const id = this.host.canonicalId?.(link.sessionId, link[key]);
                if (id && id !== link[key]) { link[key] = id; changed = true; }
            }
            if (before !== JSON.stringify(link) && link.sessionId === this.host.sessionId()) visibleChanged = true;
        }
        if (changed) this.save(this.links);
        if (visibleChanged) this.host.refresh?.();
        // Join only adjacent mounted canonical rows. Hidden, reverted, virtualized or
        // intervening changelist rows keep their normal layout and ownership.
        if (!this.host.setResumeHidden) return;
        const nodes = Array.from(this.document.querySelectorAll<HTMLElement>('#chat .message[data-message-id]'));
        for (const node of nodes) node.classList.toggle('oc-goal-resume-control', this.links.some(link =>
            link.sessionId === this.host.sessionId() && link.controlId === node.dataset.messageId));
        const desired = new Map<HTMLElement, { before?: number; after?: boolean }>();
        for (const link of this.links.filter(l => l.sessionId === this.host.sessionId())) {
            const previous = nodes.find(n => n.dataset.messageId === link.previousId)?.closest<HTMLElement>('.message-row');
            const next = nodes.find(n => n.dataset.messageId === link.assistantId)?.closest<HTMLElement>('.message-row');
            if (!previous || !next || previous.nextElementSibling !== next) continue;
            const gap = next.getBoundingClientRect().top - previous.getBoundingClientRect().bottom;
            if (gap < 0 || gap > 24) continue;
            desired.set(previous, { ...desired.get(previous), after: true });
            desired.set(next, { ...desired.get(next), before: gap });
        }
        for (const row of Array.from(this.document.querySelectorAll<HTMLElement>('#chat .message-row'))) {
            const join = desired.get(row);
            row.classList.toggle('oc-goal-join-before', join?.before !== undefined);
            row.classList.toggle('oc-goal-join-after', !!join?.after);
            if (join?.before !== undefined) row.style.setProperty('--oc-goal-gap', `${join.before}px`);
        }
    }
    dispose(): void {
        this.detach?.();
        if (!this.host.setResumeHidden) return;
        for (const node of Array.from(this.document.querySelectorAll<HTMLElement>('#chat .oc-goal-resume-control'))) node.classList.remove('oc-goal-resume-control');
        for (const row of Array.from(this.document.querySelectorAll<HTMLElement>('#chat .message-row'))) {
            row.classList.remove('oc-goal-join-before', 'oc-goal-join-after');
        }
    }
}
