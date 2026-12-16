import { applyBackgroundRootRepair, type BackgroundRootRepair } from '../../src/background/BackgroundRootRepair';
import { finalAnswerPresentation } from '../../src/background/FinalAnswers';
import { parseBackgroundScope, supersedesBackgroundRound, parseBackgroundRound, backgroundKey, type BackgroundRound } from '../../src/background/BackgroundProtocol';
import { applyBackgroundRound, backgroundAppendRoots, visibleBackgroundAnchor, backgroundParent as parentOf } from '../../src/background/BackgroundSnapshot';
interface Message {id:string;role?:string;text?:string;meta?:Record<string,any>;[key:string]:unknown}
interface Session {handoffs?:Map<string,string>;timeline:string[];messagesById:Map<string,Message>;hiddenSet?:Set<string>;segmentsByNoticeKey?:Map<string,unknown>;backgroundRounds?:BackgroundRound[];thinkingId?:string|null;lastTurnUserId?:string|null}
/** Discover only explicit visible user-parent bindings; native reads still prove every association. */
export function discoverBackgroundScopes(sessionId:string,session:Session){
    const scopes=new Map<string,{sessionId:string;rootId:string;anchorId:string}>();
    const appendRoots=backgroundAppendRoots({sessionData:{messages:[...session.messagesById.values()]}});
    // Older snapshots can retain a proven round without repeating parentID on
    // its anchor. Use it as a read hint only; the native reader re-proves ownership.
    for(const round of session.backgroundRounds||[])if(round.sessionId===sessionId&&visible(session,round))scopes.set(round.rootId,{sessionId,rootId:round.rootId,anchorId:round.anchorId});
    for(const id of session.timeline){
        const m=session.messagesById.get(id),parent=parentOf(m),root=parent&&(appendRoots.get(parent)||parent);
        if(m?.role!=='assistant'||m.meta?.isThinking||m.meta?.backgroundReply||!/^msg_[\w-]+$/.test(m.id)||typeof root!=='string'||!/^msg_[\w-]+$/.test(root)||
            session.messagesById.get(root)?.role!=='user'||!session.timeline.includes(root)||session.hiddenSet?.has(id)||session.hiddenSet?.has(root))continue;
        scopes.set(root,{sessionId,rootId:root,anchorId:m.id});
    }
    return [...scopes.values()].slice(-32);
}
function roundSnapshot(sessionId:string,session:Session,segments=[...(session.segmentsByNoticeKey?.values()||[])]){
    return {sessionId,sessionData:{messages:[...session.messagesById.values()],segments,meta:{timelineMessageIds:session.timeline,backgroundRounds:session.backgroundRounds||[]}}};
}
const terminal=(r:BackgroundRound)=>r.phase==='complete'||r.phase==='failed';
const visible=(s:Session,r:BackgroundRound)=>!s.hiddenSet?.has(r.rootId)&&!s.hiddenSet?.has(r.anchorId)&&visibleBackgroundAnchor(roundSnapshot(r.sessionId,s,[]),r);
/** Applied within chatDone, before its first render. This does not reopen the turn. */
export function acceptForegroundHandoff(sessionId:string,session:Session,anchorId:string,value:unknown):boolean{
    try {
        const scope=parseBackgroundScope(value);
        const valueRound=(value as {round?:unknown}).round,round=valueRound?parseBackgroundRound(valueRound):undefined;
        if(round&&(round.sessionId!==sessionId||round.rootId!==scope.rootId||round.anchorId!==anchorId||terminal(round)))return false;
        if(scope.sessionId!==sessionId||scope.anchorId!==anchorId||!session.timeline.includes(anchorId)||session.hiddenSet?.has(anchorId)||session.hiddenSet?.has(scope.rootId))return false;
        const anchor=session.messagesById.get(anchorId);
        if(anchor?.role!=='assistant'||session.backgroundRounds?.some(r=>r.anchorId===anchorId&&terminal(r)))return false;
        // The extension supplies the captured canonical root, which may still be
        // awaiting its local-to-native ID upgrade in this same finalization.
        anchor.meta={...anchor.meta,backgroundHandoff:scope};
        (session.handoffs??=new Map()).set(scope.rootId,anchorId);
        if(round)hydrateBackgroundRounds(sessionId,session,[round]);
        return true;
    }catch{return false;}
}
function clearHandoff(session:Session,root:string,id:string){
    if(session.handoffs?.get(root)===id)session.handoffs.delete(root);
    const anchor=session.messagesById.get(id);
    if(anchor?.meta)delete anchor.meta.backgroundHandoff;
}
export function settleForegroundHandoff(sessionId:string,session:Session,value:unknown):boolean{
    const status=value as {sessionId?:string;rootId?:string;anchorId?:string;terminal?:boolean};
    if(status?.sessionId!==sessionId||status.terminal!==true||typeof status.anchorId!=='string')return false;
    const anchor=session.messagesById.get(status.anchorId),scope=anchor?.meta?.backgroundHandoff;
    if(!scope||scope.sessionId!==sessionId||scope.rootId!==status.rootId)return false;
    clearHandoff(session,scope.rootId,status.anchorId);return true;
}
/** The session store owns receipts; this adapter never changes original final bodies or busy flags. */
export function acceptBackgroundRound(sessionId:string,session:Session,value:unknown,write:(message:Message,afterId?:string)=>void,reject?:(reason:string)=>void):boolean{
    const deny=(reason:string)=>{reject?.(reason);return false;};
    const round=parseBackgroundRound(value);if(round.sessionId!==sessionId)return deny('foreign-session');
    if(!visible(session,round))return deny('unowned-anchor');
    if(session.timeline.indexOf(round.rootId)>=session.timeline.indexOf(round.anchorId))return deny('anchor-order');
    const rounds=session.backgroundRounds||[],previous=rounds.find(r=>backgroundKey(r)===backgroundKey(round));
    if(!supersedesBackgroundRound(previous,round))return deny('stale-round');
    const existing=session.messagesById.get(round.replyId),receipt=existing?.meta?.backgroundReply;
    const parent=parentOf(existing);
    if(existing&&(existing.role!=='assistant'||receipt&&(receipt.rootId!==round.rootId||receipt.anchorId!==round.anchorId)||
        typeof parent==='string'&&session.messagesById.get(parent)?.role==='user'&&![round.rootId,round.parentId].includes(parent)))return deny('foreign-backing');
    const segments=[...(session.segmentsByNoticeKey?.values()||[])],hidden=JSON.stringify(segments);
    if(session.hiddenSet?.has(round.replyId)||[round.rootId,round.anchorId,round.replyId].some(id=>hidden.includes(JSON.stringify(id))))return deny('hidden-reply');
    const before=roundSnapshot(sessionId,session,segments);
    const after=applyBackgroundRound(before,round,true) as typeof before;
    if(after===before)return deny('backing-order');
    for(const m of after.sessionData.messages)if(!session.messagesById.has(m.id)){
        const position=after.sessionData.meta.timelineMessageIds.indexOf(m.id);write(m,after.sessionData.meta.timelineMessageIds[position+1]);
    }
    session.backgroundRounds=after.sessionData.meta.backgroundRounds;
    clearHandoff(session,round.rootId,round.anchorId);
    return true;
}
export function hydrateBackgroundRounds(sessionId:string,session:Session,values:unknown):void{
    if(!Array.isArray(values))return;
    for(const value of values.slice(-32))try{
        const round=parseBackgroundRound(value);if(round.sessionId!==sessionId||!visible(session,round))continue;
        const previous=session.backgroundRounds?.find(r=>backgroundKey(r)===backgroundKey(round));
        if(!supersedesBackgroundRound(previous,round))continue;
        session.backgroundRounds=[...(session.backgroundRounds||[]).filter(r=>backgroundKey(r)!==backgroundKey(round)),round].slice(-32);
    }catch{/* Unverified cached presentation cannot acquire another bubble. */}
}
export function projectBackgroundMessage(session:Session,message:Message):Message{
    const rounds=(session.backgroundRounds||[]).filter(r=>visible(session,r));
    const round=rounds.find(r=>r.anchorId===message.id);
    if(!round){
        const handoff=message.meta?.backgroundHandoff;
        if(handoff&&handoff.anchorId===message.id&&session.timeline.includes(message.id)&&!session.hiddenSet?.has(message.id))return {...message,meta:{...message.meta,isThinking:true,statusText:'Confirming background task status',processingCompletedAt:undefined,timeCompleted:undefined}};
        const subagents=message.meta?.subagents;
        // A finished round cannot reclaim a verified live dispatch by child ID.
        // An unfinished round still owns a joined follow-up on its running child.
        const claimed=(a:{agentSessionId?:string;sessionId?:string;startedAt?:number;ownerUserMsgId?:string})=>rounds.some(r=>{
            if(!r.childIds.includes(a.agentSessionId||a.sessionId||''))return false;
            if(a.ownerUserMsgId && a.ownerUserMsgId===session.lastTurnUserId && message.id===session.thinkingId && r.rootId!==a.ownerUserMsgId)
                return !terminal(r);
            return !(r.completedAt && a.startedAt && a.startedAt>r.completedAt);
        });
        if(!Array.isArray(subagents))return message;
        const cards=subagents.filter(a=>!claimed(a));
        return cards.length===subagents.length?message:{...message,meta:{...message.meta,subagents:cards}};
    }
    const pending=!terminal(round);
    const presentation=finalAnswerPresentation(round);
    const missing=round.completionNotice==='missing_summary';
    const displayText=missing?'Subtasks finished. The main agent did not provide a final summary.':presentation.text||message.text;
    return {...message,text:displayText,meta:{...message.meta,formalAnswerDisplay:!!round.finalAnswers?.length,isThinking:pending,
        currentSegment:displayText||'',textSegments:[],previousAnswers:missing?round.finalAnswers||[]:presentation.previousAnswers,
        backgroundReports:missing?round.reports:undefined,
        statusText:pending?(round.children.length?'Background tasks running':'Waiting for background results'):'',
        processingCompletedAt:round.completedAt,timeCompleted:round.completedAt,
        subagents:round.children.map(row=>({agentSessionId:row.sessionId,parentSessionId:round.sessionId,title:row.title,mode:row.agent,
            model:row.model,providerId:row.providerId,state:'running',tools:row.tools,latestText:row.text?.slice(0,600)||'',latestFullText:row.text||''})),
        backgroundDisplay:{replyId:round.replyId,phase:round.phase}}};
}
/** The extension persisted this exact repair first; preserve the session's hidden state and busy owner. */
export function acceptBackgroundRootRepair(sessionId:string,session:Session,proof:BackgroundRootRepair,source:BackgroundRound,round:BackgroundRound,write:(message:Message)=>void):boolean{
    if(proof?.sessionId!==sessionId||(session as Session&{backendTurnInFlight?:boolean}).backendTurnInFlight)return false;
    const before=roundSnapshot(sessionId,session);
    const after=applyBackgroundRootRepair(before,proof,source,round) as typeof before;
    if(after===before)return false;
    for(const m of after.sessionData.messages)if(session.messagesById.get(m.id)!==m)write(m);
    session.timeline=after.sessionData.meta.timelineMessageIds;session.backgroundRounds=after.sessionData.meta.backgroundRounds;
    return true;
}
export function isBackgroundBacking(_session:Session,message:Message):boolean{
    const receipt=message.meta?.backgroundReply;
    return typeof receipt?.anchorId==='string'&&typeof receipt?.rootId==='string'||(_session.backgroundRounds||[]).some(r=>r.anchorId!==message.id&&(r.replyId===message.id||r.finalAnswers?.some(a=>a.messageId===message.id)));
}
