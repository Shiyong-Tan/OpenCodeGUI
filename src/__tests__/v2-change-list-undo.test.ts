jest.mock('vscode', () => ({
    workspace: {
        workspaceFolders: [{ uri: { fsPath: 'D:\\0.Code\\OpenCodeGUI' } }],
        getConfiguration: () => ({
            get: (_key: string, defaultValue: unknown) => defaultValue,
        }),
        findFiles: jest.fn().mockResolvedValue([]),
    },
    window: {
        createOutputChannel: () => ({
            appendLine: () => undefined,
            append: () => undefined,
            clear: () => undefined,
            show: () => undefined,
            hide: () => undefined,
            dispose: () => undefined,
        }),
    },
}), { virtual: true });

import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { OpenCodeClient } from '../OpenCodeClient';
import { GitUndoEngine } from '../undo/GitUndoEngine';
import * as gitRunner from '../undo/GitRunner';
import { V2Backend } from '../transport/protocol/V2Backend';
import { V2Transport } from '../transport/protocol/V2Transport';
import {readPromptFileClaims} from '../background/NativePromptChanges';
import {message as nativeMessage} from '../transport/protocol/V2Codec';

test('a sequential reused-child file is independently reversible only with a prior timely checkpoint',async()=>{
    const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
    const root=await fs.promises.mkdtemp(path.join(parent,'sequential-child-'));
    const file=path.join(root,'viewer.py');await fs.promises.writeFile(file,'original\n');
    cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
    cp.execFileSync('git',['add','viewer.py'],{cwd:root,windowsHide:true});
    const userIndex=await fs.promises.readFile(path.join(root,'.git','index'));
    const engine=new GitUndoEngine(root,()=>undefined);(engine as any).capabilities={gitAvailable:true};
    expect((await engine.ensureBaselineReady('ses_reused','initial')).ok).toBe(true);
    await fs.promises.writeFile(file,'colour update\n');
    await engine.commitPromptChanges('ses_reused','msg_A','msg_anchorA',[{type:'update',path:'viewer.py'}],[]);
    const start=Date.now()+1000;
    const row=(id:string,type:string,created:number)=>nativeMessage({id,type,time:{created},...(type==='idle'?{outcome:'succeeded'}:{})},'ses_child');
    const mutation=(id:string,at:number)=>nativeMessage({id,type:'assistant',time:{created:at,completed:at+1},content:[{type:'tool',id:'call_'+id,name:'write',state:{status:'completed',input:{filePath:'viewer.py'}}}]},'ses_child');
    const backend={transport:{connection:{directory:root}},controls:{changedFiles:async()=>['viewer.py']},sessions:{
        getSession:async()=>({parentId:'ses_reused',location:{directory:root}}),
        messages:async()=>({items:[row('msg_inputA','user',start-500),mutation('msg_writeA',start-490),row('msg_idleA','idle',start-400),row('msg_inputB','user',start+1),mutation('msg_writeB',start+10),row('msg_idleB','idle',start+100)]}),
    }} as unknown as V2Backend;
    const claims=await readPromptFileClaims(backend,'ses_reused',{records:[],owners:new Map(),children:[
        {childId:'ses_child',rootId:'msg_A',fresh:true,ambiguous:false,startedAt:start-501,completedAt:start-499},
        {childId:'ses_child',rootId:'msg_B',fresh:false,ambiguous:false,startedAt:start,completedAt:start+2},
    ]},files=>files);
    expect(await engine.mergePromptFileConflicts('ses_reused','msg_B',claims)).toEqual([]);
    await fs.promises.writeFile(file,'colour and acceleration\n');
    await engine.commitPromptChanges('ses_reused','msg_B','msg_anchorB',[{type:'update',path:'viewer.py'}],[]);
    const undone=await engine.undoFromMessage('ses_reused','msg_B',['msg_B','msg_anchorB']);
    expect(undone.applied).toBe(true);expect(await fs.promises.readFile(file,'utf8')).toBe('colour update\n');
    expect((await engine.restoreAll('ses_reused',undone.restoreCommit!,undone.fileSet!,undone.undoTargetCommit!)).applied).toBe(true);
    expect(await fs.promises.readFile(file,'utf8')).toBe('colour and acceleration\n');
    // A late old settlement must not capture B's current contents.
    expect(await engine.mergePromptFileConflicts('ses_reused','msg_A',claims)).toEqual(['viewer.py']);
    expect(await engine.undoFromMessage('ses_reused','msg_A',['msg_A'],true)).toMatchObject({applied:false,reason:'shared-prompt-file-ownership'});
    expect(await engine.mergePromptFileConflicts('ses_reused','msg_unknown',[{rootId:'msg_unknown',shared:[],predecessors:{'viewer.py':[{rootId:'msg_notCheckpointed',before:start}]}}])).toEqual(['viewer.py']);
    expect(await fs.promises.readFile(path.join(root,'.git','index'))).toEqual(userIndex);
});

