import type { BackendMessage } from './BackendContract';
import { projectHistory } from './V2HistoryProjection';
import { backgroundPrefixProven } from '../../background/BackgroundInvocation';
import { nativeInputRoots } from './V2InputOwnership';
import { completedFinalBoundary, independentReplyBeforeReport } from './NativeFrameBoundary';

export interface ExecutionWindow { rootId: string; assistantId?: string }
/** A task-local suffix still needs real input ancestry, including reused-child evidence. */
export function executionWindowProven(session: string, records: readonly BackendMessage[], scope: ExecutionWindow): boolean {
    const start = records.findIndex(record => record.id === scope.rootId && (record.kind === 'user' ||
        record.kind === 'synthetic' && (record.native.metadata as Record<string, unknown> | undefined)?.source === 'goal'));
    if (start < 0 || scope.assistantId && !records.some(record => record.id === scope.assistantId && record.kind === 'assistant')) return false;
    if (!backgroundPrefixProven(records, start)) return false;
    // A report can arrive immediately after a final without an idle event.
    // Require dispatch ancestry unless the requested reply is independently sealed.
    const roots = nativeInputRoots(records);
    for (let i = start + 1; i < records.length; i++) {
        const item = records[i];
        if (item.kind === 'synthetic' && (item.native.metadata as {source?:string} | undefined)?.source === 'subagent'
            && !roots.has(item.id) && completedFinalBoundary(records[i-1]) !== undefined
            && !independentReplyBeforeReport(session, records, i, scope.rootId)) return false;
    }
    const projected = projectHistory(session, records, false).messages;
    const inputs = new Set(projected.filter(item => item.info.role === 'user').map(item => item.info.id));
    const suffix = new Set(records.slice(start).map(record => record.id));
    return projected.filter(item => item.info.role === 'assistant' && suffix.has(String(item.info.id)))
        .every(item => inputs.has(item.info.parentID));
}
