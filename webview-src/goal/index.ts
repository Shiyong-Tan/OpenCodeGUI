import { mountGoal, type GoalUiHost } from './panel';
declare const vscode: { postMessage(value: unknown): void; getState(): Record<string, unknown> | undefined; setState(value: unknown): void };
// main.js publishes the composer bridge in its earlier DOMContentLoaded listener.
function mountWhenReady() {
    const host = (window as unknown as { __ocGoalHost?: GoalUiHost }).__ocGoalHost;
    if (host) mountGoal(document, host, value => vscode.postMessage(value),
        handler => window.addEventListener('message', event => handler(event.data)), {
            read: () => {
                const raw = vscode.getState()?.goalAnchors;
                if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
                return Object.fromEntries(Object.entries(raw).filter(([k, v]) => k.length < 512 && typeof v === 'string').slice(-256)) as Record<string, string>;
            },
            readViews: () => vscode.getState()?.goalViews,
            writeViews: views => vscode.setState({ ...vscode.getState(), goalViews: views }),
            readResumes: () => vscode.getState()?.goalResumes,
            writeResumes: links => vscode.setState({ ...vscode.getState(), goalResumes: links }),
            write: anchors => vscode.setState({ ...vscode.getState(), goalAnchors: Object.fromEntries(Object.entries(anchors).slice(-256)) }),
        });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountWhenReady, { once: true });
else mountWhenReady();
