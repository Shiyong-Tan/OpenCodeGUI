import { readPromptFileClaims, partitionPromptFileClaims } from '../background/NativePromptChanges';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';

test('native diffs use inclusive user boundaries, never assistant/idle/notification records',async()=>{
    const row=(id:string,type:string)=>message({id,type,time:{created:100},...(type==='assistant'?{content:[]}:{})},'ses_parent');
    const records=[row('msg_A','user'),row('msg_a','assistant'),row('msg_B','user'),row('msg_b','assistant'),row('msg_reportA','synthetic'),row('msg_finalA','assistant')];
    const owners=new Map([['msg_A','msg_A'],['msg_a','msg_A'],['msg_B','msg_B'],['msg_b','msg_B'],['msg_reportA','msg_A'],['msg_finalA','msg_A']]);
    const users=new Set(['msg_A','msg_B','msg_childInput','msg_childLast']);
    const changedFiles=jest.fn(async(id:string,from:string,to?:string)=>{
        if(!users.has(from)||to!==undefined&&!users.has(to))throw Error('InvalidRequestError: boundary is not a user message');
        return id==='ses_child'?['a.py','shared.py']:from==='msg_B'?['b.py','shared.py']:[];
    });
    const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'d:\\workspace\\'}}),messages:async(id:string,input:any)=>({items:input.order==='asc'
        ?[message({id:'msg_childInput',type:'user',time:{created:100}},id)]
        :[message({id:'msg_childIdle',type:'idle',time:{created:100},outcome:'succeeded'},id),message({id:'msg_childLast',type:'user',time:{created:100}},id)]})}} as unknown as V2Backend;
    const result=await readPromptFileClaims(backend,'ses_parent',{records,owners,children:[{childId:'ses_child',rootId:'msg_A',ambiguous:false}]},p=>p);
    expect(changedFiles.mock.calls).toEqual([
        ['ses_parent','msg_A'],['ses_parent','msg_B'],['ses_child','msg_childInput','msg_childLast']]);
    expect(result).toEqual([{rootId:'msg_A',files:['a.py','shared.py'],shared:['shared.py']},{rootId:'msg_B',files:['b.py','shared.py'],shared:['shared.py']}]);
});

test('shared files have no exclusive owner, and Windows casing cannot bypass the fence',()=>{
    const p=process.platform==='win32'?'Shared.py':'shared.py';
    expect(partitionPromptFileClaims(new Map([['msg_A',new Set([p,'a.py'])],['msg_B',new Set(['shared.py','b.py'])]])))
        .toEqual([{rootId:'msg_A',files:[p,'a.py'].sort(),shared:[p]},{rootId:'msg_B',files:['b.py','shared.py'],shared:['shared.py']}]);
});

test('child reuse keeps related files visible but excludes them from exclusive ownership',async()=>{
 const changedFiles=jest.fn(async()=>['related.py']);
 const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}}),messages:async(id:string)=>({items:[message({id:'msg_child',type:'user',time:{created:100}},id)]})}} as unknown as V2Backend;
 expect(await readPromptFileClaims(backend,'ses_parent',{records:[],owners:new Map(),children:[{rootId:'msg_A',childId:'ses_child',ambiguous:false},{rootId:'msg_B',childId:'ses_child',ambiguous:true}]},p=>p)).toEqual([
 {rootId:'msg_A',files:['related.py'],shared:['related.py'],unverified:['related.py']},
 {rootId:'msg_B',files:['related.py'],shared:['related.py'],unverified:['related.py']}]);
 expect(changedFiles).toHaveBeenCalledTimes(1);
});
test('an uncertain historical child does not suppress an independent proven prompt or acquire its exclusive files',async()=>{
 const row=message({id:'msg_current',type:'user',time:{created:100}},'ses_parent');
 const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles:async(id:string)=>id==='ses_old'?['old.py','overlap.py']:['current.py','overlap.py']},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}}),messages:async(id:string)=>({items:[message({id:'msg_child',type:'user',time:{created:100}},id)]})}} as unknown as V2Backend;
 const result=await readPromptFileClaims(backend,'ses_parent',{records:[row],owners:new Map([['msg_current','msg_current']]),children:[{rootId:'msg_old',childId:'ses_old',ambiguous:true}]},p=>p);
 expect(result.find(r=>r.rootId==='msg_current')).toEqual({rootId:'msg_current',files:['current.py','overlap.py'],shared:['overlap.py']});
});
