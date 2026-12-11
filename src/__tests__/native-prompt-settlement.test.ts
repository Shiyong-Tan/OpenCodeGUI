jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_k:string,d:unknown)=>d})},window:{createOutputChannel:()=>({appendLine:()=>{},dispose:()=>{}})}}),{virtual:true});
import { OpenCodeClient } from '../OpenCodeClient';
import { message } from '../transport/protocol/V2Codec';

function fixture(){
    const client=new OpenCodeClient() as any,root='D:/workspace';client.workspaceRoot=root;
    const scope={sessionId:'ses_parent',rootId:'msg_A',anchorId:'msg_anchorA'};
    const record=(id:string,type:string)=>message({id,type,time:{created:100},content:[]},scope.sessionId);
    const active=jest.fn(async():Promise<Record<string,string>>=>({}));
    const backend={transport:{connection:{directory:root}},controls:{active,changedFiles:jest.fn(async()=>['a.py'])},sessions:{getSession:jest.fn(async()=>({location:{directory:root}}))}};
    client.protocolBinding={native:backend,isCurrent:()=>true};
    client.readBackgroundRounds=jest.fn(async()=>[]);
    client.backgroundReader.changeProof=()=>({records:[record('msg_A','user'),record('msg_anchorA','assistant'),record('msg_finalA','assistant')],owners:new Map([['msg_A','msg_A'],['msg_anchorA','msg_A'],['msg_finalA','msg_A']]),children:[]});
    client.gitUndoAvailable=true;client.isSessionUndoEnabled=()=>true;
    client.buildValidatedAuthoritativeChangeSpecs=jest.fn(async(_s:string,_r:string,files:string[])=>files.map(path=>({type:'update',path})));
    const commitPromptChanges=jest.fn(async()=>({commitHash:'head-A',baseCommit:'base-A',touchedFiles:['a.py']}));
    client.gitUndo={markPromptChangesPending:jest.fn(async()=>{}),commitPromptChanges,hasPendingPromptChanges:async()=>false,mergePromptFileConflicts:jest.fn(async()=>[])};
    return {client,backend,scope,commitPromptChanges,active};
}

test('a background result commits to explicit A identities without borrowing or clearing B state',async()=>{
    const f=fixture();const b={pendingUserLocalKey:'msg_B'};f.client.turnStateBySession.set('ses_other',b);
    const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
    expect(result).toMatchObject({files:['a.py'],shared:[],commitHead:'head-A',commitBase:'base-A'});
    expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'a.py'}],[],['msg_finalA']);
    expect(f.client.turnStateBySession.get('ses_other')).toBe(b);
});

test('any writer in the workspace defers snapshots, and a new writer after provenance reads prevents commit',async()=>{
    for(const calls of [0,1]){
        const f=fixture();f.active.mockImplementation(async():Promise<Record<string,string>>=>f.active.mock.calls.length>calls?{ses_writer:'running'}:{});
        const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');if(calls===0)expect(result).toMatchObject({files:['a.py'],shared:[],settlementPending:true});else expect(result).toBeUndefined();expect(f.commitPromptChanges).not.toHaveBeenCalled();
    }
});

test('foreground-only turns with no deferred marker are never retrospectively re-committed',async()=>{
    const f=fixture();expect(await f.client.settleNativePromptChanges(f.scope)).toEqual({files:[],shared:[]});
    expect(f.commitPromptChanges).not.toHaveBeenCalled();expect(f.backend.controls.changedFiles).not.toHaveBeenCalled();
});

test('service rebind during native provenance read cannot publish or commit old observations',async()=>{
    const f=fixture();f.backend.controls.changedFiles.mockImplementation(async()=>{f.client.protocolBinding={native:f.backend,isCurrent:()=>true};return ['a.py'];});
    expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toBeUndefined();expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('overlap fences survive the other prompt leaving the monitor before this prompt settles',async()=>{
    const f=fixture();f.client.gitUndo.mergePromptFileConflicts.mockResolvedValue(['a.py']);
    expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],shared:['a.py']});
    expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[],['a.py'],['msg_finalA']);
});

