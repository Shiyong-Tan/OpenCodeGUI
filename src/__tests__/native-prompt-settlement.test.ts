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
    client.backgroundReader.changeProof=()=>({records:[record('msg_A','user'),record('msg_anchorA','assistant')],owners:new Map([['msg_A','msg_A'],['msg_anchorA','msg_A']]),children:[]});
    client.gitUndoAvailable=true;client.isSessionUndoEnabled=()=>true;
    client.buildValidatedAuthoritativeChangeSpecs=jest.fn(async(_s:string,_r:string,files:string[])=>files.map(path=>({type:'update',path})));
    const commitPromptChanges=jest.fn(async()=>({commitHash:'head-A',baseCommit:'base-A',touchedFiles:['a.py']}));
    client.gitUndo={commitPromptChanges,hasPendingPromptChanges:async()=>false,mergePromptFileConflicts:jest.fn(async()=>[])};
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
        expect(await f.client.settleNativePromptChanges(f.scope,'msg_finalA')).toBeUndefined();expect(f.commitPromptChanges).not.toHaveBeenCalled();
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
