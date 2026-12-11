import * as fs from 'fs/promises';
import * as path from 'path';
import {execFileSync} from 'child_process';
import {filterWorkspaceGitFiles} from '../changes/GitIgnoreFilter';

test('file reports respect nested ignore, info/exclude and configured global excludes without dropping tracked files',async()=>{
 const base=path.resolve('.lab','git-ignore-filter');await fs.mkdir(base,{recursive:true});
 const root=await fs.mkdtemp(path.join(base,'repo-'));
 const git=(...args:string[])=>execFileSync('git',['-C',root,...args],{windowsHide:true,stdio:'pipe'});
 try{
  git('init','--quiet');await fs.writeFile(path.join(root,'tracked.tmp'),'old');git('add','tracked.tmp');
  await fs.writeFile(path.join(root,'.gitignore'),'*.tmp\n');
  await fs.mkdir(path.join(root,'nested'));await fs.writeFile(path.join(root,'nested','.gitignore'),'*.bin\n');
  await fs.writeFile(path.join(root,'.git','info','exclude'),'local.dat\n');
  const global=path.join(root,'global-ignore');await fs.writeFile(global,'global.log\n');git('config','core.excludesFile',global);
  await fs.unlink(path.join(root,'tracked.tmp'));
  expect(await filterWorkspaceGitFiles(root,['visible.py','space name.md','tracked.tmp','ignored.tmp','nested/image.bin','local.dat','global.log','../outside.py']))
   .toEqual(['visible.py','space name.md','tracked.tmp']);
 }finally{
  if(!path.resolve(root).startsWith(base+path.sep))throw Error('Fixture cleanup escaped workspace');
  await fs.rm(root,{recursive:true,force:true});
 }
});
