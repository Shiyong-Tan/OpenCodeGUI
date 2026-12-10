import { parseBackgroundRound, backgroundKey, type BackgroundRound } from '../../src/background/BackgroundProtocol';
import { applyBackgroundRound, backgroundAppendRoots } from '../../src/background/BackgroundSnapshot';
interface Message {id:string;role?:string;text?:string;meta?:Record<string,any>;[key:string]:unknown}
interface Session {timeline:string[];messagesById:Map<string,Message>;hiddenSet?:Set<string>;segmentsByNoticeKey?:Map<string,unknown>;backgroundRounds?:BackgroundRound[]}
/** Discover only explicit visible user-parent bindings; native reads still prove every association. */
export function discoverBackgroundScopes(sessionId:string,session:Session){
    const scopes=new Map<string,{sessionId:string;rootId:string;anchorId:string}>();
    const appendRoots=backgroundAppendRoots({sessionData:{messages:[...session.messagesById.values()]}});
    for(const id of session.timeline){
        const m=session.messagesById.get(id),parent=m?.meta?.parentID||m?.meta?.parentId||m?.meta?.parentClientMessageId,root=appendRoots.get(parent)||parent;
        if(m?.role!=='assistant'||m.meta?.isThinking||m.meta?.backgroundReply||!/^msg_[\w-]+$/.test(m.id)||typeof root!=='string'||!/^msg_[\w-]+$/.test(root)||
            session.messagesById.get(root)?.role!=='user'||!session.timeline.includes(root)||session.hiddenSet?.has(id)||session.hiddenSet?.has(root))continue;
        scopes.set(root,{sessionId,rootId:root,anchorId:m.id});
    }
    return [...scopes.values()].slice(-32);
}
const visible=(s:Session,r:BackgroundRound)=>[r.rootId,r.anchorId].every(id=>s.timeline.includes(id)&&!s.hiddenSet?.has(id))&&s.messagesById.get(r.rootId)?.role==='user'&&s.messagesById.get(r.anchorId)?.role==='assistant';
/** The session store owns receipts; this adapter never changes original final bodies or busy flags. */
export function acceptBackgroundRound(sessionId:string,session:Session,value:unknown,write:(message:Message,afterId?:string)=>void):boolean{
    const round=parseBackgroundRound(value);if(round.sessionId!==sessionId||!visible(session,round))return false;
    const previous=session.backgroundRounds?.find(r=>backgroundKey(r)===backgroundKey(round));
    if(previous&&(previous.observedAt>round.observedAt||previous.phase==='complete'&&round.phase!=='complete'))return false;
    const before={sessionId,sessionData:{messages:[...session.messagesById.values()] as any,segments:[...(session.segmentsByNoticeKey?.values()||[])],meta:{timelineMessageIds:session.timeline,backgroundRounds:session.backgroundRounds||[]}}};
    const after=applyBackgroundRound(before,round) as typeof before;
    if(after===before)return false;
    for(const m of after.sessionData.messages)if(!session.messagesById.has(m.id)){
        const position=after.sessionData.meta.timelineMessageIds.indexOf(m.id);write(m,after.sessionData.meta.timelineMessageIds[position+1]);
    }
    session.backgroundRounds=after.sessionData.meta.backgroundRounds;
    return true;
}
export function hydrateBackgroundRounds(sessionId:string,session:Session,values:unknown):void{
    if(!Array.isArray(values))return;
    for(const value of values.slice(-32))try{
        const round=parseBackgroundRound(value);if(round.sessionId!==sessionId||!visible(session,round))continue;
        const previous=session.backgroundRounds?.find(r=>backgroundKey(r)===backgroundKey(round));
        if(previous&&previous.observedAt>round.observedAt)continue;
        session.backgroundRounds=[...(session.backgroundRounds||[]).filter(r=>backgroundKey(r)!==backgroundKey(round)),round].slice(-32);
    }catch{/* Unverified cached presentation cannot acquire another bubble. */}
}
export function projectBackgroundMessage(session:Session,message:Message):Message{
    const rounds=(session.backgroundRounds||[]).filter(r=>visible(session,r));
    const round=rounds.find(r=>r.anchorId===message.id);
    if(!round){
        const subagents=message.meta?.subagents;
        const background=new Set(rounds.flatMap(r=>r.childIds));
        return Array.isArray(subagents)&&subagents.some(a=>background.has(a.agentSessionId||a.sessionId))?{...message,meta:{...message.meta,subagents:subagents.filter(a=>!background.has(a.agentSessionId||a.sessionId))}}:message;
    }
    const pending=round.phase!=='complete'&&round.phase!=='failed';
    return {...message,text:round.text||message.text,meta:{...message.meta,isThinking:pending,
        currentSegment:round.text||message.text||'',textSegments:[],
        statusText:pending?(round.children.length?'Background tasks running':'Waiting for background results'):'',
        processingCompletedAt:round.completedAt,timeCompleted:round.completedAt,
        subagents:round.children.map(row=>({agentSessionId:row.sessionId,parentSessionId:round.sessionId,title:row.title,mode:row.agent,
            model:row.model,providerId:row.providerId,state:'running',tools:row.tools,latestText:row.text?.slice(0,600)||'',latestFullText:row.text||''})),
        backgroundDisplay:{replyId:round.replyId,phase:round.phase}}};
}
export function isBackgroundBacking(_session:Session,message:Message):boolean{
    const receipt=message.meta?.backgroundReply;
    return typeof receipt?.anchorId==='string'&&typeof receipt?.rootId==='string'||(_session.backgroundRounds||[]).some(r=>r.replyId===message.id&&r.anchorId!==message.id);
}
