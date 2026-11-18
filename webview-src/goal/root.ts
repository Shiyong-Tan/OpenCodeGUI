import { goalRootMessage, goalRootPosition, parseGoalRoot } from '../../src/goal/GoalRootProtocol';
import { preserveGoalRoots } from '../../src/goal/GoalRootSnapshot';
import type { GoalReplyHost } from './reply';
export interface GoalRootHost extends GoalReplyHost {
    setRootHydrator?(preserve: (payload: Record<string, unknown>) => Record<string, unknown>): () => void;
    writeGoalRoot?(sessionId: string, message: ReturnType<typeof goalRootMessage>, afterId?: string): boolean;
}
/** Keep verified visible roots when a late hydration payload predates their recovery. */
export function preserveVisibleGoalRoots(host: GoalRootHost, payload: Record<string, unknown>): Record<string, unknown> {
    const sessionId=host.sessionId();
    if(payload.sessionId!==sessionId)return payload;
    const result=preserveGoalRoots({sessionId,sessionData:{messages:host.messages().filter(m=>!host.hidden?.(sessionId,m.id))}},{sessionId,sessionData:payload}) as {sessionData:Record<string,unknown>};
    return result.sessionData;
}
/** Restore only the current native Goal root at a proven visible gap, never a hidden/backing record. */
export function receiveGoalRoot(host: GoalRootHost, value: unknown, goalId: string): {id:string;restored:boolean} | undefined {
    const sessionId=host.sessionId(),root=parseGoalRoot(value,sessionId,goalId),canonical=(id: string)=>host.canonicalId?.(sessionId,id)||id;
    if(host.hidden?.(sessionId,root.id))return;
    const messages=host.messages(),existing=messages.find(m=>canonical(m.id)===root.id);
    if(existing)return existing.role==='user'?{id:root.id,restored:false}:undefined;
    if(host.hasMessage?.(sessionId,root.id)||!host.writeGoalRoot)return;
    const timeline=messages.map(m=>canonical(m.id)),position=goalRootPosition(timeline,root);
    if(position===undefined)return;
    const after=messages[position]?.id;
    if(!host.writeGoalRoot(sessionId,goalRootMessage(root),after))return;
    return {id:root.id,restored:true};
}
