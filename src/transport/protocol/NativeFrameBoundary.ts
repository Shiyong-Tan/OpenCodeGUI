import { replyTaskId, taskFromInput } from '../../association/ReplyMetadata';
import type { BackendMessage } from './BackendContract';
import { finalAnswer } from '../../background/FinalAnswers';

/** A tool-calls step leaves the native frame open; it does not prove prompt ownership across delivered inputs. */
export function continuesToolFrame(record: BackendMessage | undefined): boolean {
    const completed=(record?.native.time as {completed?:unknown} | undefined)?.completed;
    return record?.kind==='assistant' && record.native.finish==='tool-calls' &&
        typeof completed==='number' && Number.isFinite(completed) && completed>=record.createdAt;
}
/** A later input is an execution boundary even when native admission omits idle. */
export function completedFinalBoundary(record: BackendMessage | undefined): number | undefined {
    if(!record || record.native.finish!=='stop' || record.tools.length || !finalAnswer(record))return;
    return (record.native.time as {completed:number}).completed;
}

/** Prove only the preceding direct reply. Never assign the orphan report to a task. */
export function independentReplyBeforeReport(session: string, records: readonly BackendMessage[], index: number, owner: string): boolean {
    const report = records[index], answer = records[index - 1];
    const meta = report.native.metadata as Record<string, unknown> | undefined;
    if (report.sessionId !== session || report.kind !== 'synthetic' || meta?.source !== 'subagent' ||
        typeof meta.childID !== 'string' || !meta.childID ||
        !['completed', 'failed', 'cancelled', 'succeeded', 'interrupted'].includes(String(meta.state)) ||
        completedFinalBoundary(answer) === undefined || answer.sessionId !== session) return false;

    const marker = (record: BackendMessage) => replyTaskId(Array.isArray(record.native.content)
        ? record.native.content.filter(p => p?.type === 'text').map(p => p.text).join('\n\n') : '');
    if (marker(answer) !== owner) return false;
    // Require an uninterrupted frame back to its original input. An Append or
    // resumed task can have children outside the visible history window.
    for (let i = index - 2; i >= 0; i--) {
        const step = records[i];
        if (step.sessionId !== session) return false;
        if (step.kind === 'user') {
            const task = taskFromInput(typeof step.native.text === 'string' ? step.native.text : '', step.native.metadata);
            return step.id === owner && task?.sessionId === session && task.taskId === owner;
        }
        if (!continuesToolFrame(step) || step.tools.some(tool => tool.name === 'subagent' ||
            tool.name === 'supervisor_dispatch' || tool.status === 'running' || tool.status === 'streaming')) return false;
        const declared = marker(step);
        if (declared && declared !== owner) return false;
    }
    return false;
}
