import { declaredChildFileTask } from './NativeChildFileRanges';
import { stripReplyMetadata, taskFromInput } from '../association/ReplyMetadata';
import { KeyedSerialQueue } from '../runtime/KeyedSerialQueue';
import { stableTranscriptPrefixEnd } from '../transport/protocol/NativeTranscriptBoundary';
import type { BackgroundRootRepair } from './BackgroundRootRepair';
import { continuesToolFrame, completedFinalBoundary } from '../transport/protocol/NativeFrameBoundary';
import { finalAnswer, replyPhase } from './FinalAnswers';
import { createHash } from 'crypto';
import { BackendOperationError, type BackendMessage } from '../transport/protocol/BackendContract';
import type { V2Backend } from '../transport/protocol/V2Backend';
import { readSessionRuntime } from '../goal/GoalRuntime';
import { backgroundChild, retainsBackgroundInvocation, explicitBackgroundFollowup, backgroundPrefixProven, completedLegacyChild } from './BackgroundInvocation';
import { parseBackgroundScope, parseBackgroundRound, type BackgroundScope, type BackgroundRound, type BackgroundReport } from './BackgroundProtocol';
import type { NativeReceipt } from '../supervisor/native-supervision-protocol';
import type { PromptChangeProof } from './NativePromptChanges';
const directoryKey=(s:unknown)=>typeof s==='string'?s.replace(/\\/g,'/').replace(/\/+$/,'').replace(/^([a-z]):/i,d=>d.toUpperCase()):'';
const textOf=(r:BackendMessage)=>Array.isArray(r.native.content)?r.native.content.filter(p=>p?.type==='text'&&typeof p.text==='string').map(p=>stripReplyMetadata(p.text)).join('\n\n'):'';
interface Invocation { childId:string; rootId:string; callId:string; reported:boolean; ambiguous:boolean; reused?:boolean; title?:string; startedAt?:number }
/** Read-only native continuation ownership. No prompts, model calls or foreground lifecycle writes. */
export class BackgroundRoundReader {
    constructor(private readonly alertReceipt?:(session:string,id:string)=>Promise<Readonly<NativeReceipt>|undefined>){}
    private epoch=0;
    private readonly foregroundFinals=new Set<string>();
    foregroundComplete(scope:BackgroundScope){return this.foregroundFinals.has(scope.sessionId+':'+scope.rootId+':'+scope.anchorId);}
    // A handoff is a read hint only. It never authorizes admission on its own.
    private readonly handoffs=new Map<string,BackgroundScope>();
    beginHandoff(scope:BackgroundScope){
        this.handoffs.set(scope.sessionId+':'+scope.rootId,parseBackgroundScope(scope));
        while(this.handoffs.size>32)this.handoffs.delete(this.handoffs.keys().next().value!);
    }
    handoffScope(session:string,root:string){return this.handoffs.get(session+':'+root);}
    private readonly pendingScopes=new Map<string,BackgroundScope>();
    pendingScope(session:string,root:string){return this.pendingScopes.get(session+':'+root);}
    private readonly pendingRoots = new Set<string>();
    private readonly reportRoots = new Map<string,string>();
    private readonly messageRoots = new Map<string,string>();
    private readonly changeProofs = new Map<string,PromptChangeProof>();
    changeProof(session:string,root?:string){return this.changeProofs.get(root?session+':'+root:session);}
    reportRoot(session:string,child:string) { const root=this.reportRoots.get(session+':'+child);return root==='unknown'||root&&this.pendingRoots.has(session+':'+root)?root:undefined; }
    messageRoot(session:string,id:string) { return this.messageRoots.get(session+':'+id); }
    clearRouting(){this.epoch++;this.cache=new WeakMap();this.pages=new WeakMap();this.pendingRoots.clear();this.pendingScopes.clear();this.handoffs.clear();this.foregroundFinals.clear();this.reportRoots.clear();this.messageRoots.clear();this.changeProofs.clear();}
    private cache=new WeakMap<V2Backend,Map<string,BackendMessage[]>>();
    private readonly reads=new KeyedSerialQueue();
    read(backend:V2Backend,scopes:BackgroundScope[],canonicalAnchors:ReadonlyMap<string,string>=new Map(),appendRoots:ReadonlyMap<string,string>=new Map()):Promise<BackgroundRound[]> {
        if(!scopes.length||scopes.length>32)return Promise.resolve([]);
        const epoch=this.epoch,owned=scopes.map(parseBackgroundScope),anchors=new Map(canonicalAnchors),appends=new Map(appendRoots);
        return this.reads.run(owned[0].sessionId+':'+owned[0].rootId,()=>{
            if(epoch!==this.epoch)throw Error('Background observation binding changed');
            return this.readCurrent(backend,owned,anchors,appends);
        });
    }
    private async readCurrent(backend:V2Backend, scopes:BackgroundScope[],canonicalAnchors:ReadonlyMap<string,string>=new Map(),appendRoots:ReadonlyMap<string,string>=new Map()):Promise<BackgroundRound[]> {
        const epoch=this.epoch;
        if(!scopes.length||scopes.length>32)return [];
        scopes=scopes.map(parseBackgroundScope);const sessionId=scopes[0].sessionId;
        if(scopes.some(s=>s.sessionId!==sessionId))throw Error('Mixed background sessions');
        const parent=await backend.sessions.getSession(sessionId);
        if(parent.id!==sessionId||directoryKey(parent.location.directory)!==directoryKey(backend.transport.connection.directory))throw Error('Background workspace mismatch');
        const records=await this.records(backend,sessionId,scopes.map(s=>s.rootId));
        const associations=backend.associations?await backend.associations.resolve(sessionId,records,appendRoots):undefined;
        if(epoch!==this.epoch)throw Error('Background observation binding changed');
        if(associations)for(const id of associations.unresolved)this.messageRoots.delete(sessionId+':'+id);
        const userPositions=new Map(records.filter(r=>r.kind==='user').map(r=>[r.id,records.indexOf(r)]));
        const userRoot=(id:string)=>{
            const root=appendRoots.get(id)||associations?.roots.get(id);
            return root&&userPositions.has(root)&&userPositions.has(id)&&userPositions.get(root)!<userPositions.get(id)!?root:id;
        };
        const queuedAppendRoots=new Set([...appendRoots].filter(([id,root])=>userPositions.has(root)&&!userPositions.has(id)).map(([,root])=>root));
        const anchorBindings=new Map<string,string>();
        for(const scope of scopes){
            if(canonicalAnchors.get(scope.anchorId)!==scope.rootId)continue;
            const start=records.findIndex(r=>r.id===scope.rootId&&r.kind==='user'),end=records.findIndex(r=>r.id===scope.anchorId&&r.kind==='assistant');
            // A native completion can steer into an already running user frame.
            // The persisted foreground reply remains that user's anchor; task
            // tools still belong to the notification's original invocation.
            if(start<0||end<=start||records.slice(start+1,end).some(r=>r.kind==='user'&&userRoot(r.id)!==scope.rootId||r.kind==='idle'))continue;
            if(records.slice(end+1).find(r=>['assistant','user','idle'].includes(r.kind))?.kind==='idle')anchorBindings.set(scope.anchorId,scope.rootId);
        }
        const roots=new Set(scopes.map(s=>s.rootId)),owners=new Map<string,string>(),calls=new Map<string,Invocation>(),invocations=new Map<string,Invocation>();
        const groups=new Map<string,{latest?:BackendMessage;lastAssistant?:string;idle?:BackendMessage;finalBoundaryAt?:number;reported:boolean;summaryAfterInput?:boolean;reportIdle?:BackendMessage;reports?:Map<string,BackgroundReport>;forwarded?:boolean;children:Set<string>;links:Set<string>}>();
        const ensureGroup=(root:string)=>{let group=groups.get(root);if(!group){group={reported:false,children:new Set(),links:new Set()};groups.set(root,group);}return group;};
        for(const root of roots)ensureGroup(root);
        const pendingAtAnchor=new Map<string,boolean>(),parents=new Map<string,string>();
        const fileCalls:PromptChangeProof['children'][number][]=[];
        const completedLegacyRoots=new Set<string>(),pendingDispatchRoots=new Set<string>();
        const pending=(root:string,seen=new Set<string>()):boolean=>{
            if(seen.has(root))return true;seen.add(root);
            return queuedAppendRoots.has(root)||pendingDispatchRoots.has(root)||[...invocations.values()].some(c=>c.rootId===root&&!c.reported)||[...(groups.get(root)?.links||[])].some(link=>pending(link,new Set(seen)));
        };
        let inputId:string|undefined;
        let owner:string|undefined;
        let lastAssistant:string|undefined,unverifiedAlert=false;
        let previousAssistant:BackendMessage|undefined;
        const sealCompletedReplies=()=>{for(const g of groups.values()){
            const completed=completedFinalBoundary(g.latest);
            if(completed!==undefined&&g.lastAssistant===g.latest?.id)g.finalBoundaryAt=completed;
        }};
        for(const record of records){
            if(record.kind==='user')sealCompletedReplies();
            if(record.kind==='user'){previousAssistant=undefined;owner=userRoot(record.id);inputId=record.id;ensureGroup(owner).summaryAfterInput=false;lastAssistant=undefined;unverifiedAlert=false;}
            let notificationOwner:string|undefined;
            if(record.kind==='synthetic'){
                const meta=record.native.metadata as Record<string,unknown>|undefined;
                const call=meta?.source==='subagent'&&typeof meta.childID==='string'?calls.get(meta.childID):undefined;
                notificationOwner=call&&!call.ambiguous?call.rootId:undefined;
                if(meta?.source==='supervisor'){
                    const receipt=await this.alertReceipt?.(sessionId,record.id);
                    if(epoch!==this.epoch)throw Error('Background observation binding changed');
                    const invocation=receipt?invocations.get(receipt.assistantId+':'+receipt.callId):undefined;
                    if(receipt&&receipt.parentSessionId===sessionId&&receipt.messageId===record.id&&invocation&&!invocation.ambiguous&&invocation.rootId===userRoot(receipt.rootId)&&invocation.childId===receipt.childSessionId)notificationOwner=userRoot(receipt.rootId);
                    if(!notificationOwner)unverifiedAlert=true;
                }
                const retainFrame=!!owner&&continuesToolFrame(previousAssistant)&&(meta?.source==='subagent'||!!notificationOwner);
                if(notificationOwner)sealCompletedReplies();
                else if(!retainFrame){const g=owner?groups.get(owner):undefined;if(g){g.lastAssistant=undefined;g.idle=undefined;g.finalBoundaryAt=undefined;}}
                if(!retainFrame){owner=notificationOwner;inputId=record.id;previousAssistant=undefined;lastAssistant=undefined;}
                if(call&&notificationOwner){
                    const terminal=['completed','failed','cancelled','succeeded','interrupted'].includes(String(meta?.state));
                    if(terminal)call.reported=true;const g=groups.get(notificationOwner);
                    if(g&&terminal){g.reported=true;g.summaryAfterInput=false;g.reportIdle=undefined;g.reports??=new Map();g.reports.set(call.childId,{messageId:record.id,sessionId:call.childId,title:call.title||'Subagent report',text:stripReplyMetadata(typeof record.native.text==='string'?record.native.text:''),outcome:String(meta?.state)});}
                }
                if(notificationOwner&&!retainFrame){const g=groups.get(notificationOwner);if(g){g.lastAssistant=undefined;g.idle=undefined;g.finalBoundaryAt=undefined;}}
            }
            if(record.kind==='idle'){previousAssistant=undefined;for(const g of groups.values())if(g.reports?.size)g.reportIdle=record;}
            if(record.kind==='assistant'&&associations){
                owner=associations.roots.get(record.id);if(owner)ensureGroup(owner);
            }
            const group=owner?groups.get(owner):undefined;
            const binding=!unverifiedAlert&&!associations?.declared.has(record.id)&&!associations?.unresolved.has(record.id)?anchorBindings.get(record.id):undefined;
            const displayOwner=binding||(record.kind==='synthetic'?notificationOwner:owner),displayGroup=displayOwner?groups.get(displayOwner):undefined;
            if(record.kind==='idle')for(const g of groups.values())if(lastAssistant&&g.latest?.id===lastAssistant&&g.lastAssistant===lastAssistant)g.idle=record;
            if(!displayOwner)continue;
            owners.set(record.id,displayOwner);if(binding||inputId)parents.set(record.id,associations?.declared.has(record.id)?displayOwner:binding||inputId!);
            if(record.kind==='assistant'){
                previousAssistant=record;
                lastAssistant=record.id;
                if(displayGroup){displayGroup.lastAssistant=record.id;displayGroup.finalBoundaryAt=undefined;}
                if(displayGroup&&textOf(record).trim()){displayGroup.latest=record;displayGroup.summaryAfterInput=true;displayGroup.idle=undefined;}
                for(const tool of record.tools){
                    if(!owner)continue;
                    if(['subagent','supervisor_dispatch'].includes(tool.name)&&['running','streaming'].includes(tool.status))pendingDispatchRoots.add(owner);
                    if(completedLegacyChild(tool))completedLegacyRoots.add(owner);
                    const childId=backgroundChild(tool);if(!childId)continue;
                    const key=record.id+':'+tool.callId,old=calls.get(childId);
                    if(old?.callId===key)continue;
                    const timing=tool.native.time as {ran?:number;completed?:number}|undefined;
                    const requested=((tool.native.state as {input?:{sessionID?:unknown}}|undefined)?.input)?.sessionID;
                    fileCalls.push({childId,rootId:owner,ambiguous:!!associations?.declared.has(record.id)||tool.status!=='completed'||
                        tool.name==='subagent'&&typeof requested==='string'&&!!requested&&requested!==childId,
                        ...(associations?.declared.has(record.id)?{declaredTask:declaredChildFileTask(tool,sessionId,owner,childId)}:{}),
                        fresh:tool.name==='subagent'&&!requested,
                        startedAt:timing?.ran,completedAt:timing?.completed});
                    // Native subagent(sessionID) sends a follow-up into the existing
                    // running session; its idle report covers that shared work, not
                    // one independent execution per parent tool call.
                    if(retainsBackgroundInvocation(tool,old&&!old.ambiguous?{rootId:old.rootId,pending:!old.reported}:undefined,childId)){
                        // Forwarding evidence after this root's own delivery does not
                        // transfer the recipient task's completion dependency here.
                        const retained=old!;
                        const delivered=group?.reported&&[...invocations.values()].filter(c=>c.rootId===owner).every(c=>c.reported&&!c.ambiguous);
                        if(owner!==retained.rootId&&delivered){group!.forwarded=true;continue;}
                        group?.children.add(childId);if(owner!==retained.rootId)group?.links.add(retained.rootId);continue;
                    }
                    const ambiguous=!!old&&!old.reported&&old.rootId!==owner;
                    const description=((tool.native.state as Record<string,unknown>|undefined)?.input as Record<string,unknown>|undefined)?.description;
                    const invocation={childId,rootId:owner,callId:key,reported:false,ambiguous,reused:explicitBackgroundFollowup(tool,childId),
                        startedAt:timing?.ran??record.createdAt,title:typeof description==='string'?description.slice(0,500):undefined};
                    if(group)group.forwarded=false;
                    calls.set(childId,invocation);invocations.set(key,invocation);group?.children.add(childId);
                }
            }
            for(const scope of scopes)if(scope.anchorId===record.id)pendingAtAnchor.set(record.id,pending(scope.rootId));
        }
        const relevant=new Set(roots),queue=[...roots];
        for(let i=0;i<queue.length;i++)for(const link of groups.get(queue[i])?.links||[])if(!relevant.has(link)){relevant.add(link);queue.push(link);}
        if(epoch!==this.epoch)throw Error('Background observation binding changed');
        for(const scope of scopes){
            const key=sessionId+':'+scope.rootId+':'+scope.anchorId,group=groups.get(scope.rootId),anchor=records.find(r=>r.id===scope.anchorId);
            this.foregroundFinals.delete(key);
            if(anchor?.kind==='assistant'&&anchor.native.finish==='stop'&&owners.get(anchor.id)===scope.rootId&&group?.children.size===0&&!pending(scope.rootId)){this.foregroundFinals.add(key);this.handoffs.delete(sessionId+':'+scope.rootId);this.pendingScopes.delete(sessionId+':'+scope.rootId);}
        }
        while(this.foregroundFinals.size>256)this.foregroundFinals.delete(this.foregroundFinals.values().next().value!);
        const answersFor=(root:string,replyId:string)=>records.slice(0,records.findIndex(r=>r.id===replyId)+1)
            .filter(record=>owners.get(record.id)===root).flatMap(record=>{const answer=finalAnswer(record);return answer?[answer]:[];});
        // A synchronous prompt can also emit several formal answers. Publish its
        // display receipt through the same monitor, without inventing child work.
        const foregroundRounds:BackgroundRound[]=[];
        for(const scope of scopes){
            const group=groups.get(scope.rootId),anchor=records.find(r=>r.id===scope.anchorId);
            if(!group?.idle||group.latest?.id!==scope.anchorId||group.children.size||!anchor||!this.foregroundComplete(scope))continue;
            const finalAnswers=answersFor(scope.rootId,scope.anchorId);if(finalAnswers.length<2)continue;
            const text=textOf(anchor),phase=group.idle.outcome==='succeeded'?'complete':'failed';
            foregroundRounds.push(parseBackgroundRound({...scope,ownershipRevision:2,phase,text,replyPhase:replyPhase(anchor),replyId:anchor.id,parentId:parents.get(anchor.id)||scope.rootId,
                createdAt:anchor.createdAt,completedAt:group.idle.createdAt,observedAt:Date.now(),replySealed:true,
                finalAnswers,orderedIds:records.map(r=>r.id),children:[],childIds:[],
                version:createHash('sha256').update(JSON.stringify([2,scope,phase,text,finalAnswers,group.idle.id])).digest('hex')}));
        }
        const childIds=[...new Set([...relevant].flatMap(root=>[...groups.get(root)!.children]))];
        if(childIds.length>128)throw Error('Background child bound exceeded');
        if(!childIds.length&&!scopes.some(s=>completedLegacyRoots.has(s.rootId))){
            this.rememberChangeProof(sessionId,roots,records,owners,fileCalls,associations?.declared,associations?.taskIds,associations?.fileReports);
            return foregroundRounds;
        }
        for(let i=0;i<childIds.length;i+=4)await Promise.all(childIds.slice(i,i+4).map(async id=>{
            const child=await backend.sessions.getSession(id);
            if(child.id!==id||child.parentId!==sessionId||directoryKey(child.location.directory)!==directoryKey(parent.location.directory))throw Error('Background child ancestry mismatch');
        }));
        const starts=new Map<string,number>();
        for(const call of calls.values())if(call.reused&&call.startedAt!==undefined)starts.set(call.childId,call.startedAt);
        const runtime=await readSessionRuntime(backend,sessionId,'background',starts);
        const descendantRoots=new Map<string,string>();
        for(let i=0;i<runtime.children.length;i+=4)await Promise.all(runtime.children.slice(i,i+4).map(async row=>{
            let id=row.sessionId;const seen=new Set<string>();
            for(let depth=0;depth<32;depth++){
                if(childIds.includes(id)){descendantRoots.set(row.sessionId,id);return;}
                if(id===sessionId)return;if(seen.has(id))throw Error('Background ancestry cycle');seen.add(id);
                const child=await backend.sessions.getSession(id);if(!child.parentId)return;id=child.parentId;
            }
            throw Error('Background ancestry bound');
        }));
        if(epoch!==this.epoch)throw Error('Background observation binding changed');
        for(const [id,root] of owners){
            const key=sessionId+':'+id;
            if(relevant.has(root)||!this.messageRoots.has(key))this.messageRoots.set(key,root);
        }
        for(const call of calls.values()){
            const key=sessionId+':'+call.childId,previous=this.reportRoots.get(key);
            if(!previous||relevant.has(call.rootId)||relevant.has(previous))this.reportRoots.set(key,call.ambiguous?'unknown':call.rootId);
        }
        this.rememberChangeProof(sessionId,roots,records,owners,fileCalls,associations?.declared,associations?.taskIds,associations?.fileReports);
        while(this.messageRoots.size>4096)this.messageRoots.delete(this.messageRoots.keys().next().value!);
        while(this.reportRoots.size>128)this.reportRoots.delete(this.reportRoots.keys().next().value!);
        const childrenFor=(root:string)=>runtime.children.filter(c=>{
            const direct=descendantRoots.get(c.sessionId)||'',group=groups.get(root),call=calls.get(direct);
            return group?.children.has(direct)&&call&&(call.rootId===root||group.links.has(call.rootId));
        }).map(c=>({...c,title:calls.get(c.sessionId)?.title||c.title}));
        // Native idle after delivery, current inactivity and an empty inbox are all
        // required. No timeout or absence of a child alone manufactures a result.
        let quiescent=false;
        // Agent/model selection changes do not start a new execution.
        let tail=records.length-1;
        while(tail>=0&&['agent-switched','model-switched'].includes(records[tail].kind))tail--;
        if(!runtime.parentRunning&&records[tail]?.kind==='idle'&&[...groups.values()].some(g=>g.reportIdle)&&typeof backend.sessions.inbox==='function'){
            try{quiescent=(await backend.sessions.inbox(sessionId)).length===0;}catch{/* Unknown delivery stays pending. */}
            if(epoch!==this.epoch)throw Error('Background observation binding changed');
        }
        const completion=(root:string,seen=new Set<string>()):{at:number;failed:boolean;missing?:boolean}|undefined=>{
            const group=groups.get(root);if(!group||seen.has(root)||queuedAppendRoots.has(root)||childrenFor(root).length)return;
            seen.add(root);
            const dependencies=[...group.links].map(link=>completion(link,new Set(seen)));
            if(dependencies.some(value=>!value))return;
            const owned=[...invocations.values()].filter(c=>c.rootId===root);
            if(pendingDispatchRoots.has(root)||owned.some(c=>!c.reported||c.ambiguous))return;
            if(!owned.length&&dependencies.length&&group.idle)return {at:Math.max(group.idle.createdAt,...dependencies.map(d=>d!.at)),failed:dependencies.some(d=>d!.failed),missing:dependencies.some(d=>d!.missing)};
            // Transcript order matters even when a different prompt retains the tool frame.
            // A sealed answer from before the latest delivery cannot summarize it.
            const freshSummary=group.reported&&group.summaryAfterInput&&group.latest&&replyPhase(group.latest)!=='commentary'&&
                !scopes.some(s=>s.rootId===root&&(group.latest!.id===s.anchorId&&pendingAtAnchor.get(s.anchorId)||group.latest!.id===s.waitingReplyId&&!group.forwarded));
            if(freshSummary&&(group.idle||group.finalBoundaryAt!==undefined))return {at:Math.max(group.idle?.createdAt??group.finalBoundaryAt!,...dependencies.map(d=>d!.at)),failed:!!group.idle&&group.idle.outcome!=='succeeded'||dependencies.some(d=>d!.failed)};
            if(quiescent&&group.reportIdle&&group.reports?.size&&owned.length)return {at:group.reportIdle.createdAt,failed:false,missing:true};
        };
        const reportsFor=(root:string,seen=new Set<string>()):BackgroundReport[]=>{
            if(seen.has(root))return [];seen.add(root);const group=groups.get(root);
            return [...(group?.reports?.values()||[]),...[...(group?.links||[])].flatMap(link=>reportsFor(link,seen))];
        };
        const result:BackgroundRound[]=[...foregroundRounds];
        for(const root of relevant){const key=sessionId+':'+root;if(completion(root))this.pendingRoots.delete(key);else this.pendingRoots.add(key);}
        for(const scope of scopes){
            const group=groups.get(scope.rootId),anchor=records.find(r=>r.id===scope.anchorId);
            const legacyFinal=completedLegacyRoots.has(scope.rootId)&&group?.children.size===0&&group.idle&&group.latest?.id===scope.anchorId;
            if(!group?.latest||anchor?.kind!=='assistant'||owners.get(scope.anchorId)!==scope.rootId)continue;
            const closed=legacyFinal?{at:group.idle!.createdAt,failed:group.idle!.outcome!=='succeeded'}:completion(scope.rootId);
            // Finalization can register the last summary after every child report.
            // Pending-at-anchor is then false, but the proven terminal receipt must
            // still reach the monitor instead of leaving the handoff waiting forever.
            if(!legacyFinal&&(!group.children.size||!pendingAtAnchor.get(scope.anchorId)&&!closed))continue;
            const direct=[...group.children],children=childrenFor(scope.rootId),ids=[...new Set([...direct,...children.map(c=>c.sessionId)])];
            if(scope.waitingReplyId&&owners.get(scope.waitingReplyId)!==scope.rootId)throw Error('Background waiting reply ownership mismatch');
            const unresolved=pending(scope.rootId)||[...invocations.values()].some(c=>c.rootId===scope.rootId&&c.ambiguous);
            const missing=closed&&'missing' in closed&&closed.missing;
            const alias=!!closed&&![...invocations.values()].some(c=>c.rootId===scope.rootId);
            const reply=alias?anchor:group.latest;
            const phase:BackgroundRound['phase']=closed?(closed.failed?'failed':'complete'):children.length||unresolved||group.links.size?'working':'summarizing';
            const rootKey=sessionId+':'+scope.rootId;this.handoffs.delete(rootKey);if(closed){this.pendingRoots.delete(rootKey);this.pendingScopes.delete(rootKey);}else{this.pendingRoots.add(rootKey);this.pendingScopes.set(rootKey,scope);while(this.pendingScopes.size>256)this.pendingScopes.delete(this.pendingScopes.keys().next().value!);}
            const text=textOf(reply),completedAt=closed?.at,finalAnswers=answersFor(scope.rootId,reply.id);
            // A subsequent child notification may replace the reply parent.
            // Confirm delivery from the native user record and its original task.
            const deliveredAppendIds=records.flatMap((record,index)=>{
                if(record.kind!=='user'||index<=userPositions.get(scope.rootId)!||appendRoots.get(record.id)!==scope.rootId)return [];
                const task=taskFromInput(typeof record.native.text==='string'?record.native.text:'',record.native.metadata);
                return task?.sessionId===sessionId&&task.taskId===scope.rootId?[record.id]:[];
            });
            const reports=missing?[...new Map(reportsFor(scope.rootId).map(r=>[r.sessionId,r])).values()]:undefined;
            const version=createHash('sha256').update(JSON.stringify([2,scope.sessionId,scope.rootId,scope.anchorId,reply.id,text,finalAnswers,replyPhase(reply),phase,children,completedAt,group.idle?.id,group.finalBoundaryAt,!!missing,reports,deliveredAppendIds])).digest('hex');
            result.push(parseBackgroundRound({...scope,ownershipRevision:2,...(deliveredAppendIds.length?{deliveredAppendIds}:{}),...(missing?{completionNotice:'missing_summary',reports}:{}),phase,text,replyPhase:replyPhase(reply),...(finalAnswers.length?{finalAnswers}:{}),replySealed:!!missing||!!group.idle||group.finalBoundaryAt!==undefined,replyId:reply.id,parentId:parents.get(reply.id)||scope.rootId,createdAt:reply.createdAt,observedAt:Date.now(),
                ...(completedAt?{completedAt}:{}),orderedIds:records.map(r=>r.id),childIds:ids,children,version}));
        }
        return result;
    }
    private rememberChangeProof(sessionId:string,roots:Set<string>,records:BackendMessage[],owners:ReadonlyMap<string,string>,calls:PromptChangeProof['children'],declared:ReadonlySet<string>=new Set(),taskIds?:ReadonlySet<string>,reports?:ReadonlyMap<string,import('../association/ReplyMetadata').FileReport>):void {
        this.changeProofs.set(sessionId,{records,owners:new Map([...owners].filter(([id])=>!declared.has(id))),children:calls.map(call=>({...call})),
            ...(taskIds?.size?{taskIds:new Set(taskIds)}:{}),...(declared.size?{declaredOwners:new Map([...owners].filter(([id])=>declared.has(id)))}:{}),
            ...(reports?.size?{reports:[...reports].map(([messageId,report])=>({report,messageId,at:Number((records.find(r=>r.id===messageId)?.native.time as {completed?:number})?.completed)||records.find(r=>r.id===messageId)!.createdAt}))}:{})});
        for(const root of roots){const key=sessionId+':'+root;this.changeProofs.delete(key);this.changeProofs.set(key,this.changeProofs.get(sessionId)!);}
        while(this.changeProofs.size>40)this.changeProofs.delete(this.changeProofs.keys().next().value!);
    }
    /** Read hints for the specific pre-v16 ownership bug; never imports arbitrary remote users. */
    rootRepair(backend:V2Backend,claimed:BackgroundRound):BackgroundRootRepair|undefined{
        if((claimed.ownershipRevision||0)>=2)return;
        const records=this.cache.get(backend)?.get(claimed.sessionId+':'+claimed.rootId),rootId=this.messageRoot(claimed.sessionId,claimed.replyId);
        if(!records||!rootId||rootId===claimed.rootId)return;
        const root=records.find(r=>r.id===rootId&&r.kind==='user'),reply=records.find(r=>r.id===claimed.replyId);
        const sourcePosition=records.findIndex(r=>r.id===claimed.rootId),rootPosition=records.findIndex(r=>r.id===rootId);
        if(!root||!reply||sourcePosition<0||rootPosition<=sourcePosition||typeof root.native.text!=='string'||textOf(reply)!==claimed.text)return;
        const anchor=records.slice(rootPosition+1,records.indexOf(reply)+1).find(r=>this.messageRoot(claimed.sessionId,r.id)===rootId&&completedFinalBoundary(r)!==undefined);
        if(!anchor)return;
        return {sessionId:claimed.sessionId,rootId,anchorId:anchor.id,sourceRootId:claimed.rootId,sourceAnchorId:claimed.anchorId,
            sourceVersion:claimed.version,claimedReplyId:claimed.replyId,replyText:claimed.text,parentId:rootId,
            rootText:root.native.text,anchorText:textOf(anchor),rootCreatedAt:root.createdAt,anchorCreatedAt:anchor.createdAt,
            orderedIds:records.slice(sourcePosition).map(r=>r.id)};
    }
    // Coalesce only simultaneous page reads. No completed response can hide a
    // new report, and no small prompt waits for another prompt's next page.
    private pages=new WeakMap<V2Backend,Map<string,ReturnType<V2Backend['sessions']['messages']>>>();
    private page(backend:V2Backend,sessionId:string,limit:number,cursor?:string){
        let pages=this.pages.get(backend);
        if(!pages){pages=new Map();this.pages.set(backend,pages);}
        const key=JSON.stringify([sessionId,limit,cursor]);
        const existing=pages.get(key);
        if(existing)return existing;
        const request=backend.sessions.messages(sessionId,{order:'desc',limit,cursor}).finally(()=>pages.delete(key));
        pages.set(key,request);
        return request;
    }
    private async records(backend:V2Backend,sessionId:string,roots:string[]):Promise<BackendMessage[]>{
        let cache=this.cache.get(backend);if(!cache){cache=new Map();this.cache.set(backend,cache);}
        const key=sessionId+':'+roots.join(':');
        const old=cache.get(key),stableEnd=old?stableTranscriptPrefixEnd(old):-1;
        const prefix=old&&stableEnd>=0?old.slice(0,stableEnd+1):undefined,boundary=prefix?.at(-1)?.id;
        const incoming:BackendMessage[]=[],seen=new Set<string>();let cursor:string|undefined,limit=6,found=false;
        const proven=(rows:BackendMessage[])=>{const start=Math.max(0,rows.findIndex(r=>roots.includes(r.id)));
            return backgroundPrefixProven(rows,start);};
        while(!found){
            let page;try{page=await this.page(backend,sessionId,limit,cursor);}
            catch(e){if(!(e instanceof BackendOperationError)||e.operation!=='V2 response bound'||limit===1)throw e;limit=Math.max(1,Math.floor(limit/2));continue;}
            for(const r of page.items){
                if(r.sessionId!==sessionId||seen.has(r.id))throw Error('Background transcript identity mismatch');
                seen.add(r.id);incoming.push(r);if(incoming.length>4096)throw Error('Background transcript bound');
                if(boundary?r.id===boundary:r.kind==='user'&&roots.every(id=>seen.has(id))&&proven([...incoming].reverse())){found=true;break;}
            }
            if(found||!page.next)break;if(page.next===cursor)throw Error('Background cursor did not advance');cursor=page.next;if(limit===6)limit=24;
        }
        if(!found)throw Error('Background transcript continuity unavailable');
        const records=boundary?[...prefix!.slice(0,-1),...incoming.reverse()]:incoming.reverse();
        if(!roots.every(id=>records.some(r=>r.id===id))){
            if(boundary){cache.delete(key);return this.records(backend,sessionId,roots);}
            throw Error('Background root proof unavailable');
        }
        if(boundary&&!proven(records)){cache.delete(key);return this.records(backend,sessionId,roots);}
        if(records.length>4096){cache.delete(key);throw Error('Background retained proof bound');}
        cache.delete(key);cache.set(key,records);while(cache.size>32)cache.delete(cache.keys().next().value!);
        return records;
    }
}