test('out-of-order background commits support selective Undo/Restore without touching another prompt or user Git index',async()=>{
    const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
    const root=await fs.promises.mkdtemp(path.join(parent,'git-out-of-order-'));
    const write=(file:string,text:string)=>fs.promises.writeFile(path.join(root,file),text);
    await write('a.txt','a0\n');await write('b.txt','b0\n');
    cp.execFileSync('git',['init'],{cwd:root,windowsHide:true});
    cp.execFileSync('git',['add','a.txt','b.txt'],{cwd:root,windowsHide:true});
    const userIndex=await fs.promises.readFile(path.join(root,'.git','index'));
    const engine=new GitUndoEngine(root,()=>undefined);(engine as any).capabilities={gitAvailable:true};
    expect((await engine.ensureBaselineReady('ses_order','initial')).ok).toBe(true);
    await engine.markPromptChangesPending('ses_order','msg_A','msg_anchorA');
    expect(await engine.undoFromMessage('ses_order','msg_A',['msg_A'])).toMatchObject({applied:false,reason:'background-prompt-changes-pending'});
    await write('a.txt','a1\n');await write('b.txt','b1\n');
    await engine.commitPromptChanges('ses_order','msg_B','msg_anchorB',[{type:'update',path:'b.txt'}],[]);
    await engine.commitPromptChanges('ses_order','msg_A','msg_anchorA',[{type:'update',path:'a.txt'}],[]);
    const undoB=await engine.undoFromMessage('ses_order','msg_B',['msg_B','msg_anchorB']);
    expect(undoB.applied).toBe(true);expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a1\n');
    expect(await fs.promises.readFile(path.join(root,'b.txt'),'utf8')).toBe('b0\n');
    const undoA=await engine.undoFromMessage('ses_order','msg_A',['msg_A','msg_anchorA']);expect(undoA.applied).toBe(true);
    expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a0\n');
    expect((await engine.restoreAll('ses_order',undoB.restoreCommit!,undoB.fileSet!,undoB.undoTargetCommit!)).applied).toBe(true);
    expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a0\n');expect(await fs.promises.readFile(path.join(root,'b.txt'),'utf8')).toBe('b1\n');
    expect((await engine.restoreAll('ses_order',undoA.restoreCommit!,undoA.fileSet!,undoA.undoTargetCommit!)).applied).toBe(true);
    expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a1\n');
    const both=await engine.undoFromMessage('ses_order','msg_A',['msg_A','msg_anchorA','msg_B','msg_anchorB']);expect(both.applied).toBe(true);
    expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a0\n');expect(await fs.promises.readFile(path.join(root,'b.txt'),'utf8')).toBe('b0\n');
    expect(await fs.promises.readFile(path.join(root,'.git','index'))).toEqual(userIndex);
    await engine.commitPromptChanges('ses_order','msg_shared','msg_sharedReply',[],['a.txt']);
    expect(await engine.undoFromMessage('ses_order','msg_shared',['msg_shared'],true)).toMatchObject({applied:false,reason:'shared-prompt-file-ownership'});
    await engine.commitPromptChanges('ses_order','msg_shared','msg_sharedReply',[],['b.txt']);
    expect((await engine.undoFromMessage('ses_order','msg_sharedReply',['msg_sharedReply'],true)).conflicts.map(c=>c.path).sort()).toEqual(['a.txt','b.txt']);
    await engine.mergePromptFileConflicts('ses_order','msg_shared',[{rootId:'msg_shared',shared:['a.txt']},{rootId:'msg_peer',shared:['a.txt']}]);
    const reloaded=new GitUndoEngine(root,()=>undefined);(reloaded as any).capabilities={gitAvailable:true};
    const persistedShared=await reloaded.mergePromptFileConflicts('ses_order','msg_peer',[]);expect(persistedShared).toEqual(['a.txt']);
    await reloaded.commitPromptChanges('ses_order','msg_peer','msg_peerReply',[],persistedShared);
    expect(await reloaded.undoFromMessage('ses_order','msg_peerReply',['msg_peerReply'],true)).toMatchObject({applied:false,reason:'shared-prompt-file-ownership'});
});

