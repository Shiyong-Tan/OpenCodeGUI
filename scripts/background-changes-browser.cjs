'use strict';
const fs=require('fs'),path=require('path'),cp=require('child_process'),{pathToFileURL}=require('url');
const base=path.resolve('.lab/prompt-ownership');fs.mkdirSync(base,{recursive:true});
const browser=process.env.OPENCODE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
for(const width of [720,1400]){
 const file=path.join(base,`background-changes-${width}.html`);
 fs.writeFileSync(file,`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="../../media/main.css"><style>:root{--vscode-editor-background:#202020;--vscode-foreground:#ccc;--vscode-textLink-foreground:#3794ff}body{display:block;padding:20px}article{padding:12px}</style><article id="msg_A">Completed A</article><article id="msg_B">Completed B</article><script src="../../media/features.bundle.js"></script><script>
 try{
 const f=window.__ocFeatures,session={messagesById:new Map()},calls=[],checks={};let discarded=0;
 const renderer=f.createChangeListRenderer({document,getSessionId:()=> 'ses_A',openFile:(...a)=>calls.push(['file',...a]),openDiff:(...a)=>calls.push(['diff',...a])});
 const controller=f.createChangeListEventController({getSession:()=>session,discardAllSegments:()=>discarded++,toStableMessageKey:(_,id)=>id,upsertMessage:(s,m)=>s.messagesById.set(m.id,m),placeMessageAfterAnchor:(_,id,anchor)=>document.getElementById(anchor).after(renderer.render(session.messagesById.get(id))),renderIfActive:()=>{},postDebug:()=>{},now:()=>1});
 controller.handleDiffFileList('ses_A',{promptOwned:true,changeListId:'list-A',anchorMessageId:'msg_A',files:['a.py','shared.py'],sharedFiles:['shared.py'],commitHead:'head-A',commitBase:'base-A'},'chat');
 controller.handleDiffFileList('ses_A',{promptOwned:true,changeListId:'list-B',anchorMessageId:'msg_B',files:['b.py']},'chat');
 checks.anchorA=document.getElementById('msg_A').nextElementSibling.dataset.messageId==='list-A';
 checks.anchorB=document.getElementById('msg_B').nextElementSibling.dataset.messageId==='list-B';
 checks.undoSegmentsPreserved=discarded===0;checks.sharedNotice=document.querySelector('.change-list-reverted').textContent.includes('multiple prompts');
 const summaries=[...document.querySelectorAll('summary')];summaries.forEach(s=>s.click());
 checks.exclusiveDiff=JSON.stringify(calls[0])===JSON.stringify(['diff','a.py','ses_A','head-A','base-A']);
 checks.sharedOpensFile=JSON.stringify(calls[1])===JSON.stringify(['file','shared.py','ses_A']);
 checks.noCommitOpensFile=JSON.stringify(calls[2])===JSON.stringify(['file','b.py','ses_A']);
 document.documentElement.dataset.result=JSON.stringify(checks);
 }catch(e){document.documentElement.dataset.error=String(e);}
 </script>`);
 const result=cp.spawnSync(browser,['--headless','--disable-gpu','--no-first-run',`--window-size=${width},900`,`--user-data-dir=${path.join(base,'browser-profile-'+width+'-'+Date.now())}`,'--virtual-time-budget=1500','--dump-dom',pathToFileURL(file).href],{windowsHide:true,encoding:'utf8',timeout:30000});
 const raw=(result.stdout||'').match(/data-result="([^"]+)"/),checks=raw&&JSON.parse(raw[1].replace(/&quot;/g,'"'));
 console.log(JSON.stringify({width,status:result.status,checks,error:(result.stdout||'').match(/data-error="([^"]+)"/)?.[1]}));
 if(result.status!==0||!checks||Object.values(checks).some(v=>!v))process.exitCode=1;
}
