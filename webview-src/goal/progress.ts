import type { GoalRuntime, GoalState } from '../../src/goal/GoalProtocol';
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
    constructor(private readonly document: Document, compact = false) {
        this.element = document.createElement('section'); this.element.className = compact ? 'oc-goal-live' : 'oc-goal-progress';
        this.element.setAttribute('aria-label', 'Live Goal progress');
    }
    update(goal: GoalState, runtime?: GoalRuntime, error = '', now = Date.now()) {
        const fresh = !error && runtime?.available && now - runtime.observedAt <= 20000;
        const rows = fresh && goal.status !== 'complete' ? [...(runtime.parentRunning && runtime.parent ? [runtime.parent] : []), ...runtime.children] : [];
        const signature = JSON.stringify([goal.id, goal.status, goal.reason, goalProgressLabel(goal, runtime, !!error, now),
            rows, fresh && goal.status !== 'complete' ? age(runtime.observedAt, now) : '', rows.map(r => r.lastActivityAt ? age(r.lastActivityAt, now) : ''), runtime?.parent?.lastActivityAt ? age(runtime.parent.lastActivityAt, now) : '']);
        if (signature === this.signature) return;
        this.signature = signature; this.element.replaceChildren();
        this.element.dataset.tone = error || goal.status === 'active' && (!fresh || !runtime.parentRunning && !runtime.children.length) ? 'attention' : goal.status;
        const title = this.document.createElement('strong'); title.textContent = goalProgressLabel(goal, runtime, !!error, now);
        this.element.append(title);
        if (goal.status === 'complete') {
            if (goal.reason) { const reason = this.document.createElement('p'); reason.textContent = goal.reason; this.element.append(reason); }
            return;
        }
        const checked = this.document.createElement('small'); checked.textContent = fresh ? `Live observation ${age(runtime.observedAt, now)} ago` : 'Current execution state is unknown; no automatic retry.';
        this.element.append(checked);
        if (fresh && !runtime.parentRunning && runtime.parent?.lastActivityAt) {
            const last = this.document.createElement('small'); last.textContent = 'Last parent activity ' + age(runtime.parent.lastActivityAt, now) + ' ago'; this.element.append(last);
        }
        for (const row of rows) {
            const entry = this.document.createElement('div'); entry.className = 'oc-goal-task';
            const name = this.document.createElement('div'); name.textContent = `${row.agent ? row.agent + ': ' : ''}${row.title}`;
            const info = this.document.createElement('small');
            info.textContent = `Running${row.lastActivityAt ? ' - activity ' + age(row.lastActivityAt, now) + ' ago' : ''}` +
                (row.tools.length ? ' - recent tools: ' + row.tools.map(tool => `${tool.name} (${tool.status})`).join(', ') : '');
            entry.append(name, info); this.element.append(entry);
        }
    }
}