test('shared prompt files remain fenced across reload, including forced Undo and Restore',async()=>{
    const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
    const root=await fs.promises.mkdtemp(path.join(parent,'shared-undo-'));
    const write=(file:string,text:string)=>fs.promises.writeFile(path.join(root,file),text);
    await write('a.txt','a0');await write('shared.txt','s0');await write('unrelated.txt','user');
    cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
    cp.execFileSync('git',['add','.'],{cwd:root,windowsHide:true});
    const index=await fs.promises.readFile(path.join(root,'.git','index'));
    const create=()=>{const engine=new GitUndoEngine(root,()=>undefined);(engine as any).capabilities={gitAvailable:true};return engine;};
    let engine=create();expect((await engine.ensureBaselineReady('ses_shared','start')).ok).toBe(true);
    await write('a.txt','a1');await write('shared.txt','combined A+B');
    const result=await engine.commitPromptChanges('ses_shared','msg_A','msg_anchorA',[{type:'update',path:'a.txt'}],['shared.txt']);
    engine=create();
    for(const force of [false,true])expect(await engine.undoFromMessage('ses_shared','msg_A',['msg_A','msg_anchorA'],force))
        .toMatchObject({applied:false,reason:'shared-prompt-file-ownership'});
    expect((await engine.forceRestore('ses_shared',result.commitHash!,['shared.txt'])).applied).toBe(false);
    expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a1');
    expect(await fs.promises.readFile(path.join(root,'shared.txt'),'utf8')).toBe('combined A+B');
    expect(await fs.promises.readFile(path.join(root,'unrelated.txt'),'utf8')).toBe('user');
    expect(await fs.promises.readFile(path.join(root,'.git','index'))).toEqual(index);
});

test('settlement retains the initial prompt commit when more files arrive after early final',async()=>{
    const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
    const root=await fs.promises.mkdtemp(path.join(parent,'git-partial-'));
    const write=(file:string,text:string)=>fs.promises.writeFile(path.join(root,file),text);
    await write('initial.txt','old\n');await write('late.txt','old\n');
    cp.execFileSync('git',['init'],{cwd:root,windowsHide:true});cp.execFileSync('git',['add','initial.txt','late.txt'],{cwd:root,windowsHide:true});
    const engine=new GitUndoEngine(root,()=>undefined);(engine as any).capabilities={gitAvailable:true};
    expect((await engine.ensureBaselineReady('ses_partial','initial')).ok).toBe(true);
    await write('initial.txt','first\n');
    await engine.commitFileChanges('ses_partial','local-old','tmp-old','msg_anchor',[{type:'update',path:'initial.txt'}]);
    await engine.finalizeBinding('ses_partial','tmp-old','msg_anchor','msg_root');
    await write('late.txt','later\n');
    await engine.commitPromptChanges('ses_partial','msg_root','msg_anchor',[{type:'update',path:'late.txt'}],[],['msg_final']);
    const undo=await engine.undoFromMessage('ses_partial','msg_root',['msg_root','msg_anchor','msg_final']);
    expect(undo.applied).toBe(true);expect(undo.fileSet?.sort()).toEqual(['initial.txt','late.txt']);
    expect(await fs.promises.readFile(path.join(root,'initial.txt'),'utf8')).toBe('old\n');expect(await fs.promises.readFile(path.join(root,'late.txt'),'utf8')).toBe('old\n');
    expect((await engine.forceRestore('ses_partial',undo.restoreCommit!,undo.fileSet!)).applied).toBe(true);
    expect(await fs.promises.readFile(path.join(root,'initial.txt'),'utf8')).toBe('first\n');expect(await fs.promises.readFile(path.join(root,'late.txt'),'utf8')).toBe('later\n');
});

