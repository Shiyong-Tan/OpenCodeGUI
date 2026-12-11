import { readPromptFileClaims } from '../background/NativePromptChanges';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';

const write=(id:string,session:string,files:string[],time=100)=>message({id,type:'assistant',time:{created:time,completed:time+1},content:files.map((file,i)=>({type:'tool',id:'write_'+i,name:'write',state:{status:'completed',input:{filePath:file}}}))},session);

test('native diffs use inclusive user boundaries, never assistant/idle/notification records',async()=>{
    const row=(id:string,type:string)=>message({id,type,time:{created:100},...(type==='assistant'?{content:[]}:{})},'ses_parent');
    const records=[row('msg_A','user'),row('msg_a','assistant'),row('msg_B','user'),write('msg_b','ses_parent',['b.py','shared.py']),row('msg_reportA','synthetic'),row('msg_finalA','assistant')];
    const owners=new Map([['msg_A','msg_A'],['msg_a','msg_A'],['msg_B','msg_B'],['msg_b','msg_B'],['msg_reportA','msg_A'],['msg_finalA','msg_A']]);
    const users=new Set(['msg_A','msg_B','msg_childInput']);
    const changedFiles=jest.fn(async(id:string,from:string,to?:string)=>{
        if(!users.has(from)||to!==undefined&&!users.has(to))throw Error('InvalidRequestError: boundary is not a user message');
        return id==='ses_child'?['a.py','shared.py']:from==='msg_B'?['b.py','shared.py']:[];
    });
    const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'d:\\workspace\\'}}),messages:async(id:string,input:any)=>({items:input.order==='asc'
        ?[message({id:'msg_childInput',type:'user',time:{created:100}},id),write('msg_childWrite',id,['a.py','shared.py'])]
        :[message({id:'msg_childIdle',type:'idle',time:{created:100},outcome:'succeeded'},id)]})}} as unknown as V2Backend;
    const result=await readPromptFileClaims(backend,'ses_parent',{records,owners,children:[{childId:'ses_child',rootId:'msg_A',ambiguous:false,fresh:true}]},p=>p);
    expect(changedFiles.mock.calls).toEqual([
        ['ses_parent','msg_A'],['ses_parent','msg_B'],['ses_child','msg_childInput']]);
    expect(result).toEqual([{rootId:'msg_A',files:['a.py','shared.py'],shared:['shared.py']},{rootId:'msg_B',files:['b.py','shared.py'],shared:['shared.py']}]);
});

test('unproved child reuse cannot attach its entire historical file list to either prompt',async()=>{
 const changedFiles=jest.fn(async()=>['related.py']);
 const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}}),messages:async(id:string)=>({items:[message({id:'msg_child',type:'user',time:{created:100}},id)]})}} as unknown as V2Backend;
 expect(await readPromptFileClaims(backend,'ses_parent',{records:[],owners:new Map(),children:[{rootId:'msg_A',childId:'ses_child',ambiguous:false},{rootId:'msg_B',childId:'ses_child',ambiguous:true}]},p=>p)).toEqual([
 {rootId:'msg_A',files:[],shared:[],evidencePending:true},
 {rootId:'msg_B',files:[],shared:[],evidencePending:true}]);
 expect(changedFiles).not.toHaveBeenCalled();
});
test('an uncertain historical child does not suppress an independent proven prompt or acquire its exclusive files',async()=>{
 const row=message({id:'msg_current',type:'user',time:{created:100}},'ses_parent');
 const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles:async(id:string)=>id==='ses_old'?['old.py','overlap.py']:['current.py','overlap.py']},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}}),messages:async(id:string)=>({items:[message({id:'msg_child',type:'user',time:{created:10}},id),message({id:'msg_idle',type:'idle',time:{created:50},outcome:'succeeded'},id)]})}} as unknown as V2Backend;
 const result=await readPromptFileClaims(backend,'ses_parent',{records:[row,write('msg_current_write','ses_parent',['current.py','overlap.py'])],owners:new Map([['msg_current','msg_current'],['msg_current_write','msg_current']]),children:[{rootId:'msg_old',childId:'ses_old',ambiguous:true}]},p=>p);
 expect(result.find(r=>r.rootId==='msg_current')).toEqual({rootId:'msg_current',files:['current.py','overlap.py'],shared:[]});
});

test('all uncertain child ranges are retained when one root has several children',async()=>{
 const user=message({id:'msg_B',type:'user',time:{created:100}},'ses_parent');
 const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles:async()=>['shared.py']},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}}),messages:async(id:string)=>({items:[message({id:'msg_'+id,type:'user',time:{created:id==='ses_overlap'?110:1}},id),...(id==='ses_overlap'?[write('msg_unknown_write',id,['shared.py'],120)]:[]),message({id:'msg_end_'+id,type:'idle',time:{created:id==='ses_overlap'?200:50},outcome:'succeeded'},id)]})}} as unknown as V2Backend;
 const claims=await readPromptFileClaims(backend,'ses_parent',{records:[user,write('msg_B_write','ses_parent',['shared.py'],120)],owners:new Map([['msg_B','msg_B'],['msg_B_write','msg_B']]),children:[{rootId:'msg_A',childId:'ses_overlap',ambiguous:true},{rootId:'msg_A',childId:'ses_old',ambiguous:true}]},p=>p);
 expect(claims.find(c=>c.rootId==='msg_B')?.shared).toEqual(['shared.py']);
});
