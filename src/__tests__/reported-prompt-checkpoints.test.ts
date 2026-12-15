import {revertedSegmentMembers} from '../undo/UndoSegmentPersistence';
import * as fs from 'fs';
import * as path from 'path';
import {execFileSync} from 'child_process';
jest.mock('vscode',()=>({workspace:{getConfiguration:()=>({get:(_key:string,fallback:unknown)=>fallback})},window:{createOutputChannel:()=>({appendLine(){},dispose(){}})}}),{virtual:true});
import {GitUndoEngine} from '../undo/GitUndoEngine';
import {OpenCodeClient} from '../OpenCodeClient';
async function fixture(){
 const parent=path.join(process.cwd(),'.lab','reported-checkpoints');await fs.promises.mkdir(parent,{recursive:true});
 const root=await fs.promises.mkdtemp(path.join(parent,'workspace-'));
 const write=(file:string,text:string)=>fs.promises.writeFile(path.join(root,file),text);
 const read=(file='report.md')=>fs.promises.readFile(path.join(root,file),'utf8');
 await write('report.md','original');await write('unrelated.txt','user data');
 execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});execFileSync('git',['add','--','report.md','unrelated.txt'],{cwd:root,windowsHide:true});
 const userIndex=await fs.promises.readFile(path.join(root,'.git','index'));
 const load=()=>{const engine=new GitUndoEngine(root,()=>{});(engine as any).capabilities={gitAvailable:true};return engine;};
 const engine=load();expect((await engine.ensureBaselineReady('ses_report','initial')).ok).toBe(true);
 const commit=(e:GitUndoEngine,id:string,file='report.md')=>e.commitReportedPromptChanges('ses_report',id,id+'_anchor',[{type:'update',path:file}],[id+'_final']);
 const map=async(e:GitUndoEngine)=>{const repo=await (e as any).repoManager.resolveRepo('ses_report');return (e as any).mapStore.loadSessionMap('ses_report',repo.repoId);};
 return {root,write,read,load,engine,commit,map,userIndex};
}
test('one reported checkpoint binds root/anchor/final atomically and clears only its old fences',async()=>{
 const f=await fixture();await f.engine.markPromptChangesPending('ses_report','msg_A','msg_A_anchor');
 await f.engine.markPromptCheckpointUnavailable('ses_report','msg_A','msg_A_anchor',['report.md'],['msg_A_final']);
 await f.engine.markPromptChangesPending('ses_report','msg_other','msg_other_anchor');
 await f.write('report.md','new report');await f.write('unrelated.txt','user edit');
 const c=await f.commit(f.engine,'msg_A'),m=await f.map(f.engine);
 expect(c.commitHash).toBeTruthy();expect(c.baseCommit).toBeTruthy();expect(c.touchedFiles).toEqual(['report.md']);
 for(const id of ['msg_A','msg_A_anchor','msg_A_final']){expect(m.msgToCommit[id]).toBe(c.commitHash);expect(m.msgToBaseCommit[id]).toBe(c.baseCommit);expect(m.blockedUndo[id]).toBeUndefined();expect(m.pendingPromptChanges).not.toContain(id);expect(m.uncheckpointedPromptChanges).not.toContain(id);}
 expect(m.pendingPromptChanges).toContain('msg_other');expect(m.entries.at(-1).undoPolicy).toBe('reported-sequential');
 expect((await f.engine.undoFromMessage('ses_report','msg_A',['msg_A','msg_A_final'])).applied).toBe(true);expect(await f.read()).toBe('original');expect(await f.read('unrelated.txt')).toBe('user edit');
 expect((await f.load().restoreToMessage('ses_report','msg_A_final',['msg_A','msg_A_final'])).applied).toBe(true);expect(await f.read()).toBe('new report');
 expect(await fs.promises.readFile(path.join(f.root,'.git','index'))).toEqual(f.userIndex);
});
test('two reports editing the same file undo and restore together without per-file ancestry fences',async()=>{
 const f=await fixture();await f.write('report.md','round A');await f.commit(f.engine,'msg_A');await f.write('report.md','round B');await f.commit(f.engine,'msg_B');
 const ids=['msg_A','msg_A_final','msg_B','msg_B_final'];
 expect((await f.engine.undoFromMessage('ses_report','msg_A',ids)).applied).toBe(true);expect(await f.read()).toBe('original');
 const e=f.load();expect((await e.restoreToMessage('ses_report','msg_B_final',ids)).applied).toBe(true);expect(await f.read()).toBe('round B');
 expect((await f.map(e)).revertedCommitHashes).toEqual([]);
});
test('completion order is authoritative: an older checkpoint cannot silently overwrite a newer task',async()=>{
 const f=await fixture();await f.write('report.md','B finished first');await f.commit(f.engine,'msg_B');await f.write('report.md','A finished later');await f.commit(f.engine,'msg_A');
 expect(await f.engine.undoFromMessage('ses_report','msg_B',['msg_B','msg_B_final'],true)).toMatchObject({applied:false,reason:'newer-checkpoint-outside-range'});expect(await f.read()).toBe('A finished later');
 const ids=['msg_A','msg_A_final','msg_B','msg_B_final'];expect((await f.engine.undoFromMessage('ses_report','msg_A',ids)).applied).toBe(true);expect(await f.read()).toBe('original');
 expect((await f.load().restoreToMessage('ses_report','msg_B_final',ids)).applied).toBe(true);expect(await f.read()).toBe('A finished later');
});
test('latest-first Undo remains usable after reload and preserves real content conflicts',async()=>{
 const f=await fixture();await f.write('report.md','A');await f.commit(f.engine,'msg_A');await f.write('report.md','B');await f.commit(f.engine,'msg_B');
 let e=f.load();expect((await e.undoFromMessage('ses_report','msg_B',['msg_B','msg_B_final'])).applied).toBe(true);expect(await f.read()).toBe('A');
 e=f.load();const undo=await e.undoFromMessage('ses_report','msg_A',['msg_A','msg_A_final']);expect(undo.applied).toBe(true);expect(await f.read()).toBe('original');
 expect((await f.load().restoreAll('ses_report',undo.restoreCommit!,undo.fileSet!,undo.undoTargetCommit!,undo.startCommits)).applied).toBe(true);expect(await f.read()).toBe('A');
 expect((await f.load().restoreToMessage('ses_report','msg_B_final',['msg_B','msg_B_final'])).applied).toBe(true);expect(await f.read()).toBe('B');
 await f.write('report.md','manual edit');const conflict=await f.load().undoFromMessage('ses_report','msg_B',['msg_B','msg_B_final']);expect(conflict.applied).toBe(false);expect(conflict.conflicts.length).toBeGreaterThan(0);expect(await f.read()).toBe('manual edit');
});
test('an empty report has a bound no-change checkpoint rather than borrowing a previous task commit',async()=>{
 const f=await fixture();const empty=await f.engine.commitReportedPromptChanges('ses_report','msg_empty','msg_empty_anchor',[],['msg_empty_final']);expect(empty.commitHash).toBeTruthy();expect(empty.touchedFiles).toEqual([]);
 expect((await f.engine.undoFromMessage('ses_report','msg_empty',['msg_empty','msg_empty_final'])).applied).toBe(true);
 expect((await f.load().restoreToMessage('ses_report','msg_empty_final',['msg_empty','msg_empty_final'])).applied).toBe(true);expect((await f.map(f.load())).revertedCommitHashes).toEqual([]);expect(await f.read()).toBe('original');
});