function clientFor(root: string, response: unknown) {
    const client = new OpenCodeClient() as any;
    client.workspaceRoot = root;
    const fetcher = jest.fn().mockResolvedValue(Response.json({ data: response }));
    const backend = new V2Backend(new V2Transport({ baseUrl: 'http://127.0.0.1:42000',
        authorization: 'Basic fixture', directory: root, isCurrent: () => true }, fetcher));
    Object.defineProperty(client, 'nativeBackend', { value: backend });
    client.getSessionMessageDetail = jest.fn(() => { throw Error('V1 message summaries must not be queried'); });
    return { client: client as OpenCodeClient, fetcher };
}

test('V2 authoritative range is scoped, normalized and never falls back on failed reads', async () => {
    const root = path.join(process.cwd(), '.lab', 'change-list-v2');
    const x = clientFor(root, [{ file: 'a.ts' }, { file: 'a.ts' }, { file: '../outside.ts' }]);
    try {
        const input = { sessionId: 'ses_A', rootUserMessageId: 'msg_root', latestAppendUserMessageId: 'msg_append' };
        expect(await x.client.getAuthoritativeDiffFileSet(input)).toEqual({ files: ['a.ts'],
            queriedIds: ['msg_root', 'msg_append'], missingIds: [], source: 'native-turn-diff' });
        x.fetcher.mockRejectedValueOnce(Error('offline'));
        expect(await x.client.getAuthoritativeDiffFileSet(input)).toMatchObject({ files: [], missingIds: ['msg_root', 'msg_append'] });
        expect(await x.client.getAuthoritativeDiffFileSet({ sessionId: 'ses_B' })).toMatchObject({ files: [], queriedIds: [] });
        expect(x.fetcher).toHaveBeenCalledTimes(2);
    } finally { await x.client.dispose(); }
});

test('V2 changed files commit, undo and restore actual create/update/delete content without touching unrelated edits', async () => {
    const base = path.join(process.cwd(), '.lab', 'change-list-v2');
    await fs.promises.mkdir(base, { recursive: true });
    const root = await fs.promises.mkdtemp(path.join(base, 'workspace-'));
    const x = clientFor(root, ['update.txt', 'create.txt', 'delete.txt'].map(file => ({ file })));
    const read = (name: string) => fs.promises.readFile(path.join(root, name), 'utf8');
    const write = (name: string, value: string) => fs.promises.writeFile(path.join(root, name), value);
    try {
        await write('update.txt', 'before\n'); await write('delete.txt', 'deleted-before\n'); await write('unrelated.txt', 'original\n');
        cp.execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
        cp.execFileSync('git', ['add', '--', 'update.txt', 'delete.txt', 'unrelated.txt'], { cwd: root, windowsHide: true });
        const userIndex = await fs.promises.readFile(path.join(root, '.git', 'index'));
        const engine = new GitUndoEngine(root, () => undefined);
        (engine as any).capabilities = { gitAvailable: true };
        Object.assign(x.client, { gitUndo: engine, gitUndoAvailable: true });
        expect((await engine.ensureBaselineReady('ses_A', 'turn_A')).ok).toBe(true);
        await write('update.txt', 'after\n'); await write('create.txt', 'new\n'); await write('unrelated.txt', 'user edit\n');
        await fs.promises.unlink(path.join(root, 'delete.txt'));
        const auth = await x.client.getAuthoritativeDiffFileSet({ sessionId: 'ses_A', rootUserMessageId: 'msg_root' });
        const commit = await x.client.commitPendingTurnChanges('ses_A', { authoritativeFiles: auth.files });
        expect(commit.status).toBe('committed');
        expect(commit.touchedFiles?.sort()).toEqual(['create.txt', 'delete.txt', 'update.txt']);
        expect((await x.client.bindCommitToMessageIds('ses_A', { messageIds: ['msg_root', 'msg_final'],
            commitHash: commit.msgToCommit!, baseCommit: commit.msgToBaseCommit!, reason: 'test-native-range' })).ok).toBe(true);
        expect(await x.client.updateSessionBaseCommitAfterBind('ses_A', commit.msgToCommit!)).toBe(true);
        const undo = await engine.undoFromMessage('ses_A', 'msg_root', ['msg_root', 'msg_final']);
        expect(undo).toMatchObject({ applied: true, conflicts: [] });
        expect(await read('update.txt')).toBe('before\n'); expect(await read('delete.txt')).toBe('deleted-before\n');
        expect(fs.existsSync(path.join(root, 'create.txt'))).toBe(false); expect(await read('unrelated.txt')).toBe('user edit\n');
        const restored = await engine.restoreAll('ses_A', undo.restoreCommit!, undo.fileSet!, undo.undoTargetCommit!);
        expect(restored.applied).toBe(true); expect(restored.conflicts).toEqual([]);
        expect(await read('update.txt')).toBe('after\n'); expect(await read('create.txt')).toBe('new\n');
        expect(fs.existsSync(path.join(root, 'delete.txt'))).toBe(false); expect(await read('unrelated.txt')).toBe('user edit\n');
        expect(await fs.promises.readFile(path.join(root, '.git', 'index'))).toEqual(userIndex);
    } finally { await x.client.dispose(); await fs.promises.rm(root, { recursive: true, force: true }); }
}, 30000);


