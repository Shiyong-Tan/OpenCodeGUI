import {PromptReview,reviewId} from '../background/PromptReview';
import {internalTaskPrompt} from '../association/ReplyMetadata';
import {BackendOperationError} from '../transport/protocol/BackendContract';
import {message} from '../transport/protocol/V2Codec';
import {NativeMessageAssociations} from '../association/NativeMessageAssociations';
import {projectHistory} from '../transport/protocol/V2HistoryProjection';
import {executionWindowProven} from '../transport/protocol/V2ExecutionWindow';
const scope={sessionId:'ses_A',rootId:'msg_A'};
function fixture(){
 const root=message({id:'msg_A',type:'user',time:{created:100},...internalTaskPrompt('Original','ses_A','msg_A')},'ses_A'),stored=new Map([[root.id,root]]);
 const api={sessions:{message:jest.fn(async(_s:string,id:string)=>{const r=stored.get(id);if(r)return r;throw new BackendOperationError('unsupported','read',404);}),inbox:jest.fn(async():Promise<any[]>=>[]),admit:jest.fn(async(_s:string,input:any)=>{stored.set(input.id,message({type:'user',time:{created:200},...input},'ses_A'));})},interactions:{permissions:async()=>[],forms:async()=>[]}};
 const binding={native:api,isCurrent:()=>true},register=jest.fn(()=>()=>{}),host={binding:()=>binding,eligible:()=>true,visible:async()=>true,healthy:async()=>false,children:()=>[],register,foreground:()=>false,mutate:async<T>(work:()=>Promise<T>)=>work()};
 return {api,host,stored,review:new PromptReview(host as any)};
}
test('two idempotent scoped reviews survive reload, remain hidden and cannot borrow B',async()=>{
 const f=fixture();expect(await f.review.run(scope)).toBe('sent');expect(await new PromptReview(f.host as any).run(scope)).toBe('sent');expect(await f.review.run(scope)).toBe('terminal');expect(f.api.sessions.admit).toHaveBeenCalledTimes(2);
 const first=f.api.sessions.admit.mock.calls[0][1];expect(first).toMatchObject({id:reviewId(scope,1),delivery:'queue',metadata:{ocUiTask:{taskId:'msg_A'},ocUiReview:{attempt:1}}});
 const rows=[f.stored.get('msg_A')!,message({id:'msg_B',type:'user',time:{created:150},text:'Different task'},'ses_A'),f.stored.get(first.id)!,message({id:'msg_reply',type:'assistant',time:{created:250,completed:260},content:[{type:'text',text:'<!-- oc-ui:reply-to=msg_A -->\nChecked A'}]},'ses_A')];
 const associations=await new NativeMessageAssociations().resolve('ses_A',rows);expect(associations.roots.get('msg_reply')).toBe('msg_A');
 const history=projectHistory('ses_A',rows,false,associations);expect(history.messages.map(m=>m.info.id)).toEqual(['msg_A','msg_B','msg_reply']);expect(executionWindowProven('ses_A',rows,{rootId:'msg_A',assistantId:'msg_reply'})).toBe(true);
});
test.each(['queued','healthy','hidden','uncertain'])('a review never duplicates or bypasses guards: %s',async kind=>{
 const f=fixture();if(kind==='queued')f.api.sessions.inbox.mockResolvedValue([{id:reviewId(scope,1)}]);if(kind==='healthy')f.host.healthy=async()=>true;if(kind==='hidden')f.host.visible=async()=>false;
 if(kind==='uncertain')f.api.sessions.admit.mockRejectedValue(new BackendOperationError('ambiguous','admit'));
 const result=await f.review.run(scope);expect(result).toBe(kind==='uncertain'?'unknown':kind==='hidden'?'terminal':'wait');expect(f.api.sessions.admit).toHaveBeenCalledTimes(kind==='uncertain'?1:0);
});

test.each(['permission','foreign-root','rebind','hidden-after-read'])('review admission remains conservative across asynchronous boundaries: %s',async kind=>{
 const f=fixture();
 if(kind==='permission')f.api.interactions.permissions=async()=>[{id:'per_wait'}] as any;
 if(kind==='foreign-root')f.stored.set('msg_A',message({id:'msg_A',type:'user',time:{created:100},...internalTaskPrompt('Wrong','ses_A','msg_B')},'ses_A'));
 if(kind==='rebind')f.host.mutate=async work=>{f.host.eligible=()=>false;return work();};
 if(kind==='hidden-after-read'){let calls=0;f.host.visible=async()=>++calls===1;}
 await f.review.run(scope);expect(f.api.sessions.admit).not.toHaveBeenCalled();
});

test('a hidden review does not steal B continuation and its history suffix must retain A admission proof',async()=>{
 const {backgroundPrefixProven}=require('../background/BackgroundInvocation');
 const f=fixture(),id=reviewId(scope,1),input=internalTaskPrompt('Review A','ses_A','msg_A');
 const review=message({id,type:'user',time:{created:200},...input,metadata:{...input.metadata,ocUiReview:{id,attempt:1}}},'ses_A');
 const rows=[f.stored.get('msg_A')!,message({id:'msg_B',type:'user',time:{created:150},...internalTaskPrompt('Independent B','ses_A','msg_B')},'ses_A'),review,
 message({id:'msg_continued_B',type:'assistant',time:{created:210,completed:220},content:[{type:'text',text:'<!-- oc-ui:reply-to=msg_B -->\nContinued B'}]},'ses_A'),
 message({id:'msg_reviewed_A',type:'assistant',time:{created:230,completed:240},content:[{type:'text',text:'<!-- oc-ui:reply-to=msg_A -->\nChecked A'}]},'ses_A')];
 expect(backgroundPrefixProven(rows.slice(2))).toBe(false);expect(backgroundPrefixProven(rows)).toBe(true);
 const owners=await new NativeMessageAssociations().resolve('ses_A',rows);expect(owners.roots.get('msg_continued_B')).toBe('msg_B');expect(owners.roots.get('msg_reviewed_A')).toBe('msg_A');
});
