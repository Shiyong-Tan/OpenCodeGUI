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
