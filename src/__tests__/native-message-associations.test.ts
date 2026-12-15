import { NativeMessageAssociations } from '../association/NativeMessageAssociations';
import { internalTaskPrompt, stripReplyMetadata } from '../association/ReplyMetadata';
import { message } from '../transport/protocol/V2Codec';
import { projectHistory } from '../transport/protocol/V2HistoryProjection';
const header=(root:string)=>`<!-- oc-ui:reply-to=${root} -->\n\n`;
function fixture(){
 let now=100;
 const record=(id:string,type:string,extra:Record<string,unknown>={})=>message({id,type,time:{created:++now},...extra},'ses_parent');
 const user=(id:string,text:string,root=id)=>record(id,'user',internalTaskPrompt(text,'ses_parent',root));
 const assistant=(id:string,text:string,child?:string,root?:string)=>record(id,'assistant',{finish:child?'tool-calls':'stop',time:{created:++now,completed:now+1},content:[
  {type:'text',text:(root?header(root):'')+text},...(child?[{type:'tool',id:'call_'+child,name:'subagent',state:{status:'completed',input:{},metadata:{sessionID:child,status:'running'},content:[]}}]:[])]});
 const report=(id:string,childID:string)=>record(id,'synthetic',{metadata:{source:'subagent',childID,state:'completed'},text:'Child report'});
 const rows=[user('msg_A','Pilot'),assistant('msg_a','Pilot dispatched','ses_a'),user('msg_B','PDF typography'),assistant('msg_b','PDF dispatched','ses_b'),
  report('msg_report_a','ses_a'),assistant('msg_check_a',''),report('msg_report_b','ses_b'),assistant('msg_cross','PDF renderer reassigned','ses_c','msg_B'),
  report('msg_report_c','ses_c'),assistant('msg_final','The PDF is ready',undefined,'msg_B')];
 return {rows,user,assistant,report,record,resolver:new NativeMessageAssociations()};
}
test('interleaved replies and their children retain declared provenance without semantic inference',async()=>{
 const f=fixture(),result=await f.resolver.resolve('ses_parent',f.rows);
 expect(result.roots.get('msg_cross')).toBe('msg_B');expect(result.roots.get('msg_final')).toBe('msg_B');
 expect(result.declared.has('msg_cross')).toBe(true);expect(result.declared.has('msg_report_c')).toBe(true);
 expect(result.decisions.get('msg_cross')).toEqual({rootId:'msg_B',source:'marker'});
 const projected=projectHistory('ses_parent',f.rows,false,result),reply=projected.messages.find(m=>m.info.id==='msg_final')!;
 expect(reply.info).toMatchObject({parentID:'msg_B',association:'declared'});expect(reply.parts[0].text).toBe('The PDF is ready');
 expect(projected.messages.find(m=>m.info.id==='msg_B')!.parts[0].text).toBe('PDF typography');
});

