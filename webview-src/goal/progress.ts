import type { GoalActivity, GoalRuntime, GoalState } from '../../src/goal/GoalProtocol';
export function goalProgressLabel(goal: GoalState, runtime?: GoalRuntime, unavailable = false, now = Date.now()): string {
    if (unavailable) return 'Goal observation unavailable';
    if (goal.status === 'complete') return 'Goal completed';
    if (goal.status === 'paused') return runtime?.available && now - runtime.observedAt <= 20000 && runtime.children.length ? `Goal paused - ${runtime.children.length} background task(s) still running` : 'Goal paused';
    if (!runtime?.available || now - runtime.observedAt > 20000) return 'Goal active - observation unavailable';
    if (runtime.parentRunning) return 'Goal running';
    if (runtime.children.length) return `Goal active - waiting for ${runtime.children.length} background task${runtime.children.length === 1 ? '' : 's'}`;
    return 'Goal active - awaiting continuation';
}
/** Ordinary assistant activity after chat final; never writes canonical text or turn finality. */
export class GoalProgress {
    readonly element: HTMLElement;
    readonly badge: HTMLElement;
    private cardSignature = '';
    private readonly cards: HTMLElement;
    private readonly status: HTMLElement;
    constructor(private readonly document: Document,
        private readonly renderSubagents?: (container: HTMLElement, goalId: string, rows: GoalActivity[]) => boolean) {
        this.cards = document.createElement('div');
        this.status = document.createElement('div'); this.status.className = 'message-status';
        this.element = document.createElement('div'); this.element.className = 'oc-goal-live';
        this.badge = document.createElement('span'); this.badge.className = 'oc-goal-badge';
    }
    update(goal: GoalState, runtime?: GoalRuntime, error = '', now = Date.now(), replyPending = false) {
        const label = error ? 'Goal status unavailable' : goal.status === 'complete' ? replyPending ? 'Goal finishing' : 'Goal completed' : goal.status === 'paused' ? 'Goal paused' : 'Goal running';
        if (this.badge.textContent !== label) this.badge.textContent = label;
        this.badge.dataset.state = error ? 'unavailable' : goal.status === 'complete' && replyPending ? 'active' : goal.status;
        const fresh = !error && runtime?.available && now - runtime.observedAt <= 20000;
        const rows = fresh && goal.status !== 'complete' ? runtime.children : [];
        const key = JSON.stringify([goal.id, rows]);
        if (key !== this.cardSignature) {
            this.cards.replaceChildren(); this.cardSignature = key;
            if (rows.length && !this.renderSubagents?.(this.cards, goal.id, rows)) for (const row of rows) {
                const entry = this.document.createElement('div'); entry.className = 'subagent-inline-entry';
                entry.textContent = `${row.agent ? row.agent + ': ' : ''}${row.title}`; this.cards.append(entry);
            }
        }
        if (rows.length) { if (this.cards.parentElement !== this.element) this.element.insertBefore(this.cards, this.element.firstChild); }
        else this.cards.remove();
        const activeTools = fresh && runtime.parentRunning ? runtime.parent?.tools.filter(t => t.status === 'running' || t.status === 'streaming') || [] : [];
        const text = goal.status === 'complete' ? error ? 'Final reply unavailable; retrying...' : replyPending ? 'Waiting for final reply...' : '' : !fresh ? 'Activity unavailable' : runtime.parentRunning
            ? activeTools.length ? 'Running: ' + activeTools.map(t => t.name).join(', ') : 'Thinking...'
            : rows.length ? `Waiting for ${rows.length} background task${rows.length === 1 ? '' : 's'}`
            : goal.status === 'paused' ? 'Paused' : 'Waiting for continuation...';
        if (this.status.textContent !== text) this.status.textContent = text;
        if (text) { if (this.status.parentElement !== this.element) this.element.append(this.status); }
        else this.status.remove();
    }
}
