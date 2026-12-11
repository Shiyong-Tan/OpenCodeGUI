import type { FinalAnswer } from './FinalAnswers';
import { parseGoalRuntime } from '../goal/GoalProtocol';
import type { GoalActivity } from '../goal/GoalProtocol';
export interface BackgroundScope { sessionId: string; rootId: string; anchorId: string; waitingReplyId?: string }
export interface BackgroundReport {messageId:string;sessionId:string;title:string;text:string;outcome:string}
export interface BackgroundRound extends BackgroundScope {
    completionNotice?: 'missing_summary';
    reports?: BackgroundReport[];
    ownershipRevision?: 2;
    observedAt: number; version: string; phase: 'working' | 'summarizing' | 'complete' | 'failed';
    replyId: string; parentId: string; text: string; createdAt: number; completedAt?: number; replySealed?: boolean;
    finalAnswers?: FinalAnswer[];
    replyPhase?: 'commentary' | 'final_answer';
    orderedIds: string[]; childIds: string[]; children: GoalActivity[];
}
const nativeId = (v: unknown, prefix: string) => typeof v === 'string' && new RegExp('^'+prefix+'[\\w-]{1,252}$').test(v);
export function parseBackgroundScope(value: unknown): BackgroundScope {
    const s=value as BackgroundScope;
    if(!s||s.waitingReplyId!==undefined&&!nativeId(s.waitingReplyId,'msg_')||!nativeId(s.sessionId,'ses_')||!nativeId(s.rootId,'msg_')||!nativeId(s.anchorId,'msg_'))throw Error('Invalid background scope');
    return {sessionId:s.sessionId,rootId:s.rootId,anchorId:s.anchorId,...(s.waitingReplyId?{waitingReplyId:s.waitingReplyId}:{})};
}
export function parseBackgroundRound(value: unknown): BackgroundRound {
    const r=value as BackgroundRound;parseBackgroundScope(r);
    if(r.replySealed!==undefined&&typeof r.replySealed!=='boolean'||!nativeId(r.parentId,'msg_')||!nativeId(r.replyId,'msg_')||!['working','summarizing','complete','failed'].includes(r.phase)||typeof r.text!=='string'||
        ![r.observedAt,r.createdAt].every(n=>Number.isFinite(n)&&n>0)||!Array.isArray(r.orderedIds)||r.orderedIds.length>4096||
        !r.orderedIds.every(id=>nativeId(id,'msg_'))||new Set(r.orderedIds).size!==r.orderedIds.length||
        ![r.rootId,r.anchorId,r.replyId].every(id=>r.orderedIds.includes(id))||!Array.isArray(r.childIds)||r.childIds.length>128||
        !r.childIds.every(id=>nativeId(id,'ses_'))||!Array.isArray(r.children)||r.children.length>128||
        r.children.some(c=>!r.childIds.includes(c.sessionId))||typeof r.version!=='string'||!/^[a-f0-9]{64}$/.test(r.version)||
        r.completedAt!==undefined&&(!Number.isFinite(r.completedAt)||r.completedAt<=0)||
        ['complete','failed'].includes(r.phase)&&r.completedAt===undefined)throw Error('Invalid background round');
    if(r.ownershipRevision!==undefined&&r.ownershipRevision!==2)throw Error('Invalid ownership revision');
    if(r.completionNotice!==undefined&&(r.completionNotice!=='missing_summary'||r.phase!=='complete'||r.children.length))throw Error('Invalid background completion notice');
    if(r.reports!==undefined&&(!Array.isArray(r.reports)||r.reports.length>128||r.reports.some(p=>!p||!nativeId(p.messageId,'msg_')||!r.orderedIds.includes(p.messageId)||!r.childIds.includes(p.sessionId)||typeof p.title!=='string'||typeof p.text!=='string'||!['completed','failed','cancelled','succeeded','interrupted'].includes(p.outcome))))throw Error('Invalid background report');
    if(r.replyPhase!==undefined&&!['commentary','final_answer'].includes(r.replyPhase))throw Error('Invalid reply phase');
    if(r.finalAnswers!==undefined){
        if(!Array.isArray(r.finalAnswers)||r.finalAnswers.length>4096)throw Error('Invalid final answers');
        let position=r.orderedIds.indexOf(r.rootId);
        for(const answer of r.finalAnswers){
            const next=answer&&r.orderedIds.indexOf(answer.messageId);
            if(!answer||!nativeId(answer.messageId,'msg_')||typeof answer.text!=='string'||!answer.text.trim()||next<=position||next>r.orderedIds.indexOf(r.replyId))throw Error('Invalid final answer ownership/order');
            position=next;
        }
    }
    parseGoalRuntime({goalId:r.anchorId,observedAt:r.observedAt,available:true,parentRunning:false,children:r.children},r.anchorId,r.sessionId);
    if(r.orderedIds.indexOf(r.rootId)>=r.orderedIds.indexOf(r.anchorId)||r.orderedIds.indexOf(r.anchorId)>r.orderedIds.indexOf(r.replyId))throw Error('Invalid background reply order');
    return r;
}
export const backgroundKey = (scope: BackgroundScope) => scope.sessionId+':'+scope.anchorId;

export const sameBackgroundScope = (a:BackgroundScope,b:BackgroundScope) =>
 a.sessionId===b.sessionId&&a.rootId===b.rootId&&a.anchorId===b.anchorId;
/** An explicit user parent cannot be borrowed; synthetic parents still need reader proof. */
export function backgroundAnchorOwned(messages:readonly {id?:string;role?:string;meta?:Record<string,unknown>}[],scope:BackgroundScope):boolean {
 const anchor=messages.find(m=>m.id===scope.anchorId);
 const parent=anchor?.meta?.parentID||anchor?.meta?.parentId||anchor?.meta?.parentClientMessageId;
 return !messages.some(m=>m.id===parent&&m.role==='user'&&m.id!==scope.rootId);
}

/** Corrected native ownership may repair an old projection; stale readers cannot undo it. */
export function supersedesBackgroundRound(previous:BackgroundRound|undefined,next:BackgroundRound):boolean{
 if(!previous)return true;
 if(!sameBackgroundScope(previous,next))return false;
 if((previous.ownershipRevision||0)!==(next.ownershipRevision||0))return (next.ownershipRevision||0)>(previous.ownershipRevision||0);
 const oldPosition=next.orderedIds.indexOf(previous.replyId),newPosition=next.orderedIds.indexOf(next.replyId);
 return oldPosition>=0&&newPosition>=oldPosition&&previous.observedAt<=next.observedAt&&(!['complete','failed'].includes(previous.phase)||previous.phase===next.phase);
}
