import type { SessionMessage } from '../changes/ChangeListInjection';
import { goalRootPosition } from '../goal/GoalRootProtocol';
import { backgroundKey, supersedesBackgroundRound, parseBackgroundRound, type BackgroundRound, type BackgroundScope } from './BackgroundProtocol';
interface Snapshot {sessionId?:string;sessionData?:{messages?:SessionMessage[];segments?:unknown[];meta?:Record<string,unknown>}}
export function backgroundParent(m?:{meta?:Record<string,unknown>}){
    const id=m?.meta?.parentID||m?.meta?.parentId||m?.meta?.parentClientMessageId;
    return typeof id==='string'?id:undefined;
}
/** Keep the native parent intact. Only a unique admitted append can alias a different user. */
export function visibleBackgroundAnchor(snapshot:unknown,scope:BackgroundScope,canonical=false):boolean{
    const doc=snapshot as Snapshot|null,data=doc?.sessionData;
    const root=data?.messages?.find(m=>m.id===scope.rootId),anchor=data?.messages?.find(m=>m.id===scope.anchorId);
    if(doc?.sessionId!==scope.sessionId||root?.role!=='user'||anchor?.role!=='assistant')return false;
    const parent=backgroundParent(anchor);
    if(parent!==scope.rootId){
        const owner=parent&&backgroundAppendRoots(snapshot).get(parent);
        // Synthetic report parents still require native proof, never a canonical binding.
        if(owner ? owner!==scope.rootId : canonical||data?.messages?.some(m=>m.id===parent&&m.role==='user'))return false;
    }
    return [scope.rootId,scope.anchorId].every(id=>!JSON.stringify(data?.segments||[]).includes(JSON.stringify(id))&&
            (!Array.isArray(data?.meta?.timelineMessageIds)||data.meta.timelineMessageIds.includes(id))&&
            !(Array.isArray(data?.meta?.segmentBackingMessageIds)&&data.meta.segmentBackingMessageIds.includes(id)));
}
export interface BackgroundAppendReceipt extends BackgroundScope {clientMessageId:string;appendUserMsgId:string;text:string;generation:number}
/** Persist only the admitted follow-up on its still-visible original root. */
export function recordBackgroundAppend(snapshot:unknown,receipt:BackgroundAppendReceipt):unknown{
    if(!visibleBackgroundAnchor(snapshot,receipt))throw Error('Background append root is no longer visible');
    const doc=snapshot as Snapshot,data=doc.sessionData!,messages=data.messages!;
    const root=messages.find(m=>m.id===receipt.rootId)!,items=Array.isArray(root.meta?.appendedPrompts)?root.meta.appendedPrompts:[];
    const old=items.find(item=>item.clientMessageId===receipt.clientMessageId||item.appendUserMsgId===receipt.appendUserMsgId);
    const item={...old,clientMessageId:receipt.clientMessageId,appendUserMsgId:receipt.appendUserMsgId,rootUserMsgId:receipt.rootId,
        text:receipt.text,inboxId:receipt.appendUserMsgId,generation:receipt.generation,status:['seen','applied'].includes(old?.status)?old.status:'queued'};
    return {...doc,sessionData:{...data,messages:messages.map(m=>m===root?{...m,meta:{...m.meta,appendedPrompts:[...items.filter(i=>i!==old),item]}}:m)}};
}
/** Only explicit persisted append receipts may join distinct native user inputs. */
export function backgroundAppendRoots(snapshot:unknown):ReadonlyMap<string,string>{
    const data=(snapshot as Snapshot|null)?.sessionData,messages=data?.messages||[];
    const roots=new Map<string,string>(),conflicts=new Set<string>(),segments=JSON.stringify(data?.segments||[]);
    for(const root of messages){
        if(root.role!=='user'||!/^msg_[\w-]+$/.test(root.id||'')||segments.includes(JSON.stringify(root.id)))continue;
        const items=root.meta?.appendedPrompts;if(!Array.isArray(items))continue;
        for(const item of items){
            const id=item?.appendUserMsgId||item?.inboxId;
            if(typeof id!=='string'||!/^msg_[\w-]+$/.test(id)||id===root.id||['failed','rejected','cancelled','canceled'].includes(item.status))continue;
            if(roots.has(id)&&roots.get(id)!==root.id)conflicts.add(id);else roots.set(id,root.id!);
        }
    }
    for(const id of conflicts)roots.delete(id);
    return roots;
}
export function canonicalBackgroundAnchor(snapshot:unknown,scope:BackgroundScope):boolean{
    return visibleBackgroundAnchor(snapshot,scope,true);
}
/** A visible, still-owned root is retryable; hidden/reverted roots remain retired. */
export function retryBackgroundPublication(snapshot:unknown,round:BackgroundRound):boolean{
    const doc=snapshot as Snapshot|null,data=doc?.sessionData;
    const backing=data?.meta?.segmentBackingMessageIds;
    return visibleBackgroundAnchor(snapshot,round)&&
        [round.rootId,round.anchorId,round.replyId].every(id=>
        !JSON.stringify(data?.segments||[]).includes(JSON.stringify(id))&&!(Array.isArray(backing)&&backing.includes(id)));
}
function replyPosition(timeline:string[],messages:SessionMessage[],round:BackgroundRound):number|undefined{
    const root={sessionId:round.sessionId,goalId:round.anchorId,id:round.replyId,text:round.text,createdAt:round.createdAt,orderedIds:round.orderedIds,genesis:false};
    // A snapshot's earlier display order is authoritative. An unrelated historical
    // continuation before this task cannot veto appending this task's proven final.
    const start=timeline.indexOf(round.rootId);
    if(start<0||round.orderedIds.indexOf(round.rootId)>=round.orderedIds.indexOf(round.replyId))return;
    const suffix=timeline.slice(start);
    const position=goalRootPosition(suffix,root);if(position!==undefined)return start+position;
    // Internal file cards have no native message identity. Preserve them in place
    // without treating a trailing card as an unknown native conversation suffix.
    const cards=new Set(messages.filter(m=>m.role==='system'&&m.meta?.kind==='changeList'&&m.id&&!m.id.startsWith('msg_')).map(m=>m.id!));
    if(!cards.size)return;
    const nativeTimeline=suffix.filter(id=>!cards.has(id)),nativePosition=goalRootPosition(nativeTimeline,root);
    if(nativePosition===undefined)return;
    return nativePosition<nativeTimeline.length?timeline.indexOf(nativeTimeline[nativePosition]):timeline.length;
}
export function applyBackgroundRound(snapshot:unknown,value:BackgroundRound,deferReplyPlacement=false):unknown{
    const round=parseBackgroundRound(value),doc=snapshot as Snapshot|null,data=doc?.sessionData;
    if(!visibleBackgroundAnchor(snapshot,round)||!Array.isArray(data?.messages))return snapshot;
    const timeline=Array.isArray(data.meta?.timelineMessageIds)?data.meta.timelineMessageIds as string[]:data.messages.map(m=>m.id!).filter(Boolean);
    if(![round.rootId,round.anchorId].every(id=>timeline.includes(id))||timeline.indexOf(round.rootId)>=timeline.indexOf(round.anchorId)||!data.messages.some(m=>m.id===round.rootId&&m.role==='user')||
        !data.messages.some(m=>m.id===round.anchorId&&m.role==='assistant')||[round.rootId,round.anchorId].some(id=>JSON.stringify(data.segments||[]).includes(JSON.stringify(id))))return snapshot;
    const old=Array.isArray(data.meta?.backgroundRounds)?data.meta.backgroundRounds as BackgroundRound[]:[];
    const previous=old.find(r=>backgroundKey(r)===backgroundKey(round));
    if(!supersedesBackgroundRound(previous,round))return snapshot;
    let messages=data.messages,nextTimeline=timeline;
    const existing=messages.find(m=>m.id===round.replyId);
    if(round.completedAt&&round.replyId!==round.anchorId&&existing){
        const receipt=existing.meta?.backgroundReply as {rootId?:string;anchorId?:string}|undefined;
        if(receipt&&(receipt.rootId!==round.rootId||receipt.anchorId!==round.anchorId))return snapshot;
        if(existing.role!=='assistant'||existing.text!==round.text||existing.meta?.parentID&&![round.rootId,round.parentId].includes(String(existing.meta.parentID)))return snapshot;
        if(!existing.meta?.backgroundReply)messages=messages.map(m=>m===existing?{...m,meta:{...m.meta,backgroundReply:{anchorId:round.anchorId,rootId:round.rootId}}}:m);
    }
    if(round.completedAt&&round.replyId!==round.anchorId&&!messages.some(m=>m.id===round.replyId)){
        if(JSON.stringify(data.segments||[]).includes(JSON.stringify(round.replyId))||
            Array.isArray(data.meta?.segmentBackingMessageIds)&&data.meta.segmentBackingMessageIds.includes(round.replyId))return snapshot;
        const position=replyPosition(timeline,messages,round);
        if(position===undefined){
            // Live publication already passed the durable snapshot owner. A newer
            // local/native prompt can race that read: project the accepted receipt
            // on its existing anchor without guessing a new timeline position.
            const owned=new Set([round.rootId,round.anchorId,round.replyId,round.parentId,...(round.finalAnswers||[]).map(a=>a.messageId)]);
            const known=timeline.slice(timeline.indexOf(round.rootId)).filter(id=>owned.has(id)&&round.orderedIds.includes(id)).map(id=>round.orderedIds.indexOf(id));
            if(!deferReplyPlacement||known.some((n,i)=>i>0&&n<=known[i-1]))return snapshot;
        }else{
            nextTimeline=[...timeline];nextTimeline.splice(position,0,round.replyId);
            messages=[...messages,{id:round.replyId,role:'assistant',text:round.text,meta:{isThinking:false,timeCreated:round.createdAt,timeCompleted:round.completedAt,
                backgroundReply:{anchorId:round.anchorId,rootId:round.rootId},parentID:round.parentId}}];
        }
    }
    const rounds=[...old.filter(r=>backgroundKey(r)!==backgroundKey(round)),round].slice(-32);
    return {...doc,sessionData:{...data,messages,meta:{...data.meta,timelineMessageIds:nextTimeline,backgroundRounds:rounds}}};
}
/** Normal stale exports cannot erase proven background observations or final backing records. */
export function preserveBackgroundRounds(previous:unknown,next:unknown):unknown{
    const doc=previous as Snapshot|null;let result=next;
    const rounds=doc?.sessionData?.meta?.backgroundRounds;
    if(Array.isArray(rounds))for(const round of rounds)try{result=applyBackgroundRound(result,parseBackgroundRound(round),true);}catch{/* Ignore unproven receipts. */}
    return result;
}
