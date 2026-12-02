import type { ChatEvent, OpenCodeClient } from '../OpenCodeClient';
import { sideId, sideSource, sideQuestionText, sideView, sidePrompt, restoreSideThreads, type SideThread } from './SideQuestionProtocol';
type Client=Pick<OpenCodeClient,'createSession'|'startTurnWithOp'|'chat'|'finishTurn'|'abortSession'|'deleteSession'|'getTurnAssistantMsgId'|'readFinalAssistantText'>;
type Publish=(value:unknown)=>void;
interface Run {sessionId?:string; stopped:boolean; done:Promise<void>;cancelled:Promise<void>;signal:AbortSignal;cancel():void}
/** Owns side discussions only. Main session state and SnapshotStore are never written here. */
export class SideQuestionService {
    private readonly threads=new Map<string,SideThread>();
    private readonly runs=new Map<string,Run>();
    private readonly requests=new Map<string,string>();
    private readonly ownedSessions=new Set<string>();
    private saves:Promise<void>=Promise.resolve();private disposed=false;
    constructor(private readonly host:{client:Client;load():unknown;save(value:SideThread[]):Promise<void>;
        sessions:{track(id:string):Promise<void>;release(id:string):Promise<void>};
        selection():{model?:string;variant?:string};publish(value:unknown):void;log(value:string):void}){
        for(const t of restoreSideThreads(host.load()))this.threads.set(t.id,t);
    }
    private persist(){const snapshot=JSON.parse(JSON.stringify([...this.threads.values()])) as SideThread[];const job=this.saves.catch(()=>undefined).then(()=>this.host.save(snapshot));this.saves=job;return job;}
    owns(sessionId:string|undefined):boolean{return !!sessionId&&this.ownedSessions.has(sessionId);}
    private emit(t:SideThread){t.revision++;if(!this.disposed)this.host.publish({type:'sideQuestionUpdate',thread:sideView(t)});}
    async handle(input:Record<string,unknown>,reply:Publish):Promise<void>{
        try{
            if(this.disposed)return;
            if(input.type==='sideQuestionRead'){reply({type:'sideQuestionsState',threads:[...this.threads.values()].map(sideView)});return;}
            const id=sideId(input.id);
            if(input.type==='sideQuestionCreate'){
                const existing=this.threads.get(id);if(existing){reply({type:'sideQuestionUpdate',thread:sideView(existing),select:true});return;}
                if(this.threads.size>=32)throw Error('Close an old side question before creating another (32 open discussions).');
                const from=typeof input.fromId==='string'?this.threads.get(sideId(input.fromId)):undefined;
                const rawSource=from?.source||sideSource(input.source);
                const offset=Math.max(0,rawSource.context.indexOf(rawSource.quote)-16000);
                const source={...rawSource,context:rawSource.context.slice(offset,offset+64000)};
                const t:SideThread={id,source:{...source},title:source.quote.replace(/\s+/g,' ').slice(0,60),messages:[],running:false,revision:1};
                this.threads.set(id,t);try{await this.persist();}catch(e){this.threads.delete(id);await this.persist().catch(()=>undefined);throw e;}
                reply({type:'sideQuestionUpdate',thread:sideView(t),select:true});return;
            }
            const t=this.threads.get(id);if(!t)throw Error('Side question no longer exists.');
            if(input.type==='sideQuestionStop'){await this.stop(id);return;}
            if(input.type==='sideQuestionDelete'){
                await this.stop(id);const request=this.requests.get(id);this.threads.delete(id);this.requests.delete(id);
                try{await this.persist();}catch(e){this.threads.set(id,t);if(request)this.requests.set(id,request);await this.persist().catch(()=>undefined);throw e;}
                reply({type:'sideQuestionRemoved',id});return;
            }
            if(input.type!=='sideQuestionSend')return;
            const request=sideId(input.requestId),question=sideQuestionText(input.text);
            if(this.requests.get(id)===request)return;
            if(this.runs.has(id))throw Error('This side question is still answering.');
            const selection={...this.host.selection()},prompt=sidePrompt(t,question);
            if(input.model!==undefined){if(typeof input.model!=='string'||input.model.length>256||input.model.indexOf('/')<1)throw Error('Invalid side question model');selection.model=input.model;}
            if(input.variant!==undefined){if(typeof input.variant!=='string'||input.variant.length>96)throw Error('Invalid side question variant');selection.variant=input.variant;}
            this.requests.set(id,request);if(!t.messages.length)t.title=question.replace(/\s+/g,' ').slice(0,60);
            t.model=selection.model;t.variant=selection.variant;t.running=true;t.messages.push({id:request,role:'user',text:question},{id:request+'_answer',role:'assistant',text:''});
            let cancel!:()=>void;const cancelled=new Promise<void>(resolve=>{cancel=resolve;});
            const controller=new AbortController();
            const run:Run={stopped:false,done:Promise.resolve(),cancelled,signal:controller.signal,cancel:()=>{controller.abort();cancel();}};this.runs.set(id,run);this.emit(t);
            run.done=this.execute(t,run,prompt,selection);await run.done;
        }catch(error){reply({type:'sideQuestionError',id:input.id,message:String(error instanceof Error?error.message:error)});}
    }
    private async execute(t:SideThread,run:Run,prompt:string,selection:{model?:string;variant?:string}){
        const answer=t.messages.at(-1)!;let timer:ReturnType<typeof setTimeout>|undefined,assistantId:string|undefined;
        const current=()=>!run.stopped&&!this.disposed&&this.runs.get(t.id)===run;
        try{
            await this.persist();if(!current())return;
            const session=await this.host.client.createSession();run.sessionId=session.id;this.ownedSessions.add(session.id);
            await this.host.sessions.track(session.id);if(!current())return;
            this.host.client.startTurnWithOp(session.id,answer.id,answer.id);
            let interactiveError:string|undefined;
            const chat=this.host.client.chat(prompt,{...selection,sessionId:session.id,mode:'plan',signal:run.signal},(event:ChatEvent)=>{
                if(event.sessionId!==session.id||!current())return;
                if(event.type==='text'&&typeof event.text==='string'){
                    if(event.assistantMsgId&&assistantId!==event.assistantMsgId){answer.text='';assistantId=event.assistantMsgId;}
                    answer.text+=event.text;
                    if(!timer)timer=setTimeout(()=>{timer=undefined;if(current())this.emit(t);},100);
                }
                if(event.type==='error')interactiveError=event.text||'Side question failed.';
                if(['permissionRequest','permission','questionOverlay'].includes(event.type)){
                    interactiveError='This answer requested an interactive tool or additional permission. Side questions can use available read-only tools, but cannot approve requests here. Use the main conversation to handle this request.';
                    answer.error=interactiveError;run.cancel();
                }
            });
            await Promise.race([chat,run.cancelled.then(()=>{throw Error('Answer stopped.');})]);
            if(!current())return;if(interactiveError)throw Error(interactiveError);
            const finalId=this.host.client.getTurnAssistantMsgId(session.id);
            if(finalId){const final=await this.host.client.readFinalAssistantText(session.id,finalId);if(current()&&typeof final==='string')answer.text=final;}
            if(!answer.text.trim())throw Error('The model returned no answer. Please try a follow-up.');
        }catch(error){if(!run.stopped)answer.error ||= String(error instanceof Error?error.message:error);}
        finally{
            if(timer)clearTimeout(timer);
            if(run.sessionId){
                try{if(run.stopped||answer.error)await this.host.client.abortSession(run.sessionId);}catch{/* No cancellation claim is inferred from an acknowledgement. */}
                this.host.client.finishTurn(run.sessionId);
                try{await this.host.client.deleteSession(run.sessionId);await this.host.sessions.release(run.sessionId);}catch(error){this.host.log(`EXT: sideQuestion.cleanup.failed | sessionId=${run.sessionId} | error=${String(error)}`);}
            }
            if(this.runs.get(t.id)===run){this.runs.delete(t.id);t.running=false;if(run.stopped)answer.error='Answer stopped.';this.emit(t);try{await this.persist();}catch(error){this.host.log(`EXT: sideQuestion.save.failed | error=${String(error)}`);}}
        }
    }
    private async stop(id:string){const run=this.runs.get(id);if(!run)return;run.stopped=true;run.cancel();await run.done;}
    async dispose(){this.disposed=true;await Promise.allSettled([...this.runs.keys()].map(id=>this.stop(id)));await this.saves.catch(error=>this.host.log(`EXT: sideQuestion.save.failed | error=${String(error)}`));}
}