test('reported create/delete/rename paths restore exact bytes without capturing unrelated edits',async()=>{
 const f=await fixture();await f.write('renamed.md',await f.read());await fs.promises.unlink(path.join(f.root,'report.md'));await f.write('new.txt','new bytes');await f.write('unrelated.txt','keep my edit');
 const c=await f.engine.commitReportedPromptChanges('ses_report','msg_paths','msg_paths_anchor',[{type:'delete',path:'report.md'},{type:'create',path:'renamed.md'},{type:'create',path:'new.txt'}],['msg_paths_final']);
 expect(c.touchedFiles.sort()).toEqual(['new.txt','renamed.md','report.md']);
 const undo=await f.engine.undoFromMessage('ses_report','msg_paths',['msg_paths','msg_paths_final']);expect(undo.applied).toBe(true);expect(await f.read()).toBe('original');expect(fs.existsSync(path.join(f.root,'renamed.md'))).toBe(false);expect(await f.read('unrelated.txt')).toBe('keep my edit');
 expect((await f.load().restoreAll('ses_report',undo.restoreCommit!,undo.fileSet!,undo.undoTargetCommit!,undo.startCommits)).applied).toBe(true);expect(fs.existsSync(path.join(f.root,'report.md'))).toBe(false);expect(await f.read('renamed.md')).toBe('original');expect(await f.read('new.txt')).toBe('new bytes');
});

