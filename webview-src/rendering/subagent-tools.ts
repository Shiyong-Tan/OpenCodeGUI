export interface ToolDisplayRow { key: string; name: string; input: string; status: string; color: string; hideAt?: number; metricsExpireAt?: number; waitKey?: string }
/** Completed cards are hidden, while the canonical agent/result records stay intact. */
export function visibleSubagentCards<T extends { state?: string; isDone?: boolean }>(agents: readonly T[]): T[] {
    return agents.filter(agent => agent.state !== 'done' && agent.isDone !== true);
}
/** A read-only projection; no DOM-based identity or tool lifecycle decisions. */
export function subagentToolRows(agent: Record<string, unknown>, now = Date.now()): ToolDisplayRow[] | undefined {
    if (!Array.isArray(agent.tools)) return undefined;
    const rows: ToolDisplayRow[] = [], seen = new Set<string>();
    for (const item of agent.tools) {
        if (!item || typeof item !== 'object') continue;
        const raw = item as Record<string, unknown>;
        if (raw.sessionId !== (agent.agentSessionId || agent.sessionId) || typeof raw.assistantMessageId !== 'string' ||
            typeof raw.callId !== 'string' || !raw.callId || typeof raw.name !== 'string' || typeof raw.status !== 'string') continue;
        const key = JSON.stringify([raw.sessionId, raw.assistantMessageId, raw.callId]);
        if (seen.has(key) || !['pending', 'streaming', 'running', 'completed', 'error'].includes(raw.status)) continue;
        const settled = raw.status === 'completed' || raw.status === 'error';
        const hideAt = typeof raw.settledAt === 'number' && Number.isFinite(raw.settledAt) ? raw.settledAt + 2000 : 0;
        if (settled && hideAt <= now) continue;
        const waitingForProcess = raw.name === 'supervisor_process_wait' || raw.name === 'Running: supervisor_process_wait';
        const stale=typeof raw.progressObservedAt==='number'&&(now<raw.progressObservedAt||now-raw.progressObservedAt>5000);
        seen.add(key);
        rows.push({ key, name: raw.name, input: typeof raw.input === 'string' ? raw.input : '', ...(settled ? { hideAt } : {}),
            ...(waitingForProcess && raw.status === 'running' && agent.parentSessionId && raw.executionId && raw.assistantMessageId
                ? {waitKey: JSON.stringify([agent.parentSessionId, raw.sessionId, raw.executionId])} : {}),
            ...(waitingForProcess&&raw.status==='running'&&!stale&&typeof raw.progressObservedAt==='number'?{metricsExpireAt:raw.progressObservedAt+5000}:{}),
            status: raw.status === 'completed' ? 'Completed' : raw.status === 'error' ? 'Failed' : raw.status === 'running' ?
                (waitingForProcess ? (stale?'Observation unavailable':typeof raw.progressText === 'string' && raw.progressText.trim() ? raw.progressText.slice(0, 256) : 'Waiting for process metrics') : 'Running') : 'Preparing',
            color: raw.status === 'completed' ? 'var(--vscode-testing-iconPassed, #22c55e)' : raw.status === 'error' ?
                'var(--vscode-errorForeground, #f14c4c)' : 'var(--vscode-textLink-foreground, #3794ff)' });
    }
    return rows;
}

/** Expiry changes only the captured row; a newer sample or tool state invalidates it. */
export function expireSubagentMetrics(node:HTMLElement,at:number|undefined,name:string):void {
    const token=at===undefined?'':String(at);
    if(node.dataset.metricsExpiry===token)return;
    node.dataset.metricsExpiry=token;
    if(at!==undefined)setTimeout(()=>{
        if(node.isConnected&&node.dataset.metricsExpiry===token)node.textContent=`\u25b8 ${name} \u00b7 Observation unavailable`;
    },Math.max(0,at-Date.now()+1));
}

/** Presentation-only dwell: never delay canonical tool/child termination. */
export function scheduleSubagentToolHide(node: HTMLElement, hideAt: number): void {
    setTimeout(() => { if (node.isConnected) node.remove(); }, Math.max(0, hideAt - Date.now()));
}

/** Natural short previews, capped at five lines without asynchronous measurement. */
export function clampSubagentText(node: HTMLElement, expanded: boolean): void {
    const styles = { display: 'block', 'white-space': 'normal', 'line-height': '1.5',
        'max-height': expanded ? 'none' : '7.5em', height: 'auto',
        overflow: expanded ? 'visible' : 'hidden' };
    for (const [name, value] of Object.entries(styles)) node.style.setProperty(name, value, 'important');
}
