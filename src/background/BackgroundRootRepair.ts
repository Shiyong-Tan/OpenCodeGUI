import type { SessionMessage } from '../changes/ChangeListInjection';
import { goalRootPosition } from '../goal/GoalRootProtocol';
import { applyBackgroundRound } from './BackgroundSnapshot';
import { parseBackgroundScope, type BackgroundRound, type BackgroundScope } from './BackgroundProtocol';

/** A native recheck proved that an old projection claimed another user's reply. */
export interface BackgroundRootRepair extends BackgroundScope {
    sourceRootId:string; sourceAnchorId:string; sourceVersion:string;
    claimedReplyId:string; replyText:string; parentId:string;
    rootText:string; anchorText:string; rootCreatedAt:number; anchorCreatedAt:number;
    orderedIds:string[];
}
interface Snapshot {sessionId?:string;sessionData?:{messages?:SessionMessage[];segments?:unknown[];meta?:Record<string,unknown>}}

/** Insert only the lost user/anchor proven by that exact old misattachment. */
export function applyBackgroundRootRepair(snapshot:unknown,proof:BackgroundRootRepair,
    source:BackgroundRound,recovered:BackgroundRound,retained=false):unknown {
    try {
        parseBackgroundScope(proof);parseBackgroundScope({sessionId:proof.sessionId,rootId:proof.sourceRootId,anchorId:proof.sourceAnchorId});
        if(!/^msg_[\w-]+$/.test(proof.parentId)||!/^[a-f0-9]{64}$/.test(proof.sourceVersion)||!Array.isArray(proof.orderedIds)||!proof.orderedIds.every(id=>/^msg_[\w-]+$/.test(id))||
            ![proof.rootText,proof.anchorText,proof.replyText].every(v=>typeof v==='string')||
            ![proof.rootCreatedAt,proof.anchorCreatedAt].every(n=>Number.isFinite(n)&&n>0))return snapshot;
    }catch{return snapshot;}
    const doc=snapshot as Snapshot|null,data=doc?.sessionData;
    if(doc?.sessionId!==proof.sessionId||!Array.isArray(data?.messages)||source.ownershipRevision!==2||recovered.ownershipRevision!==2||
        source.rootId!==proof.sourceRootId||source.anchorId!==proof.sourceAnchorId||recovered.rootId!==proof.rootId||recovered.anchorId!==proof.anchorId||
        source.sessionId!==proof.sessionId||recovered.sessionId!==proof.sessionId||recovered.replyId!==proof.claimedReplyId||recovered.text!==proof.replyText)return snapshot;
    const rounds=Array.isArray(data.meta?.backgroundRounds)?data.meta!.backgroundRounds as BackgroundRound[]:[];
    const old=rounds?.find(r=>r.anchorId===proof.sourceAnchorId&&r.rootId===proof.sourceRootId);
    if(!old||!retained&&(old.ownershipRevision===2||old.version!==proof.sourceVersion||old.replyId!==proof.claimedReplyId))return snapshot;
    const timeline=Array.isArray(data.meta?.timelineMessageIds)?data.meta.timelineMessageIds as string[]:data.messages.map(m=>m.id!).filter(Boolean);
    const blocked=JSON.stringify(data.segments||[]),backing=data.meta?.segmentBackingMessageIds;
    if([proof.sourceRootId,proof.sourceAnchorId,proof.rootId,proof.anchorId,proof.claimedReplyId].some(id=>blocked.includes(JSON.stringify(id))||Array.isArray(backing)&&backing.includes(id))||
        ![proof.sourceRootId,proof.sourceAnchorId].every(id=>timeline.includes(id)))return snapshot;
    const claimed=data.messages.find(m=>m.id===proof.claimedReplyId);
    if(claimed?.role!=='assistant'||claimed.text!==proof.replyText)return snapshot;
    const ids=proof.orderedIds,rootPosition=ids.indexOf(proof.rootId),anchorPosition=ids.indexOf(proof.anchorId);
    if(new Set(ids).size!==ids.length||ids.length>4096||ids.indexOf(proof.sourceRootId)<0||ids.indexOf(proof.sourceRootId)>=rootPosition||
        rootPosition>=anchorPosition||anchorPosition>ids.indexOf(proof.claimedReplyId))return snapshot;
    const additions:SessionMessage[]=[{id:proof.rootId,role:'user',text:proof.rootText,meta:{timeCreated:proof.rootCreatedAt}},
        {id:proof.anchorId,role:'assistant',text:proof.anchorText,meta:{isThinking:false,parentID:proof.rootId,timeCreated:proof.anchorCreatedAt}}];
    let nextTimeline=[...timeline],messages=[...data.messages];
    for(const message of additions){
        const existing=messages.find(m=>m.id===message.id);
        if(existing){if(existing.role!==message.role||existing.text!==message.text||!nextTimeline.includes(message.id!))return snapshot;continue;}
        const start=nextTimeline.indexOf(proof.sourceRootId),end=nextTimeline.indexOf(proof.claimedReplyId);
        const suffix=nextTimeline.slice(start,end+1).filter(id=>id.startsWith('msg_'));
        const position=goalRootPosition(suffix,{sessionId:proof.sessionId,goalId:proof.anchorId,id:message.id!,text:message.text||'',createdAt:proof.rootCreatedAt,orderedIds:ids,genesis:false});
        if(position===undefined)return snapshot;
        nextTimeline.splice(position<suffix.length?nextTimeline.indexOf(suffix[position]):nextTimeline.length,0,message.id!);messages.push(message);
    }
    messages=messages.map(m=>m===claimed?{...m,meta:{...m.meta,parentID:proof.parentId,backgroundReply:{rootId:proof.rootId,anchorId:proof.anchorId}}}:m);
    const repairs=Array.isArray(data.meta?.backgroundRootRepairs)?data.meta.backgroundRootRepairs as BackgroundRootRepair[]:[];
    const next={...doc,sessionData:{...data,messages,meta:{...data.meta,timelineMessageIds:nextTimeline,
        backgroundRootRepairs:[...repairs.filter(p=>p.rootId!==proof.rootId),proof].slice(-8)}}};
    const result=applyBackgroundRound(applyBackgroundRound(next,source),recovered) as Snapshot;
    const accepted=result?.sessionData?.meta?.backgroundRounds as BackgroundRound[]|undefined;
    if(!accepted?.some(r=>r.anchorId===source.anchorId&&r.ownershipRevision===2&&r.replyId!==proof.claimedReplyId&&
        !r.finalAnswers?.some(a=>a.messageId===proof.claimedReplyId))||!accepted.some(r=>r.anchorId===recovered.anchorId&&r.rootId===proof.rootId&&r.ownershipRevision===2))return snapshot;
    return result;
}

/** Only a previously accepted repair can survive a later stale export. */
export function preserveBackgroundRootRepairs(previous:unknown,next:unknown):unknown {
    const data=(previous as Snapshot|null)?.sessionData,repairs=data?.meta?.backgroundRootRepairs;
    let result=next;if(!Array.isArray(repairs))return result;
    for(const proof of repairs.slice(-8) as BackgroundRootRepair[])try{
        const rounds=Array.isArray(data?.meta?.backgroundRounds)?data!.meta!.backgroundRounds as BackgroundRound[]:[];
        const source=rounds.find(r=>r.anchorId===proof.sourceAnchorId),recovered=rounds.find(r=>r.anchorId===proof.anchorId);
        if(source&&recovered&&data?.messages?.some(m=>m.id===proof.rootId&&m.role==='user'))result=applyBackgroundRootRepair(result,proof,source,recovered,true);
    }catch{/* Malformed persisted hints cannot change history. */}
    return result;
}
