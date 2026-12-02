import type { SessionMessage } from '../changes/ChangeListInjection';
import { goalRootPosition } from '../goal/GoalRootProtocol';
import { backgroundKey, parseBackgroundRound, type BackgroundRound } from './BackgroundProtocol';
interface Snapshot {sessionId?:string;sessionData?:{messages?:SessionMessage[];segments?:unknown[];meta?:Record<string,unknown>}}
export function applyBackgroundRound(snapshot:unknown,value:BackgroundRound):unknown{
    const round=parseBackgroundRound(value),doc=snapshot as Snapshot|null,data=doc?.sessionData;
    if(doc?.sessionId!==round.sessionId||!Array.isArray(data?.messages))return snapshot;
    const timeline=Array.isArray(data.meta?.timelineMessageIds)?data.meta.timelineMessageIds as string[]:data.messages.map(m=>m.id!).filter(Boolean);
    if(![round.rootId,round.anchorId].every(id=>timeline.includes(id))||!data.messages.some(m=>m.id===round.rootId&&m.role==='user')||
        !data.messages.some(m=>m.id===round.anchorId&&m.role==='assistant')||[round.rootId,round.anchorId].some(id=>JSON.stringify(data.segments||[]).includes(JSON.stringify(id))))return snapshot;
    const old=Array.isArray(data.meta?.backgroundRounds)?data.meta.backgroundRounds as BackgroundRound[]:[];
    const previous=old.find(r=>backgroundKey(r)===backgroundKey(round));
    if(previous&&(previous.observedAt>round.observedAt||['complete','failed'].includes(previous.phase)&&previous.phase!==round.phase))return snapshot;
    let messages=data.messages,nextTimeline=timeline;
    const existing=messages.find(m=>m.id===round.replyId);
    if(round.completedAt&&round.replyId!==round.anchorId&&existing){
        if(existing.role!=='assistant'||existing.text!==round.text||existing.meta?.parentID&&![round.rootId,round.parentId].includes(String(existing.meta.parentID)))return snapshot;
        if(!existing.meta?.backgroundReply)messages=messages.map(m=>m===existing?{...m,meta:{...m.meta,backgroundReply:{anchorId:round.anchorId,rootId:round.rootId}}}:m);
    }
    if(round.completedAt&&round.replyId!==round.anchorId&&!messages.some(m=>m.id===round.replyId)){
        if(JSON.stringify(data.segments||[]).includes(JSON.stringify(round.replyId))||
            Array.isArray(data.meta?.segmentBackingMessageIds)&&data.meta.segmentBackingMessageIds.includes(round.replyId))return snapshot;
        const position=goalRootPosition(timeline,{sessionId:round.sessionId,goalId:round.anchorId,id:round.replyId,text:round.text,createdAt:round.createdAt,orderedIds:round.orderedIds,genesis:false});
        if(position===undefined)return snapshot;
        nextTimeline=[...timeline];nextTimeline.splice(position,0,round.replyId);
        messages=[...messages,{id:round.replyId,role:'assistant',text:round.text,meta:{isThinking:false,timeCreated:round.createdAt,timeCompleted:round.completedAt,
            backgroundReply:{anchorId:round.anchorId,rootId:round.rootId},parentID:round.parentId}}];
    }
    const rounds=[...old.filter(r=>backgroundKey(r)!==backgroundKey(round)),round].slice(-32);
    return {...doc,sessionData:{...data,messages,meta:{...data.meta,timelineMessageIds:nextTimeline,backgroundRounds:rounds}}};
}
/** Normal stale exports cannot erase proven background observations or final backing records. */
export function preserveBackgroundRounds(previous:unknown,next:unknown):unknown{
    const doc=previous as Snapshot|null;let result=next;
    const rounds=doc?.sessionData?.meta?.backgroundRounds;
    if(Array.isArray(rounds))for(const round of rounds)try{result=applyBackgroundRound(result,parseBackgroundRound(round));}catch{/* Ignore unproven receipts. */}
    return result;
}
