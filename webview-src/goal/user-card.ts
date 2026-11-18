interface CardScope { sessionId: string; goalId: string; rootId: string; card: HTMLElement }
/** Prepare a detached presentation without moving nodes out of the accepted live tree. */
export class GoalUserCardProjection {
    private readonly handlers = new WeakMap<HTMLButtonElement, HTMLButtonElement['onclick']>();
    constructor(private readonly current: () => CardScope | undefined,
        private readonly canonical: (sessionId: string, id: string) => string) {}
    prepare(root: HTMLElement, sessionId: string): void {
        const scope = this.current();
        if (!scope || scope.sessionId !== sessionId) return;
        const bubble = root.matches('.message.user[data-message-id]') ? root : root.querySelector<HTMLElement>(':scope > .message.user[data-message-id]');
        if (!bubble || this.canonical(sessionId, bubble.dataset.messageId || '') !== scope.rootId) return;
        const content = bubble.querySelector<HTMLElement>('.message-content');
        if (!content || content.querySelector<HTMLElement>(':scope > .oc-goal[data-goal-card-goal]')?.dataset.goalCardGoal === scope.goalId) return;
        const { goalId, rootId } = scope;
        const clone = scope.card.cloneNode(true) as HTMLElement;
        const sources = scope.card.querySelectorAll<HTMLButtonElement>('button');
        clone.querySelectorAll<HTMLButtonElement>('button').forEach((button, index) => {
            const source = sources[index], handler = this.handlers.get(source) || source.onclick;
            this.handlers.set(button, handler);
            button.onclick = event => {
                const now = this.current();
                if (button.isConnected && now?.sessionId === sessionId && now.goalId === goalId && now.rootId === rootId)
                    handler?.call(button, event);
            };
        });
        content.insertBefore(clone, content.firstChild);
    }
}
