import { GoalProgress } from './progress';
interface AssistantScope { sessionId: string; goalId: string; messageId: string; activity: boolean }
/** Detached candidates own their presentation; preparation never moves the accepted live tree. */
export class GoalAssistantCardProjection {
    private readonly prepared = new WeakMap<HTMLElement, { goalId: string; live: GoalProgress }>();
    constructor(private readonly current: () => AssistantScope | undefined,
        private readonly canonical: (sessionId: string, id: string) => string,
        private readonly create: () => GoalProgress) {}
    prepare(root: HTMLElement, sessionId: string): void {
        const scope = this.current();
        if (!scope || scope.sessionId !== sessionId) return;
        const bubble = root.matches('.message.bot[data-message-id]') ? root : root.querySelector<HTMLElement>(':scope > .message.bot[data-message-id]');
        if (!bubble || this.canonical(sessionId, bubble.dataset.messageId || '') !== scope.messageId || this.adopt(bubble, scope.goalId)) return;
        const target = bubble.querySelector<HTMLElement>('.message-content');
        if (!target) return;
        const live = this.create();
        bubble.insertBefore(live.badge, bubble.firstChild);
        if (scope.activity) target.appendChild(live.element);
        this.prepared.set(bubble, { goalId: scope.goalId, live });
    }
    adopt(bubble: HTMLElement, goalId: string): GoalProgress | undefined {
        const value = this.prepared.get(bubble);
        return value?.goalId === goalId ? value.live : undefined;
    }
}
