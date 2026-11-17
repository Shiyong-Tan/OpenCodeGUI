import { parseGoal, goalCommand, type GoalState, type GoalAction } from '../../src/goal/GoalProtocol';
export interface GoalUiHost {
    sessionId(): string; busy(): boolean;
    messages(): Array<{ id: string; role?: string; meta?: { clientId?: string } }>;
    start(action: GoalAction): string | false;
    reveal?(messageId: string): void;
}
interface GoalUiStorage { read(): Record<string, string>; write(anchors: Record<string, string>): void }
/** Native state is never persisted here. Only the message anchor survives reload. */
export function mountGoal(document: Document, host: GoalUiHost, send: (value: unknown) => void,
    receive: (handler: (value: unknown) => void) => void, storage: GoalUiStorage) {
    const button = document.createElement('button'); button.id = 'goal-enable'; button.type = 'button';
    button.textContent = '\u25ce'; button.title = 'Set a Goal'; button.setAttribute('aria-label', 'Set a Goal');
    const anchor = document.querySelector('#supervisor-enable') || document.querySelector('.variant-wrapper');
    anchor?.parentNode?.insertBefore(button, anchor.nextSibling);
    const style = document.createElement('style'); style.textContent = `
#goal-enable{background:transparent;border:1px solid transparent;color:var(--vscode-descriptionForeground);font:inherit;font-size:20px;border-radius:6px;padding:2px 7px;cursor:pointer}
#goal-enable:hover,#goal-enable[data-active=true]{color:var(--vscode-textLink-foreground);background:var(--vscode-toolbar-hoverBackground)}
.oc-goal{font:inherit;color:var(--vscode-foreground);border:1px solid var(--vscode-widget-border);border-radius:10px;padding:12px 14px;margin-top:10px;background:var(--vscode-editorWidget-background);line-height:1.5;white-space:normal}
.oc-goal header{display:flex;gap:8px;align-items:center;font-weight:600}.oc-goal p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}.oc-goal small{color:var(--vscode-descriptionForeground)}
.oc-goal-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.oc-goal button{font:inherit;border:1px solid var(--vscode-button-border,transparent);border-radius:5px;padding:4px 10px;cursor:pointer;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
.oc-goal button:hover{background:var(--vscode-button-secondaryHoverBackground)}.oc-goal button:disabled{opacity:.5;cursor:default}
.oc-goal-editor{position:fixed;inset:15% 8% auto;z-index:10000;max-height:70vh;overflow:auto;box-shadow:0 8px 28px #0005}
.oc-goal textarea{display:block;box-sizing:border-box;width:100%;min-height:78px;resize:vertical;margin:6px 0 12px;padding:8px;font:inherit;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);border-radius:5px}
.oc-goal [role=alert]{color:var(--vscode-errorForeground)}
`; document.head.append(style);
    const card = document.createElement('section'); card.className = 'oc-goal'; card.setAttribute('aria-label', 'Session Goal');
    const anchors = storage.read();
    let sessionId = '__unselected__', goal: GoalState | null = null, available = false, error = '', request = '', serial = 0;
    let pending = false, deadline = 0, editor: HTMLElement | undefined, pendingAnchor = '', starting = false;
    let lastRead = 0, disposed = false, startDeadline = 0, rendered = '';
    const generation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const nextRequest = () => request = `goal-${generation}-${++serial}`;
    const read = () => {
        if (request || disposed) return;
        lastRead = Date.now(); deadline = Date.now() + 20000;
        send({ type: 'goalRead', sessionId, requestId: nextRequest() });
    };
    const locate = () => {
        if (!goal || !sessionId || sessionId !== host.sessionId()) { card.remove(); return; }
        const id = anchors[sessionId + ':' + goal.id];
        const message = host.messages().find(m => m.id === id || m.meta?.clientId === id);
        const node = message && Array.from(document.querySelectorAll<HTMLElement>('#chat .message[data-message-id]'))
            .find(el => el.dataset.messageId === message.id);
        if (message?.id.startsWith('msg_') && message.id !== id) {
            anchors[sessionId + ':' + goal.id] = message.id; storage.write(anchors);
        }
        // Known hidden/virtualized anchors must not jump to an unrelated bubble.
        if (id && !node) { card.remove(); return; }
        const parent = node?.querySelector('.message-content') || node || document.getElementById('chat');
        if (parent && card.parentElement !== parent) parent.appendChild(card);
    };
    const actionButton = (label: string, action: GoalAction) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.disabled = pending || !!error || (action.kind === 'resume' && host.busy());
        b.onclick = () => command(action); return b;
    };
    const render = () => {
        button.dataset.active = String(goal?.status === 'active');
        button.disabled = pending || !!error || !available || (!goal && host.busy());
        button.title = error || (!available ? 'Goal is unavailable in this OpenCode service' : goal ? 'Show session Goal' : 'Set a Goal');
        const signature = JSON.stringify([goal, error, pending, host.busy()]);
        if (signature === rendered) { locate(); return; }
        rendered = signature; card.replaceChildren();
        if (!goal) { card.remove(); return; }
        const title = document.createElement('header'); title.textContent = `\u25ce Goal \u00b7 ${error ? 'Observation unavailable' : goal.status === 'complete' ? 'Completed' : goal.status === 'paused' ? 'Paused' : 'Active'}`;
        const objective = document.createElement('p'); objective.textContent = goal.objective;
        const detail = document.createElement('small'); detail.textContent = error || goal.reason || `Round ${goal.rounds} / ${goal.maxRounds}`;
        const actions = document.createElement('div'); actions.className = 'oc-goal-actions';
        if (goal.status === 'active') actions.append(actionButton('Pause', { kind: 'pause' }));
        if (goal.status === 'paused') actions.append(actionButton('Continue', { kind: 'resume' }));
        const edit = document.createElement('button'); edit.textContent = 'Edit goal'; edit.disabled = pending || host.busy() || !!error; edit.onclick = () => openEditor();
        actions.append(edit, actionButton('End goal', { kind: 'clear' }));
        const hint = document.createElement('small'); hint.textContent = 'Pause / End stops automatic continuation; running tools and processes may continue.';
        card.append(title, objective, detail, actions, hint); locate();
    };
    const command = (action: GoalAction) => {
        if (pending || !available) return;
        if (action.kind === 'set' || action.kind === 'resume') {
            if (host.busy()) return;
            const localId = host.start({ ...action, expectedGoalId: goal?.id ?? null }); if (!localId) return;
            pendingAnchor = localId; starting = true; pending = true; startDeadline = Date.now() + 20000; lastRead = 0;
            editor?.remove(); editor = undefined; render(); return;
        }
        pending = true; deadline = Date.now() + 20000;
        send({ type: 'goalCommand', sessionId, requestId: nextRequest(), action, expectedGoalId: goal?.id }); render();
    };
    const openEditor = () => {
        if (!available || pending || host.busy()) return;
        const target = sessionId;
        editor?.remove(); editor = document.createElement('section'); editor.className = 'oc-goal oc-goal-editor';
        editor.setAttribute('role', 'dialog'); editor.setAttribute('aria-modal', 'true'); editor.setAttribute('aria-label', 'Set session Goal');
        const heading = document.createElement('header'); heading.textContent = 'Session Goal';
        const saved = goal?.objective || '', marker = '\n\nAcceptance criteria:\n', split = saved.lastIndexOf(marker);
        const label = document.createElement('label'); label.textContent = 'Objective';
        const objective = document.createElement('textarea'); objective.maxLength = 4000; objective.value = split < 0 ? saved : saved.slice(0, split); label.append(objective);
        const criteriaLabel = document.createElement('label'); criteriaLabel.textContent = 'Acceptance criteria (optional)';
        const criteria = document.createElement('textarea'); criteria.maxLength = 4000; criteria.value = split < 0 ? '' : saved.slice(split + marker.length); criteriaLabel.append(criteria);
        const note = document.createElement('small'); note.textContent = 'OpenCode reviews progress and continues automatically. Reviews and continuations use model tokens. Combined limit: 4,000 characters.';
        const feedback = document.createElement('p'); feedback.setAttribute('role', 'alert');
        const actions = document.createElement('div'); actions.className = 'oc-goal-actions';
        const start = document.createElement('button'); start.textContent = goal ? 'Replace and start' : 'Start goal';
        start.onclick = () => {
            if (target !== sessionId || host.busy()) { feedback.textContent = 'Wait until this conversation is idle.'; return; }
            const action: GoalAction = { kind: 'set', objective: objective.value, criteria: criteria.value };
            try { goalCommand(action); } catch (cause) { feedback.textContent = cause instanceof Error ? cause.message : 'Invalid goal'; return; }
            command(action);
        };
        const cancel = document.createElement('button'); cancel.textContent = 'Cancel'; cancel.onclick = () => { editor?.remove(); editor = undefined; button.focus(); };
        editor.onkeydown = event => { if (event.key === 'Escape') cancel.click(); };
        actions.append(start, cancel); editor.append(heading, label, criteriaLabel, note, feedback, actions); document.body.append(editor); objective.focus();
    };
    button.onclick = () => {
        if (!goal) openEditor(); else {
            const id = anchors[sessionId + ':' + goal.id];
            const message = host.messages().find(m => m.id === id || m.meta?.clientId === id);
            if (message) host.reveal?.(message.id);
            locate(); if (card.isConnected) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    };
    const select = () => {
        const id = host.sessionId(); if (id === sessionId) return;
        const retainStart = sessionId === '' && starting;
        sessionId = id; request = ''; goal = null; error = ''; available = false;
        if (!retainStart) { pending = false; starting = false; pendingAnchor = ''; }
        editor?.remove(); editor = undefined; card.remove(); render(); read();
    };
    receive(value => {
        if (!value || typeof value !== 'object') return;
        const m = value as Record<string, unknown>; select();
        if (m.type !== 'goalState' || m.sessionId !== sessionId || m.requestId !== request) return;
        request = '';
        if (typeof m.error === 'string') { error = m.error; pending = false; starting = false; render(); return; }
        try {
            const next = parseGoal(m.goal);
            if (goal && next?.id === goal.id && next.updatedAt < goal.updatedAt) { read(); return; }
            if (pendingAnchor && next && (!goal || next.id !== goal.id || next.updatedAt > goal.updatedAt)) {
                anchors[sessionId + ':' + next.id] ??= pendingAnchor; storage.write(anchors); pendingAnchor = ''; starting = false;
            }
            goal = next; available = m.supported === true; error = ''; if (!starting) pending = false; render();
        } catch { error = 'Invalid Goal state. Refresh to recover.'; pending = false; render(); }
    });
    const timer = setInterval(() => {
        select();
        if (request && Date.now() > deadline) { request = ''; pending = false; error = 'Goal response timed out; state is uncertain. Refresh before retrying.'; render(); }
        if (starting && Date.now() > startDeadline) { pending = false; starting = false; error = 'Goal start is unconfirmed. Refresh before retrying.'; render(); }
        if (Date.now() - lastRead > 5000) read();
        render();
    }, 1000);
    const chat = document.getElementById('chat');
    const observer = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(() => {
        if (goal && sessionId === host.sessionId() && !card.isConnected) locate();
    });
    if (chat) observer?.observe(chat, { childList: true, subtree: true });
    select();
    return { dispose() { disposed = true; clearInterval(timer); observer?.disconnect(); editor?.remove(); card.remove(); button.remove(); style.remove(); } };
}