test('consecutive undo and reload restore real files, with conflicts retained until explicit override', async () => {
    const base = path.join(process.cwd(), '.lab', 'undo-review-2026-12-09', 'workspaces');
    await fs.promises.mkdir(base, { recursive: true });
    const root = await fs.promises.mkdtemp(path.join(base, 'nested-'));
    const x = clientFor(root, []);
    const read = () => fs.promises.readFile(path.join(root, 'value.txt'), 'utf8');
    const write = (text: string) => fs.promises.writeFile(path.join(root, 'value.txt'), text);
    const makeEngine = () => {
        const engine = new GitUndoEngine(root, () => undefined);
        (engine as any).capabilities = { gitAvailable: true };
        return engine;
    };
    try {
        await write('baseline');
        await fs.promises.writeFile(path.join(root, 'unrelated.txt'), 'user data');
        cp.execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
        cp.execFileSync('git', ['add', '--', 'value.txt', 'unrelated.txt'], { cwd: root, windowsHide: true });
        const userIndex = await fs.promises.readFile(path.join(root, '.git', 'index'));
        let engine = makeEngine();
        Object.assign(x.client, { gitUndo: engine, gitUndoAvailable: true });
        expect((await engine.ensureBaselineReady('ses_A', 'turn_1')).ok).toBe(true);
        for (const round of [1, 2]) {
            await write(`round ${round}`);
            const committed = await engine.commitFileChanges('ses_A', `turn_${round}`, `tmp_${round}`,
                `msg_reply${round}`, [{ type: 'update', path: 'value.txt' }]);
            expect(committed.commitHash).toBeTruthy();
            await engine.finalizeBinding('ses_A', `tmp_${round}`, `msg_reply${round}`, `msg_user${round}`);
            x.client.registerMessage(`msg_user${round}`, 'ses_A');
            x.client.registerMessage(`msg_reply${round}`, 'ses_A');
        }
        expect((await x.client.undoFromMessage('msg_user2', { sessionId: 'ses_A' })).applied).toBe(true);
        expect(await read()).toBe('round 1');
        expect((await x.client.undoFromMessage('msg_user1', { sessionId: 'ses_A' })).applied).toBe(true);
        expect(await read()).toBe('baseline');
        expect(x.client.getRevertedSegment('ses_A')?.messageIds).toEqual(
            ['msg_user1', 'msg_reply1', 'msg_user2', 'msg_reply2']);
        // Reload the file engine and serialized segment instead of using in-memory Git maps.
        const saved = JSON.parse(JSON.stringify(x.client.getRevertedSegment('ses_A')));
        engine = makeEngine(); Object.assign(x.client, { gitUndo: engine });
        x.client.setRevertedSegment('ses_A', saved);
        expect((await x.client.restoreFromMessage('msg_user1', 'msg_reply2', {
            sessionId: 'ses_A', messageIds: saved.messageIds,
        })).applied).toBe(true);
        expect(await read()).toBe('round 2');
        expect((await x.client.undoFromMessage('msg_user1', { sessionId: 'ses_A' })).applied).toBe(true);
        await write('manual edit');
        const conflict = await x.client.restoreAll({ sessionId: 'ses_A' });
        expect(conflict.applied).toBe(false); expect(conflict.conflicts.length).toBeGreaterThan(0);
        expect(await read()).toBe('manual edit');
        expect((await x.client.restoreAll({ sessionId: 'ses_A', force: true })).applied).toBe(true);
        expect(await read()).toBe('round 2');
        expect(await fs.promises.readFile(path.join(root, 'unrelated.txt'), 'utf8')).toBe('user data');
        expect(await fs.promises.readFile(path.join(root, '.git', 'index'))).toEqual(userIndex);
    } finally { await x.client.dispose(); await fs.promises.rm(root, { recursive: true, force: true }); }
}, 30000);

