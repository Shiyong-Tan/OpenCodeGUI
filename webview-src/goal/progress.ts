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
const age = (stamp: number, now: number) => {
    const seconds = Math.max(0, Math.floor((now - stamp) / 1000));
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
/** Ephemeral presentation only: neither chat finality nor Goal completion is inferred here. */
export class GoalProgress {
    readonly element: HTMLElement;
    private signature = '';
    private cardSignature = '';
    private checked?: HTMLElement;
    private parentAge?: HTMLElement;
    private ageRows: Array<{ node: HTMLElement; row: GoalActivity }> = [];
    private activityInfo(row: GoalActivity, now: number): string {
        return `Running${row.lastActivityAt ? ' - activity ' + age(row.lastActivityAt, now) + ' ago' : ''}` +
            (row.tools.length ? ' - recent tools: ' + row.tools.map(tool => `${tool.name} (${tool.status})`).join(', ') : '');
    }
    private readonly cards: HTMLElement;
    constructor(private readonly document: Document, compact = false,
        private readonly renderSubagents?: (container: HTMLElement, goalId: string, rows: GoalActivity[]) => boolean) {
        this.cards = document.createElement('div');
        this.element = document.createElement('section'); this.element.className = compact ? 'oc-goal-live' : 'oc-goal-progress';
        this.element.setAttribute('aria-label', 'Live Goal progress');
    }
    update(goal: GoalState, runtime?: GoalRuntime, error = '', now = Date.now()) {
        const fresh = !error && runtime?.available && now - runtime.observedAt <= 20000;
        const rows = fresh && goal.status !== 'complete' ? [...(runtime.parentRunning && runtime.parent ? [runtime.parent] : []), ...runtime.children] : [];
        const checkedText = fresh ? `Live observation ${age(runtime.observedAt, now)} ago` : 'Current execution state is unknown; no automatic retry.';
        const parentText = runtime?.parent?.lastActivityAt ? 'Last parent activity ' + age(runtime.parent.lastActivityAt, now) + ' ago' : '';
        const signature = JSON.stringify([goal.id, goal.status, goal.reason, goalProgressLabel(goal, runtime, !!error, now),
            rows, !!fresh, runtime?.parent?.lastActivityAt, error]);
        if (signature === this.signature) {
            if (this.checked && this.checked.textContent !== checkedText) this.checked.textContent = checkedText;
            if (this.parentAge && this.parentAge.textContent !== parentText) this.parentAge.textContent = parentText;
            for (const { node, row } of this.ageRows) {
                const text = this.activityInfo(row, now); if (node.textContent !== text) node.textContent = text;
            }
            return;
        }
        this.signature = signature; this.element.replaceChildren(); this.checked = undefined; this.parentAge = undefined; this.ageRows = [];
        this.element.dataset.tone = error || goal.status === 'active' && (!fresh || !runtime.parentRunning && !runtime.children.length) ? 'attention' : goal.status;
        const title = this.document.createElement('strong'); title.textContent = goalProgressLabel(goal, runtime, !!error, now);
        this.element.append(title);
        if (goal.status === 'complete') {
            this.cards.replaceChildren(); this.cardSignature = '';
            if (goal.reason) { const reason = this.document.createElement('p'); reason.textContent = goal.reason; this.element.append(reason); }
            return;
        }
        const checked = this.document.createElement('small'); checked.textContent = checkedText; this.checked = checked;
        this.element.append(checked);
        if (fresh && !runtime.parentRunning && runtime.parent?.lastActivityAt) {
            const last = this.document.createElement('small'); last.textContent = parentText; this.parentAge = last; this.element.append(last);
        }
        const children = fresh ? runtime.children : [];
        let renderedCards = false;
        if (children.length && this.renderSubagents) {
            const key = JSON.stringify([goal.id, children]);
            if (key !== this.cardSignature) {
                this.cards.replaceChildren();
                renderedCards = this.renderSubagents(this.cards, goal.id, children);
                this.cardSignature = renderedCards ? key : '';
            } else renderedCards = true;
        } else { this.cardSignature = ''; this.cards.replaceChildren(); }
        for (const row of rows.filter(row => !renderedCards || row.sessionId === runtime?.parent?.sessionId)) {
            const entry = this.document.createElement('div'); entry.className = 'oc-goal-task';
            const name = this.document.createElement('div'); name.textContent = `${row.agent ? row.agent + ': ' : ''}${row.title}`;
            const info = this.document.createElement('small');
            info.textContent = this.activityInfo(row, now); this.ageRows.push({ node: info, row });
            entry.append(name, info); this.element.append(entry);
        }
        if (renderedCards) this.element.append(this.cards);
    }
}
