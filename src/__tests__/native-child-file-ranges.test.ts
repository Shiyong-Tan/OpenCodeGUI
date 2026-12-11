import {declaredChildFileTask,childFileInputs,nativeFileTurns,readChildFileRecords,type ChildFileInvocation} from '../background/NativeChildFileRanges';
import {readPromptFileClaims} from '../background/NativePromptChanges';
import {message} from '../transport/protocol/V2Codec';
import {BackendOperationError} from '../transport/protocol/BackendContract';
import type {V2Backend} from '../transport/protocol/V2Backend';
const row=(id:string,kind:string,time:number,session='ses_child')=>message({id,type:kind,time:{created:time},...(kind==='idle'?{outcome:'succeeded'}:{}),...(kind==='assistant'?{content:[]}: {})},session);
const calls:ChildFileInvocation[]=[
    {childId:'ses_child',rootId:'msg_A',ambiguous:false,fresh:true,startedAt:10,completedAt:20},
    {childId:'ses_child',rootId:'msg_B',ambiguous:false,fresh:false,startedAt:100,completedAt:110},
];
const records=[row('msg_childA','user',15),row('msg_idleA','idle',40),row('msg_childB','user',105),row('msg_idleB','idle',140)];
function backend(rows=records){
    const changedFiles=jest.fn(async(_id:string,from:string)=>from==='msg_childA'?['shared.py','old.py']:['shared.py','new.py']);
    const mutations=rows.flatMap(r=>r.kind==='user'?[r,message({id:r.id+'_write',type:'assistant',time:{created:r.createdAt+1,completed:r.createdAt+2},content:(r.id==='msg_childA'?['shared.py','old.py']:['shared.py','new.py']).map((file,i)=>({type:'tool',id:'call_'+i,name:'write',state:{status:'completed',input:{filePath:file}}}))},r.sessionId)]:[r]);
    const messages=jest.fn(async(_id:string,_input?:unknown)=>({items:mutations}));
    return {changedFiles,messages,value:{transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles},sessions:{messages,getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}})}} as unknown as V2Backend};
}
test('a reused child with two completed turns yields separate files, and sequential edits to one path are not a conflict',async()=>{
    const b=backend();
    expect(await readPromptFileClaims(b.value,'ses_parent',{records:[],owners:new Map(),children:calls},p=>p)).toEqual([
        {rootId:'msg_A',files:['old.py','shared.py'],shared:[],supersededFiles:['shared.py']},
        {rootId:'msg_B',files:['new.py','shared.py'],shared:[],predecessors:{'shared.py':[{rootId:'msg_A',before:105}]}},
    ]);
    expect(b.changedFiles).not.toHaveBeenCalled();
});
test('follow-ups in the same native busy period retain shared files instead of granting either prompt exclusive Undo',async()=>{
    const b=backend([records[0],records[2],records[3]]);
    const result=await readPromptFileClaims(b.value,'ses_parent',{records:[],owners:new Map(),children:calls},p=>p);
    expect(result).toEqual(['msg_A','msg_B'].map(rootId=>({rootId,files:[],shared:[]})));
    expect(b.changedFiles).not.toHaveBeenCalled();
});
test('missing times, extra/direct child inputs, incomplete origins and overlapping call windows never guess an input owner',()=>{
    expect(childFileInputs(records,calls)).toEqual(new Map([['msg_childA','msg_A'],['msg_childB','msg_B']]));
    expect(childFileInputs(records,calls.map(c=>({...c,startedAt:undefined})))).toBeUndefined();
    expect(childFileInputs([...records,row('msg_external','user',120)],calls)).toBeUndefined();
    expect(childFileInputs(records,calls.map(c=>({...c,fresh:false})))).toBeUndefined();
    expect(childFileInputs(records,calls.map(c=>({...c,startedAt:0,completedAt:200})))).toBeUndefined();
});
test('unmatched later inputs keep their suffix pending without discarding proven earlier mutations',async()=>{
    const b=backend([...records,row('msg_external','user',200)]);
    const result=await readPromptFileClaims(b.value,'ses_parent',{records:[],owners:new Map(),children:calls},p=>p);
    expect(result.find(c=>c.rootId==='msg_A')).toMatchObject({files:['old.py','shared.py'],evidencePending:true});
    expect(result.find(c=>c.rootId==='msg_B')).toMatchObject({files:['new.py','shared.py'],evidencePending:true});
    expect(b.changedFiles).not.toHaveBeenCalled();
});
test('a fresh single-input child needs no inferred timestamps; a reused one does',()=>{
    expect(childFileInputs([records[0]],[{...calls[0],startedAt:undefined,completedAt:undefined}])?.get('msg_childA')).toBe('msg_A');
    expect(childFileInputs([records[0]],[{...calls[0],fresh:false,startedAt:200,completedAt:210}])).toBeUndefined();
});
test('turn boundaries are per idle marker, with the documented next-user fallback for older records',()=>{
    expect(nativeFileTurns(records).map(t=>[t.start,t.end])).toEqual([[15,40],[105,140]]);
    expect(nativeFileTurns([records[0],records[2]]).map(t=>[t.start,t.end])).toEqual([[15,105],[105,Infinity]]);
});
test('child paging shrinks oversized pages and rejects repeated message/cursor identities',async()=>{
    const b=backend();let requests=0;
    b.messages.mockImplementation(async()=>{if(++requests===1)throw new BackendOperationError('invalid_response','V2 response bound');return {items:records};});
    expect(await readChildFileRecords(b.value,'ses_child')).toEqual(records.map(r=>({...r,native:{},tools:[]})));
    expect(b.messages.mock.calls.map(args=>(args as unknown as [string,{limit:number}])[1].limit)).toEqual([8,4]);
    b.messages.mockImplementation(async()=>({items:[records[0]],next:'same'} as never));
    await expect(readChildFileRecords(b.value,'ses_child')).rejects.toThrow('identity or bound');
});
test('overlapping root turns still fence shared paths, including Windows case variants',async()=>{
    const b=backend();b.changedFiles.mockImplementation(async(_id,from)=>[from==='msg_A'?'Shared.py':'shared.py']);
    const tool=(id:string,file:string,start:number,end:number)=>message({id,type:'assistant',time:{created:start,completed:end},content:[{type:'tool',id:'call_'+id,name:'write',state:{status:'completed',input:{filePath:file}}}]},'ses_parent');
    const parent=[row('msg_A','user',10,'ses_parent'),tool('msg_writeA','Shared.py',11,29),row('msg_B','user',20,'ses_parent'),tool('msg_writeB','shared.py',21,28),row('msg_idle','idle',30,'ses_parent')];
    const result=await readPromptFileClaims(b.value,'ses_parent',{records:parent,owners:new Map([['msg_A','msg_A'],['msg_writeA','msg_A'],['msg_B','msg_B'],['msg_writeB','msg_B']]),children:[]},p=>p);
    if(process.platform==='win32')expect(result.map(c=>c.shared)).toEqual([['Shared.py'],['shared.py']]);
});