test('report path validation and checkpoints preserve Unicode and space-containing file names',async()=>{
 const f=await fixture();await f.write('\u62a5\u544a \u65b0.md','unicode report');await fs.promises.unlink(path.join(f.root,'report.md'));
 const client=new OpenCodeClient() as any;client.workspaceRoot=f.root;client.gitUndo=f.engine;
 const specs=await client.buildValidatedAuthoritativeChangeSpecs('ses_report','msg_unicode',['report.md','\u62a5\u544a \u65b0.md']);
 expect(specs).toEqual(expect.arrayContaining([{type:'delete',path:'report.md'},{type:'create',path:'\u62a5\u544a \u65b0.md'}]));
 const c=await f.engine.commitReportedPromptChanges('ses_report','msg_unicode','msg_unicode_anchor',specs,['msg_unicode_final']);expect(c.touchedFiles.sort()).toEqual(['report.md','\u62a5\u544a \u65b0.md'].sort());
 expect((await f.engine.undoFromMessage('ses_report','msg_unicode',['msg_unicode','msg_unicode_final'])).applied).toBe(true);expect(await f.read()).toBe('original');expect(fs.existsSync(path.join(f.root,'\u62a5\u544a \u65b0.md'))).toBe(false);
 expect((await f.load().restoreToMessage('ses_report','msg_unicode_final',['msg_unicode','msg_unicode_final'])).applied).toBe(true);expect(await f.read('\u62a5\u544a \u65b0.md')).toBe('unicode report');
});

test('a range of no-change checkpoints retains every source ID for Restore',async()=>{
 const f=await fixture();const a=await f.engine.commitReportedPromptChanges('ses_report','msg_emptyA','msg_emptyA_anchor',[],['msg_emptyA_final']);const b=await f.engine.commitReportedPromptChanges('ses_report','msg_emptyB','msg_emptyB_anchor',[],['msg_emptyB_final']);
 const undo=await f.engine.undoFromMessage('ses_report','msg_emptyA',['msg_emptyA','msg_emptyA_final','msg_emptyB','msg_emptyB_final']);expect(undo.applied).toBe(true);expect(undo.startCommits).toEqual([a.commitHash,b.commitHash]);
 expect((await f.load().forceRestore('ses_report',undo.restoreCommit!,undo.fileSet!,undo.startCommits)).applied).toBe(true);expect((await f.map(f.load())).revertedCommitHashes).toEqual([]);
});

