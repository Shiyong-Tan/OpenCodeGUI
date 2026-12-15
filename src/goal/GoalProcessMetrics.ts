import type { GoalRuntime } from './GoalProtocol';
import type { SupervisorView } from '../supervisor/protocol';
import { processWaitMetrics } from '../supervisor/ProcessMetrics';
import { subagentProcessProgress } from '../events/SubagentTools';

/** Goal cards use the same exact-call telemetry projection as foreground cards. */
export function goalProcessMetrics(runtime: GoalRuntime, parent: string, view?: SupervisorView, now = Date.now()): GoalRuntime {
    return { ...runtime, children: runtime.children.map(child => ({ ...child, tools: child.tools.map(tool => {
        if (tool.name !== 'supervisor_process_wait' || tool.status !== 'running' || !tool.executionId ||
            tool.sessionId !== child.sessionId || !tool.assistantMessageId || !tool.callId) return tool;
        const at = view ? Date.parse(view.observedAt) : NaN;
        const text = view && at <= now ? processWaitMetrics(view, parent, child.sessionId, tool.executionId, now - at) : undefined;
        const age = view?.executions.find(e => e.executionId === tool.executionId && e.childSessionId === child.sessionId)?.lastObservationAgeMs;
        const sample = text && typeof age === 'number' ? { text, observedAt: at - age } : undefined;
        const projected = subagentProcessProgress({ ...tool, input: tool.input || '', sessionId: child.sessionId,
            assistantMessageId: tool.assistantMessageId, callId: tool.callId, status: 'running' }, sample, now);
        return { ...tool, progressText: projected.progressText, progressObservedAt: projected.progressObservedAt };
    }) })) };
}
