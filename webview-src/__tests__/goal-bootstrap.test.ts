import type { GoalUiHost } from '../goal/panel';

const globals = globalThis as unknown as Record<string, unknown>;
const saved = new Map(['window', 'document', 'vscode'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
afterEach(() => {
    for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globals[key];
    }
    jest.resetModules(); jest.dontMock('../goal/panel');
});
function bootstrap(readyState: string, beforeReady = false, readyOnEvent = true) {
    const host: GoalUiHost = { sessionId: () => 'ses_A', busy: () => false, messages: () => [], start: () => false };
    const windowStub: { __ocGoalHost?: GoalUiHost; addEventListener: jest.Mock } = { addEventListener: jest.fn() };
    if (beforeReady) windowStub.__ocGoalHost = host;
    const listeners: Array<{ run: () => void; once?: boolean }> = [];
    const documentStub = { readyState, addEventListener: jest.fn((_name: string, run: () => void, options?: { once?: boolean }) => listeners.push({ run, once: options?.once })) };
    // This is main.js's registration order: the bridge is assigned only when DOM is ready.
    if (readyOnEvent) listeners.push({ run: () => { windowStub.__ocGoalHost = host; }, once: true });
    for (const [key, value] of Object.entries({ window: windowStub, document: documentStub, vscode: { postMessage: jest.fn(), getState: () => undefined, setState: jest.fn() } })) {
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    const mount = jest.fn(); jest.doMock('../goal/panel', () => ({ mountGoal: mount }));
    jest.isolateModules(() => require('../goal/index'));
    const ready = () => {
        for (const listener of [...listeners]) { listener.run(); if (listener.once) listeners.splice(listeners.indexOf(listener), 1); }
    };
    return { host, mount, ready, documentStub };
}
test('parser-time Goal entry waits for main composer bridge, then mounts exactly once', () => {
    const f = bootstrap('loading');
    expect(f.mount).not.toHaveBeenCalled();
    expect(f.documentStub.addEventListener).toHaveBeenCalledWith('DOMContentLoaded', expect.any(Function), { once: true });
    f.ready(); expect(f.mount).toHaveBeenCalledTimes(1); expect(f.mount.mock.calls[0][1]).toBe(f.host);
    f.ready(); expect(f.mount).toHaveBeenCalledTimes(1);
});
test.each(['interactive', 'complete'])('late %s script mounts an existing composer bridge immediately', state => {
    const f = bootstrap(state, true);
    expect(f.mount).toHaveBeenCalledTimes(1); expect(f.documentStub.addEventListener).not.toHaveBeenCalled();
});
test('missing main bridge never invents an alternate composer or sends Goal commands', () => {
    const f = bootstrap('loading', false, false); f.ready(); expect(f.mount).not.toHaveBeenCalled();
});
