import type { SessionMessage } from '../changes/ChangeListInjection';
import { goalRootMessage, goalRootPosition, parseGoalRoot, type GoalRootRecovery } from './GoalRootProtocol';
import { retainGoalHistory } from './GoalHistoryProtocol';
interface Snapshot { sessionId?: string; sessionData?: { messages?: SessionMessage[]; meta?: Record<string,unknown>; segments?: unknown[] } }
export function restoreGoalRoot(snapshot: unknown, root: GoalRootRecovery): unknown {
    const doc=snapshot as Snapshot|null,data=doc?.sessionData;
    if(doc?.sessionId!==root.sessionId || !Array.isArray(data?.messages) || data.messages.some(m=>m.id===root.id) ||
        JSON.stringify(data.segments||[]).includes(JSON.stringify(root.id))) return snapshot;
    const backing=data.meta?.segmentBackingMessageIds;
    if(Array.isArray(backing)&&backing.includes(root.id))return snapshot;
    const timeline=Array.isArray(data.meta?.timelineMessageIds)?data.meta.timelineMessageIds as string[]:data.messages.map(m=>m.id!).filter(Boolean);
    const position=goalRootPosition(timeline,root);if(position===undefined)return snapshot;
    const next=[...timeline];next.splice(position,0,root.id);
    const after=timeline[position],messageIndex=after?data.messages.findIndex(m=>m.id===after):data.messages.length;
    if(messageIndex<0)return snapshot;
    const messages=[...data.messages];messages.splice(messageIndex,0,goalRootMessage(root));
    return retainGoalHistory({...doc,sessionData:{...data,messages,meta:{...data.meta,timelineMessageIds:next}}},root.sessionId,
        [{sessionId:root.sessionId,goalId:root.goalId,id:root.id,kind:'root'}]);
}
export function preserveGoalRoots(previous: unknown,next: unknown): unknown {
    const doc=previous as Snapshot|null;let result=next;
    for(const message of doc?.sessionData?.messages||[]) {
        const proof=message.meta?.goalRootRecovery as GoalRootRecovery|undefined;
        if(!proof||message.role!=='user'||!doc?.sessionId)continue;
        try {result=restoreGoalRoot(result,parseGoalRoot({...proof,text:message.text},doc.sessionId,proof.goalId));}catch{/* Unproven metadata cannot repair a gap. */}
    }
    return result;
}