const task={version:1 as const,sessionId:'ses_parent',taskId:'msg_B'};
const internal=(value=task)=>'<oc-ui-internal>\n'+JSON.stringify(value)+'\n</oc-ui-internal>\nContinue';
const followup=()=>message({id:'msg_followup',type:'assistant',time:{created:100},content:[{type:'tool',id:'call_followup',name:'subagent',state:{status:'completed',input:{sessionID:'ses_child',prompt:internal()},metadata:{sessionID:'ses_child'}}}]},'ses_parent').tools[0];
test('declared follow-up plus matching child admission resolves the file-only declaration fence',async()=>{
    const tool=followup(),declaredTask=declaredChildFileTask(tool,'ses_parent','msg_B','ses_child');expect(declaredTask).toEqual(task);
    const received={...records[2],native:{text:internal()}};
    const b=backend([records[0],records[1],received,records[3]]);
    const childRecords=await readChildFileRecords(b.value,'ses_child');
    expect(childRecords.find(r=>r.id===received.id)?.native).toEqual({metadata:{ocUiTask:task}});
    const admittedCalls=[calls[0],{...calls[1],ambiguous:true,declaredTask}];
    expect(childFileInputs(childRecords,admittedCalls)).toEqual(new Map([['msg_childA','msg_A'],['msg_childB','msg_B']]));
    const result=await readPromptFileClaims(b.value,'ses_parent',{records:[],owners:new Map(),children:admittedCalls},p=>p);
    expect(result.find(r=>r.rootId==='msg_B')).toMatchObject({files:['new.py','shared.py'],shared:[]});
    expect(result.some(r=>r.evidencePending||r.unverified?.length)).toBe(false);
});
test('missing, conflicting or foreign child task declarations cannot lift the fence',()=>{
    const declaredTask=task,admittedCalls=[calls[0],{...calls[1],ambiguous:true,declaredTask}];
    for(const admitted of [undefined,{...task,taskId:'msg_A'},{...task,sessionId:'ses_other'}]){
        const rows=records.map(r=>r.id==='msg_childB'?{...r,native:admitted?{metadata:{ocUiTask:admitted}}:{}}:r);
        expect(childFileInputs(rows,admittedCalls)).toBeUndefined();
    }
    expect(childFileInputs(records,[calls[0],{...calls[1],ambiguous:true}])).toBeUndefined();
    const rows=records.map(r=>r.id==='msg_childB'?{...r,native:{metadata:{ocUiTask:task}}}:r);
    expect(childFileInputs(rows,[calls[0],{...admittedCalls[1],startedAt:200,completedAt:210}])).toBeUndefined();
});
test('failed, foreign or mismatched native follow-ups cannot supply declaration proof',()=>{
    const tool=followup();
    expect(declaredChildFileTask({...tool,status:'error'},'ses_parent','msg_B','ses_child')).toBeUndefined();
    expect(declaredChildFileTask(tool,'ses_other','msg_B','ses_child')).toBeUndefined();
    expect(declaredChildFileTask(tool,'ses_parent','msg_A','ses_child')).toBeUndefined();
    expect(declaredChildFileTask(tool,'ses_parent','msg_B','ses_other')).toBeUndefined();
});