test('outer checkpoint restore leaves an already undone inner checkpoint and its exact bytes reverted after reload',async()=>{
 const f=await fixture();await f.write('report.md','A bytes');await f.commit(f.engine,'msg_A');
 await f.write('report.md','B bytes');const b=await f.commit(f.engine,'msg_B');
 expect((await f.engine.undoFromMessage('ses_report','msg_B',['msg_B','msg_B_final'])).applied).toBe(true);
 const inner={memberMsgIds:['msg_B','msg_B_final'],restoreAllowed:true,applied:true};
 const excluded=new Set(revertedSegmentMembers(inner));const active=['msg_A','msg_A_final','msg_B','msg_B_final'].filter(id=>!excluded.has(id));
 const undo=await f.load().undoFromMessage('ses_report','msg_A',active);expect(undo.applied).toBe(true);expect(await f.read()).toBe('original');
 expect(undo.startCommits).not.toContain(b.commitHash);
 expect((await f.load().restoreToMessage('ses_report','msg_A_final',active)).applied).toBe(true);
 expect(await f.read()).toBe('A bytes');expect((await f.map(f.load())).revertedCommitHashes).toContain(b.commitHash);
 expect((await f.load().restoreToMessage('ses_report','msg_B_final',['msg_B','msg_B_final'])).applied).toBe(true);expect(await f.read()).toBe('B bytes');
});

test('a stale deletion receipt cannot delete a recreated workspace file', async()=>{
 const f=await fixture();
 await expect(f.engine.commitReportedPromptChanges('ses_report','msg_delete','msg_anchor',[{type:'delete',path:'report.md'}]))
    .rejects.toThrow(/deletion/i);
 expect(await f.read()).toBe('original');
 expect((await f.map(f.engine)).msgToCommit.msg_delete).toBeUndefined();
});
test('a missing restore object never means delete the workspace file',async()=>{
 const f=await fixture();
 await expect(f.engine.forceRestore('ses_report','f'.repeat(40),['report.md'])).rejects.toThrow(/checkpoint/i);
 expect(await f.read()).toBe('original');
});
test('literal report names do not stage matching siblings',async()=>{
 const f=await fixture();await f.write('note[1].txt','literal');await f.write('note1.txt','unrelated');
 const c=await f.commit(f.engine,'msg_literal','note[1].txt');
 expect(c.touchedFiles).toEqual(['note[1].txt']);
 const undo=await f.engine.undoFromMessage('ses_report','msg_literal',['msg_literal','msg_literal_final']);
 expect(undo.applied).toBe(true);expect(await f.read('note1.txt')).toBe('unrelated');
 expect((await f.load().restoreAll('ses_report',undo.restoreCommit!,undo.fileSet!,undo.undoTargetCommit!,undo.startCommits)).applied).toBe(true);
 expect(await f.read('note[1].txt')).toBe('literal');
});
test('even forced Restore rejects a pending or unavailable checkpoint for its own root',async()=>{
 const f=await fixture();await f.write('report.md','changed');await f.commit(f.engine,'msg_A');
 const undo=await f.engine.undoFromMessage('ses_report','msg_A',['msg_A','msg_A_final']);
 await f.engine.markPromptChangesPending('ses_report','msg_A','msg_A_anchor');
 const restore=()=>f.load().forceRestore('ses_report',undo.restoreCommit!,undo.fileSet!,undo.startCommits);
 expect((await restore()).applied).toBe(false);
 await f.engine.markPromptCheckpointUnavailable('ses_report','msg_A','msg_A_anchor',['report.md']);
 expect((await restore()).applied).toBe(false);expect(await f.read()).toBe('original');
});

test('Restore includes all checkpoint paths when an append rebinds the same prompt',async()=>{
 const f=await fixture();
 await f.write('report.md','first result');const first=await f.commit(f.engine,'msg_A');
 await f.write('extra.md','appended result');const second=await f.commit(f.engine,'msg_A','extra.md');
 const ids=['msg_A','msg_A_final'];
 const undo=await f.engine.undoFromMessage('ses_report','msg_A',ids);
 expect(undo.startCommits).toEqual([first.commitHash,second.commitHash]);
 expect(await f.read()).toBe('original');
 const restored=await f.load().restoreToMessage('ses_report','msg_A_final',ids);
 expect(restored.applied).toBe(true);expect(await f.read()).toBe('first result');
 expect(await f.read('extra.md')).toBe('appended result');
 expect((await f.map(f.load())).revertedCommitHashes).toEqual([]);
});
