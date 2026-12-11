import {collectReportedTaskFiles} from '../changes/ReportedTaskFiles';
import {BackendOperationError} from '../transport/protocol/BackendContract';
import {message} from '../transport/protocol/V2Codec';
import type {PromptChangeProof} from '../background/NativePromptChanges';
import type {V2Backend} from '../transport/protocol/V2Backend';
const report=(id:string,files:string[],root='msg_A',session='ses_child',at=120)=>message({id,type:'assistant',time:{created:at,completed:at+1},content:[{type:'text',text:'<!-- oc-ui:reply-to='+root+' -->\nResult\n<!-- oc-ui:files='+JSON.stringify({version:1,sessionId:'ses_parent',taskId:root,added:files,modified:[],deleted:[]})+' -->'}]},session);
const dispatch=(id:string,child:string,session='ses_child')=>message({id,type:'assistant',time:{created:125,completed:126},content:[{type:'text',text:'<!-- oc-ui:reply-to=msg_A -->'},{type:'tool',id:'call_'+id,name:'subagent',state:{status:'completed',metadata:{sessionID:child}}}]},session);
function fixture(){
 const proof:PromptChangeProof={records:[message({id:'msg_A',type:'user',time:{created:100}},'ses_parent')],owners:new Map([['msg_A','msg_A']]),children:[{childId:'ses_child',rootId:'msg_A',ambiguous:true}],taskIds:new Set(['msg_A']),reports:[]};
 const pages=new Map<string,ReturnType<typeof message>[]>([['ses_child',[]]]);
 const parents=new Map([['ses_child','ses_parent']]);
 const getSession=jest.fn(async(id:string)=>({id,parentId:parents.get(id),location:{directory:'D:/workspace'}}));
 const messages=jest.fn(async(id:string,_input?:unknown)=>({items:pages.get(id)||[],next:undefined as string|undefined}));
 const backend={transport:{connection:{directory:'D:/workspace'}},sessions:{getSession,messages}} as unknown as V2Backend;
 const read=(current=()=>true)=>collectReportedTaskFiles(backend,proof,'ses_parent','msg_A',p=>[...new Set(p)].sort(),current);
 return {proof,pages,parents,getSession,messages,read};
}
test('all main/child/grandchild reports merge by task ID; main empty final cannot erase earlier files',async()=>{
 const f=fixture();f.proof.reports=[{messageId:'msg_main1',at:110,report:{version:1,sessionId:'ses_parent',taskId:'msg_A',added:['main.py'],modified:[],deleted:[]}},{messageId:'msg_main2',at:150,report:{version:1,sessionId:'ses_parent',taskId:'msg_A',added:[],modified:[],deleted:[]}}];
 f.pages.set('ses_child',[report('msg_c2',['child2.py','main.py']),report('msg_c1',['child1.py']),report('msg_other',['wrong.py'],'msg_B'),dispatch('msg_nested','ses_grand')]);
 f.parents.set('ses_grand','ses_child');f.pages.set('ses_grand',[report('msg_grand',['grand.py'],'msg_A','ses_grand')]);
 expect(await f.read()).toEqual({files:['child1.py','child2.py','grand.py','main.py'],complete:true});
 expect(f.messages).toHaveBeenCalledTimes(2);
});
test('reused sessions and repeated dispatches never borrow another prompt file report',async()=>{
 const f=fixture();f.proof.children=[...f.proof.children,{childId:'ses_child',rootId:'msg_A',ambiguous:false},{childId:'ses_other',rootId:'msg_B',ambiguous:false}];
 f.pages.set('ses_child',[report('msg_b',['B.py'],'msg_B'),report('msg_a',['A.py'])]);
 expect(await f.read()).toEqual({files:['A.py'],complete:true});expect(f.messages).toHaveBeenCalledTimes(1);
});
test('child-only reports work after reconstructing the parent proof, with no main report',async()=>{
 const f=fixture();f.pages.set('ses_child',[report('msg_onlyChild',['own.py'])]);
 expect(await f.read()).toEqual({files:['own.py'],complete:true});
});
test('completed Supervisor dispatches also contribute without being classified as active children',async()=>{
 const f=fixture();f.proof.children=[];
 const row=message({id:'msg_dispatch',type:'assistant',time:{created:110},content:[{type:'tool',id:'call_done',name:'supervisor_dispatch',state:{status:'completed',content:[{type:'text',text:JSON.stringify({event:'completed',phase:'terminal',childSessionId:'ses_child'})}]}}]},'ses_parent');
 f.proof.records=[...f.proof.records,row];f.proof.owners=new Map([...f.proof.owners,['msg_dispatch','msg_A']]);f.pages.set('ses_child',[report('msg_done',['legacy.py'])]);
 expect(await f.read()).toEqual({files:['legacy.py'],complete:true});
});
test('unreadable or foreign children retain known paths but cannot claim complete collection',async()=>{
 const f=fixture();f.proof.reports=[{messageId:'msg_main',at:110,report:{version:1,sessionId:'ses_parent',taskId:'msg_A',added:['known.py'],modified:[],deleted:[]}}];
 f.parents.set('ses_child','ses_other');expect(await f.read()).toEqual({files:['known.py'],complete:false});expect(f.messages).not.toHaveBeenCalled();
 f.parents.set('ses_child','ses_parent');f.messages.mockRejectedValue(Error('offline'));expect(await f.read()).toEqual({files:['known.py'],complete:false});
});
test('oversized child pages shrink and private file collection never queries mutation or diff APIs',async()=>{
 const f=fixture();f.messages.mockRejectedValueOnce(new BackendOperationError('invalid_response','V2 response bound'));f.pages.set('ses_child',[report('msg_small',['small.py'])]);
 expect(await f.read()).toEqual({files:['small.py'],complete:true});expect(f.messages.mock.calls.map(c=>(c[1] as {limit:number}).limit)).toEqual([8,4]);
});
test('old child history before this prompt is not walked, and duplicate page identities are rejected',async()=>{
 const f=fixture();f.messages.mockResolvedValue({items:[report('msg_old',['old.py'],'msg_B','ses_child',50)],next:'older'});
 expect(await f.read()).toEqual({files:undefined,complete:true});expect(f.messages).toHaveBeenCalledTimes(1);
 f.messages.mockClear();f.messages.mockResolvedValue({items:[report('msg_repeat',['own.py'])],next:'same'});
 expect(await f.read()).toMatchObject({files:['own.py'],complete:false});
});
test('a service replacement cannot publish or commit a partial old report collection',async()=>{
 const f=fixture();let current=true;f.messages.mockImplementation(async()=>{current=false;return {items:[report('msg_changed',['own.py'])],next:undefined};});
 await expect(f.read(()=>current)).rejects.toThrow('superseded');
});

test('another task nested dispatch in a reused session is not walked',async()=>{
 const f=fixture();const foreign=message({id:'msg_foreignCall',type:'assistant',time:{created:130},content:[{type:'text',text:'<!-- oc-ui:reply-to=msg_B -->'},{type:'tool',id:'call_B',name:'subagent',state:{status:'completed',metadata:{sessionID:'ses_foreign'}}}]},'ses_child');
 f.pages.set('ses_child',[foreign,report('msg_A_only',['A.py'])]);
 expect(await f.read()).toEqual({files:['A.py'],complete:true});expect(f.getSession.mock.calls.map(c=>c[0])).toEqual(['ses_child']);
});
