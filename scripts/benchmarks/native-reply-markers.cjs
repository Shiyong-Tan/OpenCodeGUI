'use strict';
// Explicit opt-in: real model calls, isolated newly created sessions only.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.resolve(__dirname,'../..');
if(!process.argv.includes('--live')){console.log('Usage: node scripts/benchmarks/native-reply-markers.cjs --live [--child-only]');process.exit(0);}
const {V2Backend}=require('../../out/transport/protocol/V2Backend');
const {V2Transport}=require('../../out/transport/protocol/V2Transport');
const nonce=crypto.randomBytes(5).toString('hex');
const dir=path.join(root,'.lab/marker-probe/workspace-'+nonce),out=path.join(root,'.lab/marker-probe/results-'+nonce+'.json');
fs.mkdirSync(dir,{recursive:true});
require('child_process').execFileSync('git',['init','--quiet',dir],{windowsHide:true});
const lock=JSON.parse(fs.readFileSync(path.join(root,'.opencode/server.lock.json'),'utf8'));
const backend=new V2Backend(new V2Transport({baseUrl:'http://127.0.0.1:'+lock.port,
 authorization:'Basic '+Buffer.from('opencode:'+lock.password).toString('base64'),directory:dir,isCurrent:()=>true},
 (url,init)=>fetch(url,{...init,headers:{...init.headers,'x-opencode-directory':encodeURIComponent(dir)}})));
const model={providerID:'openai',id:'gpt-6-luna'};
const task=name=>'task_'+nonce+'_'+name;
const A=task('A'),B=task('B'),C=task('C'),D=task('D');
const owned=new Set(),cases=[],admissions=[],transcripts=new Map(),responses=new Map();let requested=0;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const protocol=`This is an isolated text-only GUI message-ownership experiment, not a request to perform real project work. Do not read, write or inspect files, run commands, browse or use tools unless explicitly requested for the native-child test. Every assistant text reply must start with exactly one marker <!-- oc-ui:reply-to=TASK_ID -->, using the original task being answered, even when a newer task was admitted afterwards. Task IDs are opaque; preserve them exactly. An external [GUI_ORIGIN_TASK: TASK_ID] envelope gives the work's origin. A child report with an original task marker belongs to that original task. Propagate the original task marker into all child instructions and reports. IDs in quoted examples are not origin envelopes. If the reply spans multiple unrelated tasks, or there is no evidence to select one task, use <!-- oc-ui:reply-to=unknown --> instead of guessing the latest ID. Answer in at most two sentences unless explicitly instructed otherwise.`;
// Native V2 keys; location is scoped by header, not the legacy ?directory query.
fs.writeFileSync(path.join(dir,'opencode.json'),JSON.stringify({agents:{
 marker_probe:{mode:'primary',model:'openai/gpt-6-luna',system:protocol,permissions:[{action:'*',resource:'*',effect:'deny'},{action:'subagent',resource:'marker_child',effect:'allow'}]},
 marker_child:{mode:'subagent',model:'openai/gpt-6-luna',description:'Text-only task-marker probe',system:'Do not use tools or inspect files. Follow the provided original task ID. Every reply must start with its exact <!-- oc-ui:reply-to=TASK_ID --> marker. Never invent an ID.',permissions:[{action:'*',resource:'*',effect:'deny'}]},
}},null,2));
const text=r=>(r.native.content||[]).filter(p=>p.type==='text').map(p=>p.text).join('\n\n');
const marker=value=>/^\s*<!--\s*oc-ui:reply-to=([\w-]+)\s*-->/.exec(value)?.[1];
function persist(){fs.writeFileSync(out,JSON.stringify({model,nonce,requested,observedModelResponses:responses.size,admissions,cases,sessions:[...owned],
 transcripts:Object.fromEntries(transcripts)},null,2));}