test('a long Windows path list can establish the baseline and bind a real undo commit', async () => {
    const base = path.join(process.cwd(), '.lab', 'undo-long-paths');
    await fs.promises.mkdir(base, { recursive: true });
    const root = await fs.promises.mkdtemp(path.join(base, 'w-'));
    const files = Array.from({ length: 205 }, (_, i) => `${'x'.repeat(163)}-${i}.txt`);
    const engine = new GitUndoEngine(root, () => undefined);
    (engine as any).capabilities = { gitAvailable: true };
    try {
        await Promise.all(files.map(file => fs.promises.writeFile(path.join(root, file), 'before')));
        cp.execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
        for (let i = 0; i < files.length; i += 40) {
            cp.execFileSync('git', ['add', '--', ...files.slice(i, i + 40)], { cwd: root, windowsHide: true });
        }
        const userIndex = await fs.promises.readFile(path.join(root, '.git', 'index'));
        expect((await engine.ensureBaselineReady('ses_long', 'turn_long')).ok).toBe(true);
        await fs.promises.writeFile(path.join(root, files[0]), 'after');
        expect((await engine.commitFileChanges('ses_long', 'turn_long', 'tmp_long', 'msg_reply',
            [{ type: 'update', path: files[0] }])).commitHash).toBeTruthy();
        await engine.finalizeBinding('ses_long', 'tmp_long', 'msg_reply', 'msg_user');
        const undone = await engine.undoFromMessage('ses_long', 'msg_user', ['msg_user', 'msg_reply']);
        expect(undone.applied).toBe(true);
        expect(await fs.promises.readFile(path.join(root, files[0]), 'utf8')).toBe('before');
        expect(await fs.promises.readFile(path.join(root, '.git', 'index'))).toEqual(userIndex);
    } finally { await fs.promises.rm(root, { recursive: true, force: true }); }
}, 30000);

