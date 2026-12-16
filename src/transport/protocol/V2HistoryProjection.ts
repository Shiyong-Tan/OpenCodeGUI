import { stripReplyMetadata, publicProtocolValue } from '../../association/ReplyMetadata';
import { reviewTask } from '../../background/PromptWatchdog';
import type { BackendMessage, BackendRecord, BackendSession } from './BackendContract';
import { array, object, text } from './V2Codec';
import { completedFinalBoundary, independentReplyBeforeReport } from './NativeFrameBoundary';
import { nativeInputRoots } from './V2InputOwnership';
import type { MessageAssociations } from '../../association/NativeMessageAssociations';

/** Existing UI history DTO, not a V1 wire response. Native control records stay separate. */
export interface UiHistoryMessage { info: Record<string, unknown>; parts: Record<string, unknown>[] }
export interface UiHistoryProjection { messages: UiHistoryMessage[]; controls: readonly BackendMessage[] }
export function projectSession(session: BackendSession): Record<string, unknown> {
    return { ...session.native, id: session.id, parentID: session.parentId, title: session.title,
        directory: session.location.directory, path: { cwd: session.location.directory },
        modelID: objectOrEmpty(session.native.model).id, providerID: objectOrEmpty(session.native.model).providerID };
}
function objectOrEmpty(value: unknown): BackendRecord { return value === undefined ? {} : object(value); }

/** Project a complete ordered transcript. A proven frame boundary can precede session idle. */
export function projectHistory(sessionId: string, transcript: readonly BackendMessage[], active: boolean, associations?: MessageAssociations): UiHistoryProjection {
    const messages: UiHistoryMessage[] = [], controls: BackendMessage[] = [];
    const inputRoots = associations?.roots ?? nativeInputRoots(transcript);
    let parentId: string | undefined, lastAssistant: UiHistoryMessage | undefined, afterIdle = false;
    let lastFrame: BackendMessage | undefined;
    for (const [index, message] of transcript.entries()) {
        // A different prompt can take over without a session-wide idle event.
        // Missing report ancestry is safe only for a proven childless direct reply.
        if (lastAssistant && lastFrame && message.kind === 'synthetic' &&
            objectOrEmpty(message.native.metadata).source === 'subagent') {
            const next = inputRoots.get(message.id), owner = inputRoots.get(lastFrame.id);
            const completed = completedFinalBoundary(lastFrame);
            if (owner && completed !== undefined && (next ? owner !== next :
                independentReplyBeforeReport(sessionId, transcript, index, owner))) {
                lastAssistant.info.time = { created: lastFrame.createdAt, completed };
                lastAssistant.info.finish = 'stop';
            }
        }
        const raw = message.native;
        const review=message.kind==='user'?reviewTask(message.id,sessionId,raw.metadata):undefined;
        if(review){parentId=review.taskId;lastAssistant=undefined;afterIdle=false;controls.push(message);continue;}
        const goalSynthetic = message.kind === 'synthetic' && objectOrEmpty(raw.metadata).source === 'goal';
        if (message.kind === 'user' || goalSynthetic && (typeof raw.description === 'string' || afterIdle)) {
            parentId = message.id; lastAssistant = undefined; afterIdle = false;
            messages.push({ info: { id: message.id, sessionID: sessionId, role: 'user', time: { created: message.createdAt } },
                parts: [{ id: `${message.id}_text`, type: 'text', messageID: message.id, sessionID: sessionId, text: stripReplyMetadata(text(message.kind === 'synthetic' ? raw.description ?? 'Goal resumed' : raw.text)) },
                    ...(raw.files === undefined ? [] : array(raw.files).map(item => { const file = object(item); return {
                        ...file, url: file.uri, filename: file.name, type: 'file', messageID: message.id, sessionID: sessionId }; })) ] });
        } else if (message.kind === 'assistant') {
            lastFrame = message;
            const ref = objectOrEmpty(raw.model), content = array(publicProtocolValue(raw.content)).map(object);
            // Native text/reasoning ordinals are per kind, not content-array positions.
            // Replay must address the same part as its live delta/full-value boundary.
            const ordinals = new Map<unknown, number>();
            const parts = content.map(part => {
                const ordinal = ordinals.get(part.type) ?? 0;
                ordinals.set(part.type, ordinal + 1);
                return part.type === 'tool' ? {
                    id: `${message.id}_${part.id}`, sessionID: sessionId, messageID: message.id, type: 'tool',
                    callID: part.id, tool: part.name, state: projectToolState(part.state),
                } : { ...part, id: part.type === 'text' ? `${message.id}_${ordinal}` : `${message.id}_${part.type}_${ordinal}`,
                    sessionID: sessionId, messageID: message.id };
            });
            lastAssistant = { info: { id: message.id, sessionID: sessionId, role: 'assistant', parentID: inputRoots.get(message.id) || (associations ? undefined : parentId),
                ...(associations?.declared.has(message.id) ? { association: 'declared' } : associations?.unresolved.has(message.id) ? { association: 'unresolved' } : {}),
                agent: raw.agent, modelID: ref.id, providerID: ref.providerID, variant: ref.variant,
                time: { created: message.createdAt }, tokens: raw.tokens, cost: raw.cost,
                summary: { diffs: Array.isArray(objectOrEmpty(raw.snapshot).files) ?
                    (objectOrEmpty(raw.snapshot).files as unknown[]).map(file => ({ path: text(file) })) : [] } }, parts };
            messages.push(lastAssistant);
        } else {
            controls.push(message);
            if (message.kind === 'synthetic' && !goalSynthetic) { parentId = message.id; lastAssistant = undefined; }
            if (message.kind === 'idle') { afterIdle = true; lastFrame = undefined; }
            if (message.kind === 'idle' && lastAssistant) {
                // Active snapshot suppresses only the latest execution's old terminal boundary below.
                lastAssistant.info.time = { created: object(lastAssistant.info.time).created, completed: message.createdAt };
                lastAssistant.info.finish = message.outcome === 'succeeded' ? 'stop' : undefined;
                if (message.outcome !== 'succeeded') lastAssistant.info.error = {
                    name: message.outcome === 'interrupted' ? 'MessageAbortedError' : 'ExecutionError',
                    data: { message: message.outcome === 'interrupted' ? 'Execution interrupted' : 'Execution failed' },
                };
            }
        }
    }
    if (active && lastAssistant) {
        lastAssistant.info.time = { created: object(lastAssistant.info.time).created };
        delete lastAssistant.info.finish; delete lastAssistant.info.error;
    }
    return { messages, controls };
}
export function projectToolState(value: unknown): Record<string, unknown> {
    const state = object(value);
    const output = state.content === undefined ? undefined : array(state.content).map(object)
        .filter(item => item.type === 'text').map(item => text(item.text)).join('\n');
    return { ...state, status: state.status === 'streaming' ? 'pending' : state.status, ...(output === undefined ? {} : { output }) };
}