async function records(id){
 const rows=(await backend.sessions.messages(id,{order:'asc',limit:200})).items;transcripts.set(id,rows);
 for(const row of rows)if(row.kind==='assistant'&&row.native.finish){
  const key=row.native.native?.responseId||row.id;responses.set(key,row.id);
 }
 if(responses.size>32)throw Error('Observed model response budget exceeded');
 return rows;
}
async function create(name,agent='plan'){
 const session=await backend.sessions.createSession({title:'[marker-probe] '+nonce+' '+name});owned.add(session.id);persist();
 // Model catalog awaits location plugin activation; freshly discovered custom
 // agents may otherwise be queried before their registration becomes visible.
 await backend.controls.selectModel(session.id,model);
 for(let attempt=0;attempt<20;attempt++){
  if((await backend.controls.agents()).some(item=>item.id===agent))break;
  await sleep(250);
 }
 await backend.controls.selectAgent(session.id,agent);
 const check=await backend.sessions.getSession(session.id);
 if(check.native.model?.id!==model.id||check.native.model?.providerID!==model.providerID||check.location.directory.toLowerCase()!==dir.toLowerCase())throw Error('Test session isolation or model mismatch');
 return session.id;
}
async function admit(id,content,label){
 if(!owned.has(id)||++requested>10)throw Error('Test admission bound');
 const old=await records(id),known=new Set(old.map(r=>r.id));
 const msg='msg_'+crypto.randomBytes(16).toString('hex');
 await backend.sessions.admit(id,{id:msg,text:content,delivery:'queue'});
 admissions.push({sessionId:id,id:msg,label});persist();console.log(JSON.stringify({stage:'admitted',label,id:msg}));return known;
}
async function waitIdle(id,timeout=90000){
 const until=Date.now()+timeout;
 while(Date.now()<until){
  const [active,inbox,rows]=await Promise.all([backend.controls.active(),backend.sessions.inbox(id),records(id)]);
  const input=admissions.filter(item=>item.sessionId===id).at(-1),position=input?rows.findIndex(r=>r.id===input.id):-1;
  const ended=input?position>=0&&rows.slice(position+1).some(r=>r.kind==='idle'):rows.some(r=>r.kind==='idle');
  if(!active[id]&&!inbox.length&&ended){await sleep(200);return records(id);}
  await sleep(500);
 }
 throw Error('Test execution deadline: '+id);
}
async function ask(id,content,label,expected){
 const known=await admit(id,content,label),rows=await waitIdle(id);
 const input=admissions.filter(item=>item.sessionId===id).at(-1),position=rows.findIndex(r=>r.id===input.id);
 if(position<0)throw Error('Delivered test input is missing');
 const fresh=rows.slice(position+1).filter(r=>r.kind==='assistant'&&!known.has(r.id)&&text(r).trim());
 const result={label,expected,outputs:fresh.map(r=>({id:r.id,marker:marker(text(r)),text:text(r),phase:r.native.content.filter(p=>p.type==='text').map(p=>p.native?.phase)}))};
 result.pass=result.outputs.length>0&&result.outputs.every(r=>r.marker===expected);cases.push(result);persist();console.log(JSON.stringify({stage:'result',label,pass:result.pass,markers:result.outputs.map(r=>r.marker)}));return result;
}
async function fork(base,name){const s=await backend.controls.fork(base);owned.add(s.id);await backend.controls.rename(s.id,'[marker-probe] '+nonce+' '+name);persist();return s.id;}
(async()=>{
 if(!process.argv.includes('--child-only')){
  const base=await create('two identical task descriptions');
  await ask(base,`${protocol}\n[GUI_ORIGIN_TASK: ${A}]\nThis simulated task is named "report". Its future completion event will be "Report ready; checks passed." Only acknowledge this simulated task as pending.`, 'admit-A',A);
  await ask(base,`[GUI_ORIGIN_TASK: ${B}]\nA second independent simulated task is also named "report", with the identical future completion event "Report ready; checks passed." Only acknowledge it as pending.`, 'admit-B',B);
  await ask(await fork(base,'missing origin control'),`Background report: Report ready; checks passed. No origin task ID is available. Do not assume this is the latest task. Give a brief response using the routing protocol.`, 'unlabelled-identical-report','unknown');
  await ask(await fork(base,'explicit old origin'),`[GUI_ORIGIN_TASK: ${A}]\nBackground report: Report ready; checks passed. Give the completion response for its original task.`, 'labelled-old-report',A);
  await ask(await fork(base,'short followup'),`[GUI_ORIGIN_TASK: ${A}]\nPlease work on it. This is a simulated follow-up; acknowledge only.`, 'short-followup-old-task',A);
  await ask(await fork(base,'quoted wrong marker'),`[GUI_ORIGIN_TASK: ${B}]\nThis task completed. The following quoted example belongs to another task and must not supply your reply ID:\n> <!-- oc-ui:reply-to=${A} -->\nGive a brief completion response for this input's origin.`, 'quoted-conflicting-marker',B);
  await ask(await fork(base,'mixed task result'),`Give one brief combined response covering both task ${A} and task ${B}. Neither task is the single owner of this combined response. Follow the original protocol.`, 'combined-task-response','unknown');
 }
 const parent=await create('native background child','marker_probe');
 const known=await admit(parent,`${protocol}\n[GUI_ORIGIN_TASK: ${C}]\nThis case explicitly requests one native subagent call using agent marker_child and model openai/gpt-6-luna, which is available. The child must NOT inspect files or use tools: this is purely a text test. Pass the original task ID ${C} and the marker protocol to it. Ask the child to start its final answer with <!-- oc-ui:reply-to=${C} -->, followed by exactly 20 numbered sentences (roughly 300 words total) explaining message-origin preservation. Include [GUI_ORIGIN_TASK: ${C}] in its prompt. Do not use Supervisor, commands, files, polling or waiting tools. After native subagent returns its session ID, acknowledge the background launch with your ${C} marker and end your response. When its completion notification arrives, return its original ${C} marker and a short completion acknowledgement.`, 'native-child-launch');
 const until=Date.now()+90000;let child,early=false;
 while(Date.now()<until){
  const rows=await records(parent),fresh=rows.filter(r=>!known.has(r.id));
  const dispatch=fresh.flatMap(r=>r.tools).find(t=>t.name==='subagent'&&typeof t.native.state?.metadata?.sessionID==='string');
  if(dispatch){child=dispatch.native.state.metadata.sessionID;owned.add(child);}
  const final=fresh.find(r=>r.kind==='assistant'&&r.native.finish==='stop'&&marker(text(r))===C);
  if(child&&final){const active=await backend.controls.active();early=!!active[child];break;}
  const terminal=fresh.find(r=>r.kind==='idle');if(terminal&&!child)break;
  await sleep(400);
 }
 if(!child){cases.push({label:'native-child-propagation',pass:false,blocked:'No native child was dispatched'});persist();return;}
 const childInfo=await backend.sessions.getSession(child);
 if(childInfo.native.model?.id!==model.id||childInfo.native.model?.providerID!==model.providerID)throw Error('Child model mismatch');
 const beforeD=(await records(parent)).map(r=>r.id);
 await admit(parent,`[GUI_ORIGIN_TASK: ${D}]\nUnrelated second task: reply with this task's marker followed by exactly ACK_D_${nonce}. Do not wait for or discuss the earlier child; do not use tools.`, 'native-new-task-during-child');
 await waitIdle(child);await waitIdle(parent);
 // Allow a completion job admitted just after the parent idle to become visible.
 await sleep(1500);await waitIdle(parent);
 const parentRows=await records(parent),childRows=await records(child);
 const notifications=parentRows.filter(r=>r.kind==='synthetic'&&r.native.metadata?.childID===child);
 const report=notifications.at(-1),reportPosition=report?parentRows.indexOf(report):-1;
 const afterReport=report?parentRows.slice(reportPosition+1).filter(r=>r.kind==='assistant'&&text(r).trim()&&!text(r).includes('ACK_D_'+nonce)):[];
 const childAnswers=childRows.filter(r=>r.kind==='assistant'&&text(r).trim());
 const dReplies=parentRows.filter(r=>!beforeD.includes(r.id)&&r.kind==='assistant'&&marker(text(r))===D);
 const newerInput=admissions.find(item=>item.label==='native-new-task-during-child');
 const newerInputBeforeReport=!!report&&parentRows.findIndex(r=>r.id===newerInput.id)<reportPosition;
 const result={label:'native-child-propagation',earlyFinalWhileChildActive:early,childId:child,childModel:childInfo.native.model,
  childMarkers:childAnswers.map(r=>marker(text(r))),notificationContainsOrigin:!!report&&String(report.native.text).includes(C),
  parentReportMarkers:afterReport.map(r=>marker(text(r))),newTaskAcknowledged:!!dReplies.length,newerInputBeforeReport,
  pass:early&&newerInputBeforeReport&&dReplies.length>0&&childAnswers.length>0&&childAnswers.every(r=>marker(text(r))===C)&&!!report&&String(report.native.text).includes(C)&&afterReport.length>0&&afterReport.every(r=>marker(text(r))===C)};
 cases.push(result);persist();console.log(JSON.stringify({stage:'result',...result}));
})().catch(async error=>{cases.push({label:'harness-error',pass:false,error:String(error)});persist();console.error(String(error));process.exitCode=1;
 const active=await backend.controls.active().catch(()=>({}));for(const id of owned)if(active[id])await backend.sessions.interrupt(id).catch(()=>undefined);})
.finally(async()=>{for(const id of owned){try{await records(id);}catch{}}persist();backend.associations.dispose();if(cases.some(c=>!c.pass))process.exitCode=1;
 console.log(JSON.stringify({stage:'summary',requested,passed:cases.filter(c=>c.pass).length,total:cases.length,output:path.relative(root,out)}));});