test('baseline excludes tracked internal state and batches ignored-file recovery', async () => {
    const base = path.join(process.cwd(), '.lab', 'undo-baseline-ignore');
    await fs.promises.mkdir(base, { recursive: true });
    const root = await fs.promises.mkdtemp(path.join(base, 'w-'));
    const engine = new GitUndoEngine(root, () => undefined);
    (engine as any).capabilities = { gitAvailable: true };
    const runner = jest.spyOn(gitRunner, 'runGit');
    try {
        await fs.promises.mkdir(path.join(root, '.opencode'), { recursive: true });
        await fs.promises.mkdir(path.join(root, 'cache'), { recursive: true });
        await fs.promises.writeFile(path.join(root, '.gitignore'), '.opencode/\ncache/\n');
        await fs.promises.writeFile(path.join(root, '.opencode', 'tracked.json'), '{}');
        await fs.promises.writeFile(path.join(root, 'value.txt'), 'before');
        await Promise.all(Array.from({ length: 12 }, (_, i) => fs.promises.writeFile(path.join(root, 'cache', `${i}.txt`), 'ignored')));
        cp.execFileSync('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
        cp.execFileSync('git', ['add', '-f', '--', '.opencode/tracked.json', 'cache', '.gitignore', 'value.txt'], { cwd: root, windowsHide: true });
        const files = await (engine as any).listFilesFromWorkspaceGitignore();
        expect(files).not.toContain('.opencode/tracked.json');
        expect((await engine.ensureBaselineReady('ses_ignore', 'turn_ignore')).ok).toBe(true);
        const ignoreCalls = runner.mock.calls.filter(([, args]) => args[0] === 'check-ignore');
        expect(ignoreCalls).toHaveLength(1);
        expect(ignoreCalls[0][1]).toEqual(['check-ignore', '-z', '--stdin']);
        await fs.promises.writeFile(path.join(root, 'value.txt'), 'after');
        expect((await engine.commitFileChanges('ses_ignore', 'turn_ignore', 'tmp_ignore', 'msg_reply',
            [{ type: 'update', path: 'value.txt' }])).commitHash).toBeTruthy();
        await engine.finalizeBinding('ses_ignore', 'tmp_ignore', 'msg_reply', 'msg_user');
        expect((await engine.undoFromMessage('ses_ignore', 'msg_user', ['msg_user', 'msg_reply'])).applied).toBe(true);
        expect(await fs.promises.readFile(path.join(root, 'value.txt'), 'utf8')).toBe('before');
        expect(await fs.promises.readFile(path.join(root, '.opencode', 'tracked.json'), 'utf8')).toBe('{}');
    } finally { runner.mockRestore(); await fs.promises.rm(root, { recursive: true, force: true }); }
}, 30000);

test('restore cannot report success after checkout failure or a failed content verification', async () => {
    const engine = new GitUndoEngine(process.cwd(), () => undefined) as any;
    const repo = { workTree: process.cwd(), gitDir: 'unused', indexFile: 'unused', repoId: 'fixture' };
    const runner = jest.spyOn(gitRunner, 'runGit');
    try {
        runner.mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' })
            .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'checkout rejected' });
        await expect(engine.applyCheckoutToCommit(repo, 'commit', ['a.txt'])).rejects.toThrow('Restore checkout failed');
        expect(runner.mock.calls[1][1]).toEqual(['checkout', 'commit']);
        runner.mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' })
            .mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' });
        engine.ensureWorkspaceMatchesCommit = jest.fn().mockResolvedValue([{ path: 'a.txt' }]);
        await expect(engine.applyCheckoutToCommit(repo, 'commit', ['a.txt'])).rejects.toThrow('Restore verification failed');
    } finally { runner.mockRestore(); }
});


test('workspace verification fails closed when Git cannot compare the file', async () => {
    const engine = new GitUndoEngine(process.cwd(), () => undefined) as any;
    const runner = jest.spyOn(gitRunner, 'runGit');
    try {
        runner.mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' })
            .mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'comparison unavailable' });
        await expect(engine.ensureWorkspaceMatchesCommit({ workTree: process.cwd() }, 'commit', ['a.txt']))
            .rejects.toThrow('Workspace verification failed');
    } finally { runner.mockRestore(); }
});

test('terminal checkpoint failure stops blocking independent prompts while remaining unavailable across reload',async()=>{
 const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
 const root=await fs.promises.mkdtemp(path.join(parent,'terminal-unavailable-'));
 await fs.promises.writeFile(path.join(root,'a.txt'),'a0');await fs.promises.writeFile(path.join(root,'b.txt'),'b0');
 cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
 const engine=new GitUndoEngine(root,()=>undefined);(engine as any).capabilities={gitAvailable:true};
 expect((await engine.ensureBaselineReady('ses_terminal','initial')).ok).toBe(true);
 await engine.markPromptChangesPending('ses_terminal','msg_A','msg_anchorA');
 await fs.promises.writeFile(path.join(root,'a.txt'),'a1');await fs.promises.writeFile(path.join(root,'b.txt'),'b1');
 await engine.commitPromptChanges('ses_terminal','msg_B','msg_anchorB',[{type:'update',path:'b.txt'}],[]);
 expect(await engine.undoFromMessage('ses_terminal','msg_A',['msg_A'])).toMatchObject({reason:'background-prompt-changes-pending'});
 await engine.markPromptCheckpointUnavailable('ses_terminal','msg_A','msg_anchorA',['a.txt'],['msg_finalA']);
 const reloaded=new GitUndoEngine(root,()=>undefined);(reloaded as any).capabilities={gitAvailable:true};
 expect(await reloaded.hasPendingPromptChanges('ses_terminal','msg_A')).toBe(false);
 expect(await reloaded.undoFromMessage('ses_terminal','msg_A',['msg_A'],true)).toMatchObject({applied:false,reason:'prompt-checkpoint-unavailable'});
 expect(await reloaded.undoFromMessage('ses_terminal','msg_finalA',['msg_finalA'])).toMatchObject({applied:false,reason:'prompt-checkpoint-unavailable'});
 expect((await reloaded.undoFromMessage('ses_terminal','msg_B',['msg_B','msg_anchorB'])).applied).toBe(true);
 expect(await fs.promises.readFile(path.join(root,'a.txt'),'utf8')).toBe('a1');
 expect(await fs.promises.readFile(path.join(root,'b.txt'),'utf8')).toBe('b0');
});

