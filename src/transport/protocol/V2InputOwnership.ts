import { continuesToolFrame } from './NativeFrameBoundary';
import type { BackendMessage } from './BackendContract';
import { backgroundChild, completedLegacyChild, retainsBackgroundInvocation } from '../../background/BackgroundInvocation';
import { reviewTask } from '../../background/PromptWatchdog';

/** Read-only ancestry proof. A notification is owned only through a confirmed dispatch. */
export function nativeInputRoots(records: readonly BackendMessage[]): ReadonlyMap<string, string> {
    const roots = new Map<string, string>();
    const children = new Map<string, { root?: string; pending: boolean }>();
    let owner: string | undefined;
    let afterIdle = false;
    let previousAssistant: BackendMessage | undefined;
    for (const record of records) {
        if (record.kind === 'idle') { afterIdle = true; previousAssistant=undefined; }
        if (record.kind === 'user') { const review=reviewTask(record.id,record.sessionId,record.native.metadata);owner=review&&roots.get(review.taskId)===review.taskId?review.taskId:record.id;roots.set(record.id, owner); afterIdle = false; previousAssistant=undefined; }
        else if (record.kind === 'synthetic') {
            const meta = record.native.metadata as Record<string, unknown> | undefined;
            if (meta?.source === 'subagent') {
                const child = typeof meta.childID === 'string' ? children.get(meta.childID) : undefined;
                const retainFrame=!!owner&&continuesToolFrame(previousAssistant);
                if(child?.root)roots.set(record.id,child.root);
                if(!retainFrame){owner=child?.root;previousAssistant=undefined;}
                if (child?.root && ['completed', 'failed', 'cancelled', 'succeeded', 'interrupted'].includes(String(meta?.state))) child.pending = false;
            } else if (meta?.source === 'goal') {
                if (typeof record.native.description === 'string' || afterIdle) { owner = record.id; afterIdle = false; previousAssistant=undefined; }
            } else {owner = undefined;previousAssistant=undefined;}
            if (owner && meta?.source !== 'subagent') roots.set(record.id, owner);
        } else if (record.kind === 'assistant') {
            previousAssistant=record;
            if (owner) roots.set(record.id, owner);
            for (const tool of record.tools) {
                const completed = completedLegacyChild(tool);
                const child = backgroundChild(tool) || completed;
                if (!child) continue;
                const previous = children.get(child);
                if(retainsBackgroundInvocation(tool,previous?{rootId:previous.root,pending:previous.pending}:undefined,child))continue;
                const root = previous?.pending && previous.root !== owner ? undefined : owner;
                children.set(child, { root, pending: !completed || !root });
            }
        }
    }
    return roots;
}