test('a verified stalled-task notification and scoped follow-up return to A after B/C inputs',async()=>{
 const f=fixture(),receipt={schemaVersion:1 as const,integrationId:'a'.repeat(64),parentSessionId:'ses_parent',rootId:'msg_A',assistantId:'msg_a',callId:'call_ses_a',childSessionId:'ses_a',taskId:'task_A',attemptId:'attempt_A',alertId:'alert_A',messageId:'msg_alert'};
 const notice=f.record('msg_alert','synthetic',{...internalTaskPrompt('Inspect original A','ses_parent','msg_A'),metadata:{source:'supervisor',rootId:'msg_A',ocUiTask:{version:1,sessionId:'ses_parent',taskId:'msg_A'}}});
 const rows=[f.user('msg_A','Pilot'),f.assistant('msg_a','Dispatched','ses_a'),f.user('msg_B','PDF'),f.assistant('msg_b','Dispatched','ses_b'),f.user('msg_C','Other work'),notice,
  f.assistant('msg_inspectA','Inspecting the original pilot',undefined,'msg_A'),f.assistant('msg_followA','Continue pilot recovery','ses_recovery','msg_A'),f.report('msg_recovered','ses_recovery'),f.assistant('msg_summaryA','Pilot recovered',undefined,'msg_A')];
 rows.push(f.user('msg_D','Another task'),f.record('msg_reminder','synthetic',{...internalTaskPrompt('Recovery still unresolved','ses_parent','msg_A'),metadata:{source:'supervisor',rootId:'msg_A'}}),f.assistant('msg_recoveryCheckA','Check the original recovery',undefined,'msg_A'));
 const resolver=new NativeMessageAssociations(async(_session,id)=>id==='msg_reminder'?{...receipt,alertId:'alert_reminder',messageId:'msg_reminder'}:receipt),result=await resolver.resolve('ses_parent',rows);
 for(const id of ['msg_alert','msg_inspectA','msg_followA','msg_recovered','msg_summaryA','msg_reminder','msg_recoveryCheckA'])expect(result.roots.get(id)).toBe('msg_A');
 expect(result.roots.get('msg_D')).toBe('msg_D');
 expect(result.roots.get('msg_b')).toBe('msg_B');expect(result.roots.get('msg_C')).toBe('msg_C');
 expect(stripReplyMetadata(notice.native.text as string)).toBe('Inspect original A');
});
test.each(['','<!-- oc-ui:reply-to=msg_foreign -->','> <!-- oc-ui:reply-to=msg_B -->'])('missing or invalid leading declaration stays independent: %s',async prefix=>{
 const f=fixture(),rows=f.rows.slice(0,8).map(r=>r.id==='msg_cross'?{...r,native:{...r.native,content:[{type:'text',text:prefix+'\nPDF update'}]},tools:[]}:r);
 const result=await f.resolver.resolve('ses_parent',rows);expect(result.unresolved.has('msg_cross')).toBe(true);
 const reply=projectHistory('ses_parent',rows,false,result).messages.find(m=>m.info.id==='msg_cross')!;
 expect(reply.info.parentID).toBeUndefined();expect(reply.info.association).toBe('unresolved');
});
test('unregistered IDs cannot acquire ownership merely by looking like a native ID',async()=>{
 const f=fixture(),rows=f.rows.map(r=>r.id==='msg_B'?{...r,native:{...r.native,text:'PDF typography',metadata:{}}}:r);
 const result=await f.resolver.resolve('ses_parent',rows);expect(result.roots.has('msg_cross')).toBe(false);
});
test('direct native input ancestry outranks a conflicting model declaration',async()=>{
 const f=fixture(),rows=[f.user('msg_A','A'),f.assistant('msg_first','A'),f.user('msg_B','B'),f.assistant('msg_bad','B',undefined,'msg_A')];
 const result=await f.resolver.resolve('ses_parent',rows);expect(result.roots.get('msg_bad')).toBe('msg_B');expect(result.declared.has('msg_bad')).toBe(false);
});
test('tool-only dispatches can carry a scoped task context, never a guessed root',async()=>{
 const f=fixture(),raw=f.rows[7],tool=raw.tools[0];
 const input=internalTaskPrompt('Work','ses_parent','msg_B');
 const replacement={...raw,native:{...raw.native,content:[]},tools:[{...tool,native:{...tool.native,state:{...tool.native.state as object,input:{prompt:input.text}}}}]};
 const rows=[...f.rows.slice(0,7),replacement];const result=await f.resolver.resolve('ses_parent',rows);
 expect(result.roots.get(raw.id)).toBe('msg_B');expect(result.decisions.get(raw.id)?.source).toBe('dispatch-marker');
});
test('append roots require an explicit receipt, and new direct input remains usable after an unknown reply',async()=>{
 const f=fixture(),rows=[f.user('msg_root','Start'),f.assistant('msg_start','Working'),f.user('msg_append','Also cover errors','msg_root'),f.assistant('msg_answer','Done')];
 const result=await f.resolver.resolve('ses_parent',rows,new Map([['msg_append','msg_root']]));expect(result.roots.get('msg_answer')).toBe('msg_root');
 const separate=await f.resolver.resolve('ses_parent',rows);expect(separate.roots.get('msg_answer')).toBe('msg_append');
 const continuation=await f.resolver.resolve('ses_parent',[...f.rows,f.user('msg_C','Independent'),f.assistant('msg_C_reply','Independent answer')]);
 expect(continuation.roots.get('msg_C_reply')).toBe('msg_C');
});
test('replay is deterministic, isolated, and never changes the native text',async()=>{
 const f=fixture(),before=JSON.stringify(f.rows),first=await f.resolver.resolve('ses_parent',f.rows),second=await f.resolver.resolve('ses_parent',f.rows);
 expect(first).toBe(second);expect(JSON.stringify(f.rows)).toBe(before);
 expect([...(await new NativeMessageAssociations().resolve('ses_parent',f.rows)).roots]).toEqual([...first.roots]);
 await expect(f.resolver.resolve('ses_other',f.rows)).rejects.toThrow('Mixed');
});
test('connection replacement rejects an in-flight verified alert lookup',async()=>{
 const f=fixture();let entered!:()=>void,release!:(value:undefined)=>void;const ready=new Promise<void>(r=>entered=r);
 const resolver=new NativeMessageAssociations(async()=>{entered();return new Promise(r=>release=r);});
 const alert=f.record('msg_alert','synthetic',{metadata:{source:'supervisor'}});
 const work=resolver.resolve('ses_parent',[...f.rows.slice(0,2),alert]);await ready;resolver.clear();release(undefined);
 await expect(work).rejects.toThrow('connection changed');
});

test('a third registered task can resume after other notifications, and its tool frame keeps the declared root',async()=>{
 const f=fixture();
 const rows=[f.user('msg_A','Pilot'),f.assistant('msg_a','Pilot dispatched','ses_a'),
  f.user('msg_B','Typesetting'),f.assistant('msg_b','Typesetting dispatched','ses_b'),
  f.report('msg_report_b','ses_b'),f.assistant('msg_wait_b','Waiting',undefined,'msg_B'),
  f.user('msg_C','Literature'),f.assistant('msg_c','Literature dispatched','ses_c'),f.report('msg_report_a','ses_a'),
  f.assistant('msg_resume_b','Inspecting PDF','ses_review','msg_B'),
  f.assistant('msg_tool_b','', 'ses_check'),f.report('msg_report_check','ses_check'),
  f.assistant('msg_final_b','PDF ready',undefined,'msg_B')];
 const result=await f.resolver.resolve('ses_parent',rows);
 for(const id of ['msg_resume_b','msg_tool_b','msg_report_check','msg_final_b'])expect(result.roots.get(id)).toBe('msg_B');
 expect(result.declared.has('msg_tool_b')).toBe(true);
});
