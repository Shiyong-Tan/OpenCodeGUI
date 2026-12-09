import * as vm from 'vm';
const { extractCurrentMainFunction } = require('../../scripts/chat-window-adaptive-range-harness');

test('a slow baseline cannot release sending before the pre-change snapshot exists', () => {
  let callback: () => void = () => undefined;
  const context = vm.createContext({ baselinePreparing: true, baselinePreparingTimer: null,
    BASELINE_PREPARING_MAX_MS: 45000, resetBaselinePreparingTimeout: jest.fn(),
    setTimeout: (fn: () => void) => { callback = fn; return 1; },
    setSystemNotice: jest.fn(), updateSendGate: jest.fn(), vscode: { postMessage: jest.fn() } });
  vm.runInContext(`${extractCurrentMainFunction('function armBaselinePreparingTimeout(')}
    armBaselinePreparingTimeout();`, context);
  callback();
  expect(context.baselinePreparing).toBe(true);
  expect(context.setSystemNotice).toHaveBeenCalledWith(expect.stringMatching(/initializ/i));
});
