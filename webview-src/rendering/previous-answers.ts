import type { FinalAnswer } from '../../src/background/FinalAnswers';

const expandedBySession = new WeakMap<object, Set<string>>();
let nextPanelId = 0;

/** Local fold state never writes history, turn state, or changelist anchors. */
export function appendPreviousAnswers(
    bubble: HTMLElement, owner: object, anchorId: string, answers: readonly FinalAnswer[],
    render: (container: HTMLElement, answer: FinalAnswer) => void,
): void {
    if (!answers.length) return;
    bubble.classList.add('has-previous-answers');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'previous-answers-toggle';
    const panel = document.createElement('div');
    panel.className = 'previous-answers';
    panel.id = `previous-answers-${++nextPanelId}`;
    toggle.setAttribute('aria-controls', panel.id);
    bubble.append(toggle, panel);
    let rendered = false;
    const update = () => {
        const expanded = expandedBySession.get(owner)?.has(anchorId) === true;
        toggle.textContent = `${expanded ? '\u25be' : '\u25b8'} see previous messages (${answers.length})`;
        toggle.setAttribute('aria-expanded', String(expanded));
        bubble.classList.toggle('previous-answers-open', expanded);
        panel.hidden = !expanded;
        if (expanded && !rendered) {
            rendered = true;
            answers.forEach((answer, index) => {
                const section = document.createElement('section');
                section.className = 'previous-answer';
                section.dataset.previousAnswerId = answer.messageId;
                const label = document.createElement('div');
                label.className = 'previous-answer-label';
                label.textContent = `Previous message ${index + 1}`;
                const body = document.createElement('div');
                body.className = 'message-content';
                section.append(label, body);
                panel.appendChild(section);
                render(body, answer);
            });
        }
    };
    toggle.addEventListener('click', () => {
        let keys = expandedBySession.get(owner);
        if (!keys) expandedBySession.set(owner, keys = new Set());
        if (keys.has(anchorId)) keys.delete(anchorId); else keys.add(anchorId);
        update();
    });
    update();
}
