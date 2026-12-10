import * as fs from 'fs';
import * as path from 'path';
import { RepoLockManager } from '../../undo/GitLock';

test('failed filesystem lock acquisition releases the mailbox for later Undo/Restore operations',async()=>{
 const base=path.resolve('.lab/async-architecture-review');fs.mkdirSync(base,{recursive:true});
 const dir=fs.mkdtempSync(path.join(base,'git-lock-'));
 const repo={repoId:'test',gitDir:dir,indexFile:path.join(dir,'index'),workTree:dir};
 const manager=new RepoLockManager();
 const open=jest.spyOn(fs.promises,'open');open.mockRejectedValueOnce(Object.assign(Error('denied'),{code:'EACCES'}));
 try{
  await expect(manager.withRepoLock(repo,()=>{},async()=>1)).rejects.toThrow('denied');
  const result=manager.withRepoLock(repo,()=>{},async()=>2);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{expect(await Promise.race([result,new Promise(resolve=>{timer=setTimeout(()=>resolve('stuck'),250);})])).toBe(2);}
  finally{if(timer)clearTimeout(timer);}
 }finally{open.mockRestore();fs.rmSync(dir,{recursive:true,force:true});}
});
