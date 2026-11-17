import { observeGoalClock, goalElapsed } from '../goal/clock';
const goal = (status: 'active' | 'paused' | 'complete', updatedAt: number) => ({ id: 'goal_A', objective: 'Work', status, updatedAt, rounds: 1, maxRounds: 50 });
test('Goal clock includes background waiting, excludes pauses and never resets on Continue or per-round finals', () => {
    let clock = observeGoalClock(undefined, goal('active', 1000), 1000, 1000);
    expect(goalElapsed(clock, 6000)).toBe(5000); // main reply can already be final
    clock = observeGoalClock(clock, goal('paused', 6000), 6500, undefined, { pause: 6000 });
    expect(goalElapsed(clock, 16000)).toBe(5000);
    clock = observeGoalClock(clock, goal('active', 16000), 17000, undefined, { resume: 16000 });
    expect(goalElapsed(clock, 20000)).toBe(9000);
    clock = observeGoalClock(clock, goal('complete', 22000), 23000);
    expect(goalElapsed(clock, 90000)).toBe(11000);
    expect(goalElapsed(JSON.parse(JSON.stringify(clock)), 120000)).toBe(11000);
});
test('repeated observations and stale revisions cannot double-count pause time or move a completed clock', () => {
    let clock = observeGoalClock(undefined, goal('active', 1000), 1000, 1000);
    clock = observeGoalClock(clock, goal('paused', 2000), 2000);
    clock = observeGoalClock(clock, goal('paused', 2000), 5000);
    clock = observeGoalClock(clock, goal('active', 6000), 6000);
    expect(clock.pausedMs).toBe(4000);
    clock = observeGoalClock(clock, goal('paused', 2000), 7000);
    expect(clock.phase).toBe('active');
    clock = observeGoalClock(clock, goal('complete', 8000), 8000);
    expect(observeGoalClock(clock, goal('complete', 9000), 9000).completedAt).toBe(8000);
});
test('old Goals without a recorded start do not invent elapsed time from the newest reply', () => {
    const clock = observeGoalClock(undefined, goal('active', 5000), 6000);
    expect(goalElapsed(clock, 9000)).toBeUndefined();
});
