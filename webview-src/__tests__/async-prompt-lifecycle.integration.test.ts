import * as fs from 'fs';
import * as path from 'path';
import { BackgroundRoundReader } from '../../src/background/BackgroundRoundReader';
import { BackgroundRoundMonitor } from '../../src/background/BackgroundRoundMonitor';
import { applyBackgroundRound } from '../../src/background/BackgroundSnapshot';
import { preserveGoalReplySuffix } from '../../src/goal/GoalReplySnapshot';
import { SnapshotStore } from '../../src/history/SnapshotStore';
import { ChangeListStore } from '../../src/changes/ChangeListStore';
import { injectChangeListRecords, type SessionMessage } from '../../src/changes/ChangeListInjection';
import { projectBackgroundMessage, hydrateBackgroundRounds } from '../continuation/background-presentation';
import { message } from '../../src/transport/protocol/V2Codec';
import type { V2Backend } from '../../src/transport/protocol/V2Backend';
import type { BackgroundRound } from '../../src/background/BackgroundProtocol';

test('three interleaved prompts retain final, file-card and Undo ownership through settlement failure and reload',async()=>{
 const parent=path.resolve('.lab/async-architecture-review');fs.mkdirSync(parent,{recursive:true});
 const dir=fs.mkdtempSync(path.join(parent,'integration-')),sessionId='ses_parent';
 const scopes=['A','B','C'].map(id=>({sessionId,rootId:'msg_'+id,anchorId:'msg_anchor'+id}));
 let clock=100;
 const native=(id:string,type:string,extra:Record<string,unknown>={})=>message({id,type,time:{created:++clock,...(type==='assistant'?{completed:clock}:{})},...extra},sessionId);
 const text=(id:string,value:string)=>native(id,'assistant',{finish:'stop',content:[{type:'text',text:value,native:{phase:'final_answer'}}]});
 const rows=scopes.flatMap((scope,index)=>[native(scope.rootId,'user',{text:'Task '+index}),native('msg_dispatch'+index,'assistant',{finish:'tool-calls',content:[{type:'tool',id:'call_'+index,name:'subagent',state:{status:'completed',input:{},metadata:{sessionID:'ses_child'+index},content:[]}}]}),text(scope.anchorId,'Working '+index),native('msg_idle'+index,'idle',{outcome:'succeeded'})]);
 const active:Record<string,string>={ses_child0:'running',ses_child1:'running',ses_child2:'running'};
 const backend={transport:{connection:{directory:'D:/workspace'}},sessions:{
  getSession:async(id:string)=>({id,parentId:id===sessionId?undefined:sessionId,location:{directory:'D:/workspace'},native:{time:{updated:clock}},title:id}),
  messages:async(_id:string,input:{cursor?:string;limit:number})=>{const reversed=[...rows].reverse(),offset=Number(input.cursor||0),items=reversed.slice(offset,offset+input.limit);return {items,...(offset+items.length<reversed.length?{next:String(offset+items.length)}:{})};}
 },controls:{active:async()=>({...active})}} as unknown as V2Backend;
 const original={sessionId,sessionData:{messages:scopes.flatMap((scope,index):SessionMessage[]=>[{id:scope.rootId,role:'user',text:'Task '+index},{id:scope.anchorId,role:'assistant',text:'Working '+index,meta:{parentID:scope.rootId}}]),segments:[{noticeKey:'unrelated'}],meta:{timelineMessageIds:scopes.flatMap(s=>[s.rootId,s.anchorId])}}};
 const store=new SnapshotStore({getDirectory:()=>path.join(dir,'snapshots'),ensureDir:async d=>{await fs.promises.mkdir(d,{recursive:true});},preserveBeforeWrite:preserveGoalReplySuffix});
 const lists=new ChangeListStore({getDataDir:()=>path.join(dir,'lists'),getLegacyDir:()=>path.join(dir,'legacy'),ensureDir:async d=>{await fs.promises.mkdir(d,{recursive:true});},log:()=>{}});
 const reader=new BackgroundRoundReader(),notifications:string[]=[];
 let saved:unknown=[],failFiles=true;const collections:string[]=[];
 const host={load:()=>saved,save:async(value:unknown)=>{saved=JSON.parse(JSON.stringify(value));},read:(owned:typeof scopes)=>reader.read(backend,owned),
  publish:async(round:BackgroundRound)=>{let accepted=false;await store.updateAtomic(sessionId,current=>{const next=applyBackgroundRound(current,round);accepted=next!==current;return next;});return accepted;},
  settle:async(scope:{rootId:string;anchorId:string})=>{collections.push(scope.rootId);await lists.updateAtomic(sessionId,records=>[...records.filter(r=>r.id!=='system:changeList:'+scope.rootId),{id:'system:changeList:'+scope.rootId,commitHead:'',commitBase:'',files:[scope.rootId+'.py'],anchorMessageId:scope.anchorId,rootUserMessageId:scope.rootId,createdAt:clock,promptOwned:true,settlementPending:failFiles}]);return !failFiles;},
  notify:(round:BackgroundRound)=>notifications.push(round.rootId),log:()=>{}};
 let monitor=new BackgroundRoundMonitor(host);
 const finish=(index:number)=>{delete active['ses_child'+index];rows.push(native('msg_report'+index,'synthetic',{metadata:{source:'subagent',childID:'ses_child'+index,state:'completed'}}),text('msg_final'+index,'Result '+index),native('msg_done'+index,'idle',{outcome:'succeeded'}));};
 try{
  await store.writeAtomic(sessionId,original);for(const scope of scopes)await monitor.track(scope);await monitor.tick();
  finish(1);await monitor.tick();expect(notifications).toEqual(['msg_B']);
  finish(2);await monitor.tick();expect(notifications).toEqual(['msg_B','msg_C']);
  monitor.dispose();failFiles=false;monitor=new BackgroundRoundMonitor(host);await monitor.tick();finish(0);await monitor.tick();
  expect(notifications).toEqual(['msg_B','msg_C','msg_A']);expect(collections).toEqual(['msg_B','msg_C','msg_A']);
  expect((await lists.read(sessionId)).filter(r=>r.settlementPending).map(r=>r.rootUserMessageId).sort()).toEqual(['msg_B','msg_C']);
  await store.writeAtomic(sessionId,original); // A stale export must not erase any published result.
  const restored=(await store.read(sessionId))!.obj;
  const view={timeline:restored.sessionData.meta.timelineMessageIds,messagesById:new Map<string,SessionMessage & {id:string}>(restored.sessionData.messages.map((m:SessionMessage)=>[m.id!,{...m,id:m.id!}])),hiddenSet:new Set<string>(),backgroundRounds:[] as BackgroundRound[]};
  hydrateBackgroundRounds(sessionId,view,restored.sessionData.meta.backgroundRounds);
  for(const [index,scope] of scopes.entries()){
   expect(projectBackgroundMessage(view,view.messagesById.get(scope.anchorId)!)).toMatchObject({text:'Result '+index,meta:{isThinking:false,previousAnswers:[{messageId:scope.anchorId,text:'Working '+index}]}});
  }
  const injected=injectChangeListRecords({messages:original.sessionData.messages,records:await lists.read(sessionId),resolveOwner:()=>null}).messages;
  for(const scope of scopes){const position=injected.findIndex(m=>m.id===scope.anchorId);expect(injected[position+1].meta).toMatchObject({kind:'changeList',rootUserMessageId:scope.rootId,anchorMessageId:scope.anchorId});}
  expect(restored.sessionData.segments).toEqual(original.sessionData.segments);
  const undone={...restored,sessionData:{...restored.sessionData,segments:[{memberMsgIds:[scopes[0].rootId,scopes[0].anchorId]}]}};
  expect(applyBackgroundRound(undone,view.backgroundRounds.find(r=>r.rootId===scopes[0].rootId)!)).toBe(undone);
 }finally{monitor.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});