test.each(['read-only','same-file','different-file','crossing'])('proven mutation prefix survives an unverified follow-up: %s',async(kind)=>{
 const patch=(id:string,file:string,start:number,end:number)=>message({id,type:'assistant',time:{created:start,completed:end},content:[{type:'tool',id:'call_'+id,name:'patch',state:{status:'completed',metadata:{files:[{filePath:file,type:'add'}]}}}]},'ses_child');
 const prefix=[records[0],records[1],records[2],patch('msg_patch','report.md',106,kind==='crossing'?151:149),row('msg_unknown','user',150),row('msg_idleEnd','idle',180)];
 const b=backend([]);b.messages.mockResolvedValue({items:kind==='same-file'||kind==='different-file'?[...prefix.slice(0,-1),patch('msg_later',kind==='same-file'?'report.md':'other.md',155,160),prefix.at(-1)!]:prefix});
 const result=await readPromptFileClaims(b.value,'ses_parent',{records:[],owners:new Map(),children:[...calls,{childId:'ses_child',rootId:'msg_B',ambiguous:true,fresh:false,startedAt:145,completedAt:146}]},p=>p);
 const own=result.find(c=>c.rootId==='msg_B')!;
 if(kind==='crossing')expect(own.files).toEqual([]);
 else {expect(own.files).toEqual(['report.md']);expect(own.shared).toEqual(kind==='same-file'?['report.md']:[]);}
 expect(own.evidencePending).toBe(true);
});