test('a read-only file preview is published before Git settlement and survives a commit failure',async()=>{
 const f=fixture(),preview=jest.fn(async()=>{expect(f.client.gitUndo.markPromptChangesPending).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA');return true;});f.commitPromptChanges.mockRejectedValue(Error('git unavailable'));
 await expect(f.client.settleNativePromptChanges(f.scope,'msg_finalA',preview)).rejects.toThrow('git unavailable');
 expect(preview).toHaveBeenCalledWith(expect.objectContaining({files:['a.py'],shared:[],settlementPending:true}));
 expect(preview.mock.invocationCallOrder[0]).toBeLessThan(f.commitPromptChanges.mock.invocationCallOrder[0]);
});
test('retiring a message during file discovery prevents later Git settlement',async()=>{
 const f=fixture();expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA',async()=>false)).toBeUndefined();expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('unverified reused-child files never reach the exclusive commit specifications',async()=>{
 const f=fixture(),row=message({id:'msg_A',type:'user',time:{created:100}},'ses_parent');
 f.client.backgroundReader.changeProof=()=>({records:[row],owners:new Map([['msg_A','msg_A'],['msg_anchorA','msg_A'],['msg_finalA','msg_A']]),children:[{childId:'ses_reused',rootId:'msg_A',ambiguous:true}]});
 f.backend.sessions.getSession.mockResolvedValue({parentId:'ses_parent',location:{directory:'D:/workspace'}} as any);
 (f.backend.sessions as any).messages=async(id:string)=>({items:[message({id:'msg_child',type:'user',time:{created:100}},id)]});
 const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');expect(result).toMatchObject({files:['a.py'],evidencePending:true,shared:[],settlementPending:true});
 expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('settlement after reload re-proves the original prompt without requiring another final publication',async()=>{
 const f=fixture(),proof=f.client.backgroundReader.changeProof();let loaded=false;
 f.client.backgroundReader.changeProof=()=>loaded?proof:undefined;
 f.client.readBackgroundRounds=jest.fn(async()=>{loaded=true;return [];});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({commitHead:'head-A'});
 expect(f.client.readBackgroundRounds).toHaveBeenCalledWith([f.scope],new Map([['msg_anchorA','msg_A']]));
});
test('a foreign reply cannot borrow a valid root for file settlement or Undo',async()=>{
 const f=fixture();f.client.readBackgroundRounds=jest.fn(async()=>[]);
 await expect(f.client.settleNativePromptChanges(f.scope,'msg_B_reply')).rejects.toThrow('ownership proof');
 expect(f.commitPromptChanges).not.toHaveBeenCalled();
});

test('each deferred settlement refreshes conflicts even when the old proof still owns the reply',async()=>{
 const f=fixture();f.client.isSessionUndoEnabled=()=>false;
 await f.client.settleNativePromptChanges(f.scope,'msg_finalA');await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
 expect(f.client.readBackgroundRounds).toHaveBeenCalledTimes(2);
});

test('a declared reply can bind its UI alias while model-only file claims remain excluded from Undo',async()=>{
 const f=fixture(),proof=f.client.backgroundReader.changeProof();
 proof.owners.delete('msg_finalA');
 const report={version:1,sessionId:'ses_parent',taskId:'msg_A',added:['candidate.py'],modified:[],deleted:[]};
 const candidate=message({id:'msg_finalA',type:'assistant',time:{created:120,completed:130},snapshot:{files:['candidate.py']},content:[]},'ses_parent');
 f.client.backgroundReader.changeProof=()=>({...proof,records:[...proof.records.filter((r:any)=>r.id!=='msg_finalA'),candidate],taskIds:new Set(['msg_A']),declaredOwners:new Map([['msg_finalA','msg_A']]),reports:[{report,messageId:'msg_finalA',at:130}]});
 const result=await f.client.settleNativePromptChanges(f.scope,'msg_finalA');
 expect(result).toMatchObject({files:['a.py','candidate.py'],shared:[],unverified:['candidate.py']});
 expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'a.py'}],['candidate.py'],['msg_finalA']);
});

test('declared display anchors do not prevent native file evidence from settling, and foreign anchors still fail',async()=>{
 const f=fixture(),proof=f.client.backgroundReader.changeProof();proof.owners.delete('msg_anchorA');
 f.client.backgroundReader.changeProof=()=>({...proof,taskIds:new Set(['msg_A']),declaredOwners:new Map([['msg_anchorA','msg_A']])});
 expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toMatchObject({files:['a.py'],shared:[],commitHead:'head-A'});
 expect(f.commitPromptChanges).toHaveBeenCalledWith('ses_parent','msg_A','msg_anchorA',[{type:'update',path:'a.py'}],[],['msg_finalA']);
 f.client.backgroundReader.changeProof=()=>({...proof,taskIds:new Set(['msg_A']),declaredOwners:new Map([['msg_anchorA','msg_B']])});
 await expect(f.client.settleNativePromptChanges(f.scope,'msg_finalA')).rejects.toThrow('ownership proof');
});
