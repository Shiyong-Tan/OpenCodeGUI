import { spawn } from 'child_process';
import { normalizeTouchedFiles } from '../undo/GitPathUtils';

/** Query the user's real index so already-tracked ignored files remain eligible. */
export async function filterWorkspaceGitFiles(root:string,paths:string[]):Promise<string[]|undefined>{
    const files=normalizeTouchedFiles(root,paths);if(!files.length)return [];
    const result=await new Promise<{code:number;out:string;error:string}>((resolve,reject)=>{
        const env={...process.env,LC_ALL:'C'};
        for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE'])delete (env as NodeJS.ProcessEnv)[key];
        const child=spawn('git',['-C',root,'check-ignore','-z','--stdin'],{env,shell:false,windowsHide:true});
        let out='',error='',done=false;
        const timer=setTimeout(()=>{child.kill();finish(Error('Git ignore query timed out'));},15000);
        function finish(failure?:Error,code=0){if(done)return;done=true;clearTimeout(timer);if(failure)reject(failure);else resolve({code,out,error});}
        child.stdout.on('data',data=>{out+=String(data);if(out.length>4*1024*1024){child.kill();finish(Error('Git ignore response bound'));}});
        child.stderr.on('data',data=>{error=(error+String(data)).slice(0,4096);});
        child.on('error',failure=>finish(failure));child.on('close',code=>finish(undefined,code??-1));
        child.stdin.on('error',()=>undefined);child.stdin.end(files.join('\0')+'\0');
    });
    if(result.code===128&&result.error.includes('not a git repository'))return;
    if(result.code!==0&&result.code!==1)throw Error('Git ignore query failed');
    const key=(file:string)=>process.platform==='win32'?file.toLowerCase():file;
    const ignored=new Set(result.out.split('\0').filter(Boolean).map(key));
    return files.filter(file=>!ignored.has(key(file)));
}
