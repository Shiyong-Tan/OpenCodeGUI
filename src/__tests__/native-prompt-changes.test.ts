import { readPromptFileClaims, partitionPromptFileClaims } from '../background/NativePromptChanges';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';

test('native ranges split at input boundaries and child changes remain with their original prompt',async()=>{
    const row=(id:string,type:string)=>message({id,type,time:{created:100},...(type==='assistant'?{content:[]}:{})},'ses_parent');
    const records=[row('msg_A','user'),row('msg_a','assistant'),row('msg_B','user'),row('msg_b','assistant'),row('msg_reportA','synthetic'),row('msg_finalA','assistant')];
    const owners=new Map([['msg_A','msg_A'],['msg_a','msg_A'],['msg_B','msg_B'],['msg_b','msg_B'],['msg_reportA','msg_A'],['msg_finalA','msg_A']]);
    const changedFiles=jest.fn(async(id:string,from:string)=>id==='ses_child'?['a.py','shared.py']:from==='msg_B'?['b.py','shared.py']:[]);
    const backend={transport:{connection:{directory:'D:/workspace'}},controls:{changedFiles},sessions:{getSession:async()=>({parentId:'ses_parent',location:{directory:'D:/workspace'}}),messages:async(id:string,input:any)=>({items:[message({id:input.order==='asc'?'msg_childInput':'msg_childIdle',type:input.order==='asc'?'user':'idle',time:{created:100},outcome:'succeeded'},id)]})}} as unknown as V2Backend;
    const result=await readPromptFileClaims(backend,'ses_parent',{records,owners,children:[{childId:'ses_child',rootId:'msg_A',ambiguous:false}]},p=>p);
    expect(changedFiles.mock.calls).toEqual([
        ['ses_parent','msg_A','msg_a'],['ses_parent','msg_B','msg_b'],['ses_parent','msg_reportA','msg_finalA'],['ses_child','msg_childInput','msg_childIdle']]);
    expect(result).toEqual([{rootId:'msg_A',files:['a.py','shared.py'],shared:['shared.py']},{rootId:'msg_B',files:['b.py','shared.py'],shared:['shared.py']}]);
});

test('shared files have no exclusive owner, and Windows casing cannot bypass the fence',()=>{
    const p=process.platform==='win32'?'Shared.py':'shared.py';
    expect(partitionPromptFileClaims(new Map([['msg_A',new Set([p,'a.py'])],['msg_B',new Set(['shared.py','b.py'])]])))
        .toEqual([{rootId:'msg_A',files:[p,'a.py'].sort(),shared:[p]},{rootId:'msg_B',files:['b.py','shared.py'],shared:['shared.py']}]);
});

test('child reuse without native attempt ranges fails closed before reading its full-session diff',async()=>{
    const changedFiles=jest.fn();const backend={controls:{changedFiles}} as unknown as V2Backend;
    await expect(readPromptFileClaims(backend,'ses_parent',{records:[],owners:new Map(),children:[
        {rootId:'msg_A',childId:'ses_child',ambiguous:false},{rootId:'msg_B',childId:'ses_child',ambiguous:false}]},p=>p)).rejects.toThrow('Reused child');
    expect(changedFiles).not.toHaveBeenCalled();
});
