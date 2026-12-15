import type { SupervisorView } from './protocol';

/** Ledger task phases are not native execution activity; the live service owns that check. */
export function supervisorSwitchBlocked(view: Pick<SupervisorView, 'tasks' | 'executions'>, native = false): boolean {
    return (!native && view.tasks.some(task => task.phase !== 'terminal')) || view.executions.some(execution => {
        if (execution.phase === 'stopped' || execution.phase === 'permission_denied') return false;
        // Failure before a process launch differs from an uncertain start/identity failure.
        return !(execution.phase === 'start_failed' && execution.cancelOutcomeUnknown === false && execution.rootPid === null);
    });
}
