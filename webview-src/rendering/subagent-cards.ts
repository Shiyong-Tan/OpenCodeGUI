import { renderSubagentTools } from './subagent-tool-renderer';
import { clampSubagentText, subagentToolRows, visibleSubagentCards } from './subagent-tools';
import type { MessageRendererHost } from './message-renderer';
export type SubagentCardHost = Pick<MessageRendererHost, 'activeSessionId' | 'cleanSubagentTitle' | 'pickMode' | 'formatSubagentModel' | 'renderMarkdownInto' | 'subagentTextExpandedByKey'>;
export interface SubagentCardMessage {
    id?: string; messageId?: string; sessionId?: string;
    meta?: { isThinking?: boolean; subagents?: Array<{ state?: string; isDone?: boolean; [key: string]: unknown }> };
}
/** Shared presentation only; callers supply live child facts without changing parent finality. */
export function renderSubagentCards(host: SubagentCardHost, message: SubagentCardMessage): HTMLElement | null {
        const subagents = visibleSubagentCards(message.meta?.subagents || []);
        if (subagents.length > 0 && message.meta?.isThinking) {
             const inlineContainer = document.createElement('div');
             inlineContainer.className = 'subagent-inline';
             const messageIsThinking = Boolean(message.meta?.isThinking);

            function addSubagentTextToggle(textRow: any, options: any = {}) {
                const previewText = typeof options.previewText === 'string' ? options.previewText : '';
                const fullText = typeof options.fullText === 'string' ? options.fullText : previewText;
                const expandedKey = typeof options.expandedKey === 'string' ? options.expandedKey : '';
                const canExpandToFullText = fullText && fullText !== previewText;
                const hasToggleText = Boolean(previewText || fullText);
                let expanded = expandedKey ? host.subagentTextExpandedByKey.get(expandedKey) === true : false;

                const renderCurrentText = () => {
                    host.renderMarkdownInto(textRow, expanded && canExpandToFullText ? fullText : previewText);
                };

                const setTextRowClamp = () => {
                    clampSubagentText(textRow, expanded);
                };
                renderCurrentText();
                setTextRowClamp();

                const toggleButton = document.createElement('button');
                toggleButton.type = 'button';
                toggleButton.className = 'subagent-inline-text-toggle';
                toggleButton.textContent = expanded ? 'Show less' : 'Show more';
                toggleButton.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                toggleButton.style.display = hasToggleText ? 'block' : 'none';

                const updateExpandedState = () => {
                    renderCurrentText();
                    setTextRowClamp();
                    toggleButton.textContent = expanded ? 'Show less' : 'Show more';
                    toggleButton.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                };

                toggleButton.addEventListener('click', () => {
                    expanded = !expanded;
                    if (expandedKey) {
                        host.subagentTextExpandedByKey.set(expandedKey, expanded);
                    }
                    updateExpandedState();
                });


                return toggleButton;
            }

             subagents.forEach((agent: any, index: number) => {
                 const entry = document.createElement('div');
                 entry.className = 'subagent-inline-entry';
                 entry.dataset.subagentSessionId = agent.agentSessionId || agent.sessionId || '';

                 // 1) Subagent N: [title],
                 const header = document.createElement('div');
                 header.className = 'subagent-inline-header';
                 const rawTitleText = (typeof agent.title === 'string' && agent.title.trim()) ? agent.title.trim() : '';
                 const titleText = host.cleanSubagentTitle(rawTitleText);
                 const headerIcon = document.createElement('span');
                 headerIcon.className = 'subagent-inline-icon';
                 const stateForIcon = typeof agent.state === 'string' ? agent.state : (agent.isDone === true ? 'done' : 'running');
                 const doneForIcon = stateForIcon === 'done';
                 headerIcon.textContent = doneForIcon ? '\u25CF' : '\u25CB';
                 headerIcon.style.color = doneForIcon ? '#22c55e' : '#f59e0b';
                 header.appendChild(headerIcon);
                 header.appendChild(document.createTextNode(`Subagent ${index + 1}: ${titleText}`));
                 entry.appendChild(header);

                 // 2) indented [description], [model]
                 const mode = host.pickMode(agent);
                 const model = host.formatSubagentModel(agent);
                 if (mode || model) {
                     const metaRow = document.createElement('div');
                     metaRow.className = 'subagent-inline-meta';
                     metaRow.textContent = mode && model ? `${mode}, ${model}` : (mode || model);
                     entry.appendChild(metaRow);
                 }

                const latestText = typeof agent.latestText === 'string' ? agent.latestText.trim() : '';
                const latestFullText = typeof agent.latestFullText === 'string' ? agent.latestFullText.trim() : latestText;
                const latestTool = typeof agent.latestTool === 'string' ? agent.latestTool.trim() : '';
                const latestToolInput = typeof agent.latestToolInput === 'string' ? agent.latestToolInput.trim() : '';
                const toolRows = subagentToolRows(agent);
                const state = typeof agent.state === 'string' ? agent.state : (agent.isDone === true ? 'done' : 'running');
                const isTerminal = state === 'done' || state === 'failed' || state === 'cancelled';
                const isDone = isTerminal || (!messageIsThinking && !latestText && !latestTool && !toolRows?.length);

                if (isDone) {
                    const doneRow = document.createElement('div');
                    doneRow.className = 'subagent-inline-done';
                    doneRow.textContent = state === 'failed' ? 'Task failed.' : state === 'cancelled' ? 'Task cancelled.' : 'Task done.';
                    entry.appendChild(doneRow);
                    inlineContainer.appendChild(entry);
                    return;
                }

                // 3) indented latest text (streaming only)
                  if (state === 'finalizing' && !latestText) {
                    const textRow = document.createElement('div');
                    textRow.className = 'subagent-inline-text';
                    textRow.textContent = 'Finalizing...';
                    entry.appendChild(textRow);
                } else if (latestText) {
                    const textRow = document.createElement('div');
                    textRow.className = 'subagent-inline-text';
                    const dedupeSubagentText = (value: any) => {
                        let textToRender = typeof value === 'string' ? value : '';
                        if (rawTitleText && textToRender.startsWith(rawTitleText)) {
                            textToRender = textToRender.slice(rawTitleText.length).trim();
                        } else if (titleText && textToRender.startsWith(titleText)) {
                            textToRender = textToRender.slice(titleText.length).trim();
                        }
                        return textToRender;
                    };
                    const previewTextToRender = dedupeSubagentText(latestText);
                    const fullTextToRender = dedupeSubagentText(latestFullText || latestText);
                    const subagentIdentity = agent.agentSessionId || agent.sessionId || agent.taskId || '';
                    const parentIdentity = agent.parentSessionId || message.sessionId || host.activeSessionId || '';
                    const messageIdentity = message.id || message.messageId || '';
                    const expandedKey = subagentIdentity
                        ? `${parentIdentity}:${messageIdentity}:${subagentIdentity}`
                        : '';
                    entry.appendChild(textRow);
                    entry.appendChild(addSubagentTextToggle(textRow, {
                        previewText: previewTextToRender,
                        fullText: fullTextToRender,
                        expandedKey
                    }));
                }

                 // 4) indented latest tool (streaming only)
                 if (toolRows !== undefined) {
                     renderSubagentTools(entry, toolRows, document);
                 } else if (latestTool) {
                     const toolRow = document.createElement('div');
                     toolRow.className = 'subagent-inline-tool';
                     toolRow.textContent = `\u25B8 ${latestTool}`;
                     entry.appendChild(toolRow);
                 }

                 if (toolRows === undefined && latestToolInput) {
                     const inputRow = document.createElement('div');
                     inputRow.className = 'subagent-inline-input';
                     inputRow.textContent = latestToolInput;
                     entry.appendChild(inputRow);
                 }
                 inlineContainer.appendChild(entry);
             });
             return inlineContainer;
        }

    return null;
}
