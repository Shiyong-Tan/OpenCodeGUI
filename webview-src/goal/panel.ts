import { GoalAssistantCardProjection } from './assistant-card';
import { GoalResumePresentation, type ResumeHost, type ResumeLink, type GoalReplyView } from './resume-presentation';
import { GoalProgress, goalProgressLabel } from './progress';
import { GoalReplyReceiver, type GoalReplyHost } from './reply';
import { parseGoalHistory } from '../../src/goal/GoalHistoryProtocol';
import { GoalUserCardProjection } from './user-card';
import { receiveGoalRoot, preserveVisibleGoalRoots, type GoalRootHost } from './root';
import { parseGoal, parseGoalRuntime, goalCommand, type GoalState, type GoalAction, type GoalRuntime, type GoalActivity } from '../../src/goal/GoalProtocol';
export interface GoalEndAction { canEnd(sessionId: string): boolean; end(sessionId: string): void }
export interface GoalUiHost extends ResumeHost, GoalReplyHost, GoalRootHost {
    sessionId(): string; busy(): boolean;
    messages(): ReturnType<ResumeHost['messages']>;
    start(action: GoalAction): string | false;
    reveal?(messageId: string): void;
    canAppend?(controlId: string): boolean;
    setSendBlock?(lookup: (sessionId: string) => string, end?: GoalEndAction): () => void;
    refreshSendGate?(): void;
    setUserCardRenderer?(prepare: (root: HTMLElement, sessionId: string) => void): () => void;
    append?(controlId: string): void;
    renderSubagents?(container: HTMLElement, goalId: string, sessionId: string, rows: GoalActivity[]): boolean;
}
interface GoalUiStorage { read(): Record<string, string>; write(anchors: Record<string, string>): void; readResumes?(): unknown; writeResumes?(links: ResumeLink[]): void; readViews?(): unknown; writeViews?(views: GoalReplyView[]): void }
/** Native state is reread; persisted identity projections and clock accounting cannot command execution. */
export function mountGoal(document: Document, host: GoalUiHost, send: (value: unknown) => void,
    receive: (handler: (value: unknown) => void) => void, storage: GoalUiStorage) {
    const button = document.createElement('button'); button.id = 'goal-enable'; button.type = 'button';
    button.textContent = 'Goal'; button.title = 'Set a Goal'; button.setAttribute('aria-label', 'Set a Goal');
    const anchor = document.querySelector('#supervisor-enable') || document.querySelector('.variant-wrapper');
    anchor?.parentNode?.insertBefore(button, anchor.nextSibling);
    const style = document.createElement('style'); style.textContent = `
#goal-enable{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;background:transparent;border:1px solid transparent;color:var(--vscode-descriptionForeground);font:11px var(--vscode-font-family);border-radius:6px;padding:3px 5px;cursor:pointer}
#goal-enable::before{content:"\u25ce";font-size:16px;line-height:1}#goal-enable[data-active=true]::before{content:"\u25c9"}
@media(max-width:420px){#goal-enable{font-size:0;gap:0;padding:3px}}
#goal-enable:hover,#goal-enable[data-active=true]{color:var(--vscode-textLink-foreground);background:var(--vscode-toolbar-hoverBackground)}
.oc-goal{font:inherit;color:var(--vscode-foreground);border:1px solid var(--vscode-widget-border);border-radius:10px;padding:12px 14px;margin-top:10px;background:var(--vscode-editorWidget-background);line-height:1.5;white-space:normal}
.oc-goal header{display:flex;gap:8px;align-items:center;font-weight:600}.oc-goal p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}.oc-goal small{color:var(--vscode-descriptionForeground)}
.oc-goal-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.oc-goal button{font:inherit;border:1px solid var(--vscode-button-border,transparent);border-radius:5px;padding:4px 10px;cursor:pointer;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
.oc-goal button:hover{background:var(--vscode-button-secondaryHoverBackground)}.oc-goal button:disabled{opacity:.5;cursor:default}
.message.user .message-content:has(>.oc-goal)>.message-user-text{display:none}
.message.user .oc-goal{background:transparent;color:inherit;border:0;padding:0;margin:0}.message.user .oc-goal small{color:inherit;opacity:.8}
.oc-goal-editor{box-sizing:border-box;min-width:0;background:transparent;border:0;padding:14px 16px 10px;margin:0;max-height:55vh;overflow:auto}
.input-container:has(>.oc-goal-editor)>.composer-input-layer,.input-container:has(>.oc-goal-editor)>.attachment-list,.input-container:has(>.oc-goal-editor)>.input-token-list,.input-container:has(>.oc-goal-editor) #send-btn{display:none}
.oc-goal-editor header{margin-bottom:12px}.oc-goal-editor label{display:block;margin-top:12px}.oc-goal-editor .oc-goal-actions{justify-content:flex-end}
.oc-goal-editor .oc-goal-primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
.oc-goal textarea{display:block;box-sizing:border-box;width:100%;min-height:78px;resize:vertical;margin:6px 0 12px;padding:8px;font:inherit;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,transparent);border-radius:5px}
.oc-goal-editor textarea{resize:none;padding:10px 12px;line-height:1.5}.oc-goal-editor textarea:focus-visible{border-color:var(--vscode-focusBorder)}
.oc-goal-editor::-webkit-scrollbar,.oc-goal-editor textarea::-webkit-scrollbar{width:6px;height:6px}
.oc-goal-editor::-webkit-scrollbar-track,.oc-goal-editor textarea::-webkit-scrollbar-track,.oc-goal-editor::-webkit-scrollbar-corner,.oc-goal-editor textarea::-webkit-scrollbar-corner{background:transparent}
.oc-goal-editor::-webkit-scrollbar-thumb,.oc-goal-editor textarea::-webkit-scrollbar-thumb{background:var(--vscode-scrollbarSlider-background,#8885);border-radius:6px}
.oc-goal-editor::-webkit-scrollbar-thumb:hover,.oc-goal-editor textarea::-webkit-scrollbar-thumb:hover{background:var(--vscode-scrollbarSlider-hoverBackground,#8888)}
.oc-goal-editor::-webkit-scrollbar-button,.oc-goal-editor textarea::-webkit-scrollbar-button{display:none;width:0;height:0}
.oc-goal-resume-control>.message-content>.message-user-text{display:none}
.oc-goal-view-row>.message-processing-time{display:none}.oc-goal-time{align-self:flex-end;flex:0 0 auto;margin:0 0 2px 7px;font-size:.75em;line-height:1.2;color:var(--vscode-descriptionForeground);opacity:.7;white-space:nowrap;user-select:none}
.oc-goal-live{display:contents}.oc-goal [role=alert]{color:var(--vscode-errorForeground)}
.oc-goal-badge{display:table;margin:0 0 6px;padding:1px 6px;border-radius:4px;font-size:.75em;font-style:normal;font-weight:500;line-height:1.4;color:var(--vscode-textLink-foreground);background:color-mix(in srgb,var(--vscode-textLink-foreground) 12%,transparent)}
.oc-goal-badge[data-state=paused]{color:var(--vscode-editorWarning-foreground,#cca700);background:color-mix(in srgb,var(--vscode-editorWarning-foreground,#cca700) 12%,transparent)}
.oc-goal-badge[data-state=complete]{color:var(--vscode-testing-iconPassed,#73c991);background:color-mix(in srgb,var(--vscode-testing-iconPassed,#73c991) 12%,transparent)}
.oc-goal-badge[data-state=unavailable]{color:var(--vscode-descriptionForeground);background:var(--vscode-toolbar-hoverBackground)}
`; document.head.append(style);
    let card = document.createElement('section'); card.className = 'oc-goal'; card.setAttribute('aria-label', 'Session Goal');
    const createProgress = () => new GoalProgress(document, host.renderSubagents ? (container, goalId, rows) =>
        host.renderSubagents!(container, goalId, host.sessionId(), rows) : undefined);
    let live = createProgress();
    let runtime: GoalRuntime | undefined;
    let footerMessageId = '', footerGoalId = '';
    const anchors = storage.read();
    const replies = new GoalReplyReceiver(host);
    const resumes = new GoalResumePresentation(document, host, storage.readResumes?.(), links => storage.writeResumes?.(links), storage.readViews?.(), views => storage.writeViews?.(views));
    let sessionId = '__unselected__', goal: GoalState | null = null, available = false, error = '', request = '', serial = 0;
    let pending = false, deadline = 0, editor: HTMLElement | undefined, pendingAnchor = '', starting = false;
    let lastRead = 0, disposed = false, startDeadline = 0, rendered = '';
    let pendingGoalStart: number | undefined;
    let replyPending = false, replyError = '';
    let replyScopeRead: string | undefined;
    let goalStateChecked = false;
    const userCards = new GoalUserCardProjection(() => {
        const rootId = goal && anchors[sessionId + ':' + goal.id];
        return goal && rootId && sessionId === host.sessionId() ? { sessionId, goalId: goal.id,
            rootId: host.canonicalId?.(sessionId, rootId) || rootId, card } : undefined;
    }, (session, id) => host.canonicalId?.(session, id) || id);
    const assistantCards = new GoalAssistantCardProjection(() => {
        const id = goal && resumes.display(goal.id);
        return goal && id && sessionId === host.sessionId() ? { sessionId, goalId: goal.id,
            messageId: host.canonicalId?.(sessionId, id) || id, activity: !host.busy() } : undefined;
    }, (session, id) => host.canonicalId?.(session, id) || id, () => {
        const prepared = createProgress();
        if (goal) prepared.update(goal, runtime, error || replyError, Date.now(), replyPending);
        return prepared;
    });
    const detachRootHydrator = host.setRootHydrator?.(payload => preserveVisibleGoalRoots(host,payload));
    const detachUserCards = host.setUserCardRenderer?.((root, session) => { resumes.prepare(root, session); userCards.prepare(root, session); assistantCards.prepare(root, session); });
    const canEnd = (id: string) => id === sessionId && goal?.status === 'active' && available && !pending && !starting && !error;
    const detachSendBlock = host.setSendBlock?.(id => {
        if (id !== sessionId) return '';
        if (pending || starting || goal?.status === 'active' || (goal?.status === 'complete' && replyPending)) return 'Goal is running. End or pause it before sending another message.';
        if (!goalStateChecked && Object.keys(anchors).some(key => key.startsWith(id + ':'))) return 'Checking Goal status. Wait before sending another message.';
        return '';
    }, { canEnd, end: id => { if (canEnd(id)) command({ kind: 'clear' }); } });
    const restoreHistory = (value: unknown) => {
        const history = parseGoalHistory(value, sessionId);
        let changed = false;
        for (const proof of history) if (proof.kind === 'root' && host.messages().some(m => m.role === 'user' &&
            (host.canonicalId?.(sessionId, m.id) || m.id) === proof.id) && !anchors[sessionId + ':' + proof.goalId]) {
            anchors[sessionId + ':' + proof.goalId] = proof.id; changed = true;
        }
        if (changed) storage.write(anchors);
        resumes.restoreHistory(history, sessionId);
    };
    const generation = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const nextRequest = () => request = `goal-${generation}-${++serial}`;
    const read = () => {
        if (request || disposed) return;
        lastRead = Date.now(); deadline = Date.now() + 20000;
        const rootId = goal && anchors[sessionId + ':' + goal.id];
        const root = rootId && (host.canonicalId?.(sessionId, rootId) || rootId);
        replyScopeRead = goal && root?.startsWith('msg_') ? goal.id : undefined;
        const users = host.messages().filter(m=>m.role==='user').map(m=>host.canonicalId?.(sessionId,m.id)||m.id).filter(id=>id.startsWith('msg_'));
        send({ type: 'goalRead', sessionId, requestId: nextRequest(),
            historyUserIds: [...users.filter(id => id !== root).slice(-31), ...(root && users.includes(root) ? [root] : [])],
            ...(goal && root?.startsWith('msg_') ? { goalId: goal.id, rootId: root, replyVersion: replies.version(goal.id) } : {}) });
    };
    const locate = () => {
        if (!goal || !sessionId || sessionId !== host.sessionId()) { card.remove(); live.element.remove(); live.badge.remove(); return; }
        const id = anchors[sessionId + ':' + goal.id];
        const messages = host.messages();
        const message = messages.find(m => m.role === 'user' && (m.id === id || m.meta?.clientId === id));
        const node = message && Array.from(document.querySelectorAll<HTMLElement>('#chat .message[data-message-id]'))
            .find(el => el.dataset.messageId === message.id);
        if (message?.id.startsWith('msg_') && message.id !== id) {
            anchors[sessionId + ':' + goal.id] = message.id; storage.write(anchors);
        }
        // Known hidden/virtualized anchors must not jump to an unrelated bubble.
        if (id && !node) card.remove();
        const parent = node?.querySelector('.message-content') || node || document.getElementById('chat');
        const prepared = node && parent?.querySelector<HTMLElement>('.oc-goal');
        if (prepared?.dataset.goalCardGoal === goal.id) card = prepared;
        if (parent && (!id || node) && card.parentElement !== parent) parent.insertBefore(card, parent.firstChild);
        if (footerGoalId !== goal.id) { footerGoalId = goal.id; footerMessageId = ''; }
        const displayId = resumes.display(goal.id);
        const assistant = displayId ? messages.find(m => m.id === displayId || m.meta?.clientId === displayId) : undefined;
        const bubble = assistant && Array.from(document.querySelectorAll<HTMLElement>('#chat .message[data-message-id]')).find(el => el.dataset.messageId === assistant.id);
        const preparedLive = bubble && assistantCards.adopt(bubble, goal.id);
        if (preparedLive && preparedLive !== live) { live.element.remove(); live.badge.remove(); live = preparedLive; live.update(goal, runtime, error || replyError, Date.now(), replyPending); }
        const target = bubble?.querySelector('.message-content') || bubble;
        if (bubble) { if (live.badge.parentElement !== bubble) bubble.insertBefore(live.badge, bubble.firstChild); }
        else live.badge.remove();
        if (target && !host.busy()) {
            if (assistant?.id.startsWith('msg_')) footerMessageId = assistant.id;
            if (live.element.parentElement !== target) target.appendChild(live.element);
        } else live.element.remove();
    };
    const actionButton = (label: string, action: GoalAction) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.disabled = pending || !!error || (action.kind === 'resume' && host.busy());
        b.onclick = () => command(action); return b;
    };
    const render = () => {
        resumes.sync();
        host.refreshSendGate?.();
        const apply = editor?.querySelector<HTMLButtonElement>('.oc-goal-primary');
        if (apply) {
            apply.disabled = pending || host.busy() || !!error;
            apply.title = host.busy() ? 'Finish the current turn and leave Append mode before applying changes.' : '';
        }
        if (goal) live.update(goal, runtime, error || replyError, Date.now(), replyPending);
        button.dataset.active = String(!!goal && goal.status !== 'complete');
        button.disabled = pending || !!error || !available || (!goal && host.busy());
        button.title = error || (!available ? 'Goal is unavailable in this OpenCode service' : goal?.status === 'complete' ? 'Set a new Goal' : goal ? goalProgressLabel(goal, runtime, !!error) : 'Set a Goal');
        const appendRoot = goal ? resumes.control(goal.id) || anchors[sessionId + ':' + goal.id] : undefined;
        const appendReady = !!appendRoot && !!host.canAppend?.(appendRoot);
        const signature = JSON.stringify([goal, error, pending, host.busy(), appendReady ? appendRoot : null, appendReady]);
        if (signature === rendered) { locate(); return; }
        locate();
        rendered = signature; card.replaceChildren();
        if (!goal) { card.remove(); live.element.remove(); live.badge.remove(); return; }
        card.dataset.goalCardGoal = goal.id;
        const title = document.createElement('header'); title.textContent = '\u25ce Goal';
        const objective = document.createElement('p'); objective.textContent = goal.objective;
        card.append(title, objective);
        if (goal.status === 'complete') { locate(); return; }
        const actions = document.createElement('div'); actions.className = 'oc-goal-actions';
        if (appendRoot && appendReady) {
            const append = document.createElement('button'); append.type = 'button'; append.textContent = 'Append';
            append.onclick = () => host.append?.(appendRoot); actions.append(append);
        }

        if (goal.status === 'active') actions.append(actionButton('Pause', { kind: 'pause' }));
        if (goal.status === 'paused') actions.append(actionButton('Continue', { kind: 'resume' }));
        const edit = document.createElement('button'); edit.textContent = 'Edit goal'; edit.disabled = pending || !!error; edit.onclick = () => openEditor();
        actions.append(edit, actionButton('End goal', { kind: 'clear' }));
        const hint = document.createElement('small'); hint.textContent = 'Pause / End stops automatic continuation; running tools and processes may continue.';
        card.append(actions, hint); locate();
    };
    const command = (action: GoalAction) => {
        if (pending || !available) return;
        if (action.kind === 'set' || action.kind === 'resume') {
            if (host.busy()) return;
            const requestedAt = Date.now();
            if (action.kind === 'resume' && goal) resumes.request(goal.id, 'resume', requestedAt);
            const previous = action.kind === 'resume' && goal ? resumes.target(anchors[sessionId + ':' + goal.id]) || (footerGoalId === goal.id ? footerMessageId : undefined) : undefined;
            const localId = host.start({ ...action, expectedGoalId: goal?.id ?? null }); if (!localId) return;
            if (action.kind === 'set') pendingGoalStart = requestedAt;
            if (action.kind === 'resume' && goal) resumes.add(goal.id, localId, previous);
            pendingAnchor = localId; starting = true; pending = true; startDeadline = Date.now() + 20000; lastRead = 0;
            editor?.remove(); editor = undefined; render(); return;
        }
        if (action.kind === 'pause' && goal) resumes.request(goal.id, 'pause');
        pending = true; deadline = Date.now() + 20000;
        send({ type: 'goalCommand', sessionId, requestId: nextRequest(), action, expectedGoalId: goal?.id }); render();
    };
    const openEditor = () => {
        if (!available || pending || (host.busy() && (!goal || goal.status === 'complete'))) return;
        const target = sessionId, editingGoalId = goal?.id ?? null;
        const editing = !!goal && goal.status !== 'complete';
        const composer = document.querySelector('.input-container');
        if (!composer) return;
        editor?.remove(); editor = document.createElement('section'); editor.className = 'oc-goal oc-goal-editor';
        editor.setAttribute('role', 'group'); editor.setAttribute('aria-label', 'Set session Goal');
        const heading = document.createElement('header'); heading.textContent = editing ? 'Edit Goal' : 'New Goal';
        const saved = editing ? goal!.objective : '', marker = '\n\nAcceptance criteria:\n', split = saved.lastIndexOf(marker);
        const label = document.createElement('label'); label.textContent = 'Objective';
        const objective = document.createElement('textarea'); objective.maxLength = 4000; objective.value = split < 0 ? saved : saved.slice(0, split); label.append(objective);
        const criteriaLabel = document.createElement('label'); criteriaLabel.textContent = 'Acceptance criteria (optional)';
        const criteria = document.createElement('textarea'); criteria.maxLength = 4000; criteria.value = split < 0 ? '' : saved.slice(split + marker.length); criteriaLabel.append(criteria);
        const note = document.createElement('small'); note.textContent = 'OpenCode reviews progress and continues automatically. Reviews and continuations use model tokens. Combined limit: 4,000 characters.';
        const feedback = document.createElement('p'); feedback.setAttribute('role', 'alert');
        const actions = document.createElement('div'); actions.className = 'oc-goal-actions';
        const start = document.createElement('button'); start.type = 'button'; start.className = 'oc-goal-primary'; start.textContent = editing ? 'Replace and start' : 'Start goal';
        start.disabled = host.busy();
        start.title = host.busy() ? 'Finish the current turn and leave Append mode before applying changes.' : '';
        if (editing) note.textContent = 'Applying changes replaces and restarts the Goal. Wait for the current turn to finish and leave Append mode first. ' + note.textContent;
        start.onclick = () => {
            if (target !== sessionId || target !== host.sessionId() || host.busy()) { feedback.textContent = 'Wait until this conversation is idle.'; return; }
            if (editingGoalId !== (goal?.id ?? null)) { feedback.textContent = 'Goal changed. Close and reopen the editor.'; return; }
            const action: GoalAction = { kind: 'set', objective: objective.value, criteria: criteria.value };
            try { goalCommand(action); } catch (cause) { feedback.textContent = cause instanceof Error ? cause.message : 'Invalid goal'; return; }
            command(action);
        };
        const cancel = document.createElement('button'); cancel.textContent = 'Cancel'; cancel.onclick = () => { editor?.remove(); editor = undefined; button.focus(); };
        editor.onkeydown = event => { if (event.key === 'Escape') cancel.click(); };
        actions.append(start, cancel); editor.append(heading, label, criteriaLabel, note, feedback, actions); composer.insertBefore(editor, composer.firstChild); objective.focus();
    };
    button.onclick = () => {
        if (!goal || goal.status === 'complete') openEditor(); else {
            const id = anchors[sessionId + ':' + goal.id];
            const message = host.messages().find(m => m.id === id || m.meta?.clientId === id);
            if (message) host.reveal?.(message.id);
            locate(); if (card.isConnected) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    };
    const select = () => {
        const id = host.sessionId(); if (id === sessionId) return;
        const retainStart = sessionId === '' && starting;
        sessionId = id; request = ''; goal = null; runtime = undefined; error = ''; available = false;
        goalStateChecked = false;
        replyPending = false; replyError = '';
        if (!retainStart) { pending = false; starting = false; pendingAnchor = ''; pendingGoalStart = undefined; }
        editor?.remove(); editor = undefined; card.remove(); render(); read();
    };
    receive(value => {
        if (!value || typeof value !== 'object') return;
        const m = value as Record<string, unknown>; select();
        if (m.type === 'sessionData' && m.sessionId === sessionId) {
            restoreHistory((m.meta as Record<string, unknown> | undefined)?.goalHistory); lastRead = 0; return;
        }
        if (m.type === 'goalReplyChanged' && m.sessionId === sessionId) { if (Date.now() - lastRead >= 1000) read(); else lastRead = 0; return; }
        if (m.type !== 'goalState' || m.sessionId !== sessionId || m.requestId !== request) return;
        request = '';
        if (typeof m.error === 'string') { error = m.error; pending = false; starting = false; render(); return; }
        try {
            restoreHistory(m.goalHistory);
            const next = parseGoal(m.goal);
            if (goal && next?.id === goal.id && next.updatedAt < goal.updatedAt) { read(); return; }
            let rootRestored = false;
            if (next && m.goalRoot) {
                const root = receiveGoalRoot(host, m.goalRoot, next.id), key = sessionId + ':' + next.id;
                rootRestored = root?.restored === true;
                if (root && anchors[key] !== root.id) { anchors[key] = root.id; storage.write(anchors); replyScopeRead = undefined; }
            }
            const acknowledgedStart = !!(pendingAnchor && next && (pendingGoalStart !== undefined
                ? !goal || next.id !== goal.id
                : next.status !== 'paused' && (!goal || next.id !== goal.id || next.updatedAt > goal.updatedAt)));
            if (acknowledgedStart && next) {
                anchors[sessionId + ':' + next.id] ??= pendingAnchor; storage.write(anchors); pendingAnchor = ''; starting = false;
            }
            if (next?.id !== goal?.id) { replyPending = false; replyError = ''; }
            const nextRoot = next && anchors[sessionId + ':' + next.id];
            const canonicalRoot = nextRoot && (host.canonicalId?.(sessionId, nextRoot) || nextRoot);
            const followup = !!next && replyScopeRead !== next.id && !!canonicalRoot?.startsWith('msg_') && m.replyPending === undefined && !m.reply;
            if (followup && next.status === 'complete') replyPending = true;
            if (typeof m.replyPending === 'boolean') replyPending = m.replyPending;
            replyError = typeof m.replyError === 'string' ? m.replyError : '';
            if (next && m.reply) {
                const root = anchors[sessionId + ':' + next.id];
                if (root) replies.accept(m.reply, next.id, host.canonicalId?.(sessionId, root) || root);
            }
            resumes.observe(next, next ? anchors[sessionId + ':' + next.id] : undefined, acknowledgedStart ? pendingGoalStart : undefined);
            if (acknowledgedStart) pendingGoalStart = undefined;
            runtime = next ? parseGoalRuntime(m.runtime, next.id, sessionId) : undefined;
            goal = next; available = m.supported === true; goalStateChecked = true; error = ''; if (!starting) pending = false; render();
            if (rootRestored) host.refresh?.();
            if (followup) read();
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
        resumes.sync();
        if (goal && sessionId === host.sessionId() && (!card.isConnected || !live.element.isConnected || !live.badge.isConnected)) locate();
    });
    if (chat) observer?.observe(chat, { childList: true, subtree: true });
    select();
    return { dispose() { disposed = true; detachRootHydrator?.(); detachUserCards?.(); detachSendBlock?.(); resumes.dispose(); clearInterval(timer); observer?.disconnect(); editor?.remove(); card.remove(); live.element.remove(); live.badge.remove(); button.remove(); style.remove(); } };
}