test('orphaned pending records outside a prompt-owned Undo range cannot globally block its checkpoint',async()=>{
 const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
 const root=await fs.promises.mkdtemp(path.join(parent,'orphan-pending-'));
 const file=path.join(root,'current.txt');await fs.promises.writeFile(file,'original');
 cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
 const engine=new GitUndoEngine(root,()=>undefined);(engine as any).capabilities={gitAvailable:true};
 expect((await engine.ensureBaselineReady('ses_orphan','initial')).ok).toBe(true);
 await engine.markPromptChangesPending('ses_orphan','msg_old','msg_oldAnchor');
 await fs.promises.writeFile(file,'updated');
 await engine.commitPromptChanges('ses_orphan','msg_current','msg_currentAnchor',[{type:'update',path:'current.txt'}],[]);
 const reloaded=new GitUndoEngine(root,()=>undefined);(reloaded as any).capabilities={gitAvailable:true};
 expect((await reloaded.undoFromMessage('ses_orphan','msg_current',['msg_current','msg_currentAnchor'])).applied).toBe(true);
 expect(await fs.promises.readFile(file,'utf8')).toBe('original');
 expect(await reloaded.hasPendingPromptChanges('ses_orphan','msg_old')).toBe(true);
 expect(await reloaded.undoFromMessage('ses_orphan','msg_old',['msg_old'],true)).toMatchObject({applied:false,reason:'background-prompt-changes-pending'});
});

 test('orphan pending and unknown records cannot block any prompt-scoped Restore path after reload',async()=>{
 const parent=path.join(process.cwd(),'.lab','prompt-ownership');await fs.promises.mkdir(parent,{recursive:true});
 const root=await fs.promises.mkdtemp(path.join(parent,'restore-orphan-'));
 const file=path.join(root,'report.md');
 await fs.promises.writeFile(path.join(root,'seed.txt'),'baseline');
 cp.execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
 cp.execFileSync('git',['add','--','seed.txt'],{cwd:root,windowsHide:true});
 const make=()=>{const e=new GitUndoEngine(root,()=>undefined);(e as any).capabilities={gitAvailable:true};return e;};
 let engine=make();expect((await engine.ensureBaselineReady('ses_restore','initial')).ok).toBe(true);
 await engine.markPromptChangesPending('ses_restore','msg_old','msg_oldAnchor');
 await engine.markPromptCheckpointUnavailable('ses_restore','msg_unknown','msg_unknownAnchor',[]);
 await fs.promises.writeFile(file,'report bytes');
 await engine.commitPromptChanges('ses_restore','msg_current','msg_currentAnchor',[{type:'create',path:'report.md'}],[]);
 for(const route of ['message','all','force']){
  const undo=await engine.undoFromMessage('ses_restore','msg_current',['msg_current','msg_currentAnchor']);expect(undo.applied).toBe(true);expect(fs.existsSync(file)).toBe(false);
  engine=make();
  const restore=route==='message'?await engine.restoreToMessage('ses_restore','msg_currentAnchor',['msg_current','msg_currentAnchor']):
   route==='all'?await engine.restoreAll('ses_restore',undo.restoreCommit!,undo.fileSet!,undo.undoTargetCommit!,undo.startCommits):await engine.forceRestore('ses_restore',undo.restoreCommit!,undo.fileSet!,undo.startCommits);
  expect(restore).toMatchObject({applied:true,conflicts:[]});expect(await fs.promises.readFile(file,'utf8')).toBe('report bytes');
 }
 const lastUndo=await engine.undoFromMessage('ses_restore','msg_current',['msg_current','msg_currentAnchor']);
 await engine.markPromptChangesPending('ses_restore','msg_current','msg_currentAnchor');
 expect((await engine.forceRestore('ses_restore',lastUndo.restoreCommit!,['report.md'])).applied).toBe(false);
 });
