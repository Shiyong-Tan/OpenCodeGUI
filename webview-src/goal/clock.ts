import type { GoalState } from '../../src/goal/GoalProtocol';
/** Presentation accounting only. Native Goal state remains the execution authority. */
export interface GoalClock {
    startedAt?: number; pausedMs: number; pausedAt?: number; completedAt?: number;
    phase: GoalState['status']; revision: number;
}
export function observeGoalClock(previous: GoalClock | undefined, goal: GoalState, now: number,
    start?: number, requested?: { pause?: number; resume?: number }): GoalClock {
    if (previous && goal.updatedAt < previous.revision) return previous;
    const next: GoalClock = previous ? { ...previous } : { startedAt: start, pausedMs: 0, phase: goal.status, revision: goal.updatedAt };
    if (next.completedAt !== undefined) return next;
    const stamp = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= now &&
        (next.startedAt === undefined || value >= next.startedAt) ? value : now;
    const confirmed = (value: number | undefined) => value !== undefined && value <= goal.updatedAt ? value : goal.updatedAt;
    if (goal.status === 'paused' && next.pausedAt === undefined) next.pausedAt = stamp(confirmed(requested?.pause));
    if (goal.status !== 'paused' && next.pausedAt !== undefined) {
        const endPause = stamp(confirmed(requested?.resume));
        next.pausedMs += Math.max(0, endPause - next.pausedAt); delete next.pausedAt;
    }
    if (goal.status === 'complete') next.completedAt = stamp(goal.updatedAt);
    next.phase = goal.status; next.revision = goal.updatedAt;
    return next;
}
export function goalElapsed(clock: GoalClock | undefined, now: number): number | undefined {
    if (clock?.startedAt === undefined) return;
    const end = clock.completedAt ?? now;
    return Math.max(0, end - clock.startedAt - clock.pausedMs - (clock.pausedAt === undefined ? 0 : Math.max(0, end - clock.pausedAt)));
}
