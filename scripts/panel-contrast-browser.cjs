const fs=require('fs'),path=require('path'),http=require('http'),{spawn}=require('child_process');
const root=path.resolve('.lab/adaptive-panel');fs.mkdirSync(root,{recursive:true});
const css=fs.readFileSync('media/main.css','utf8'),bundle=fs.readFileSync('media/preferences.bundle.js','utf8');
const supervisorCss=fs.readFileSync('webview-src/supervisor/styles.ts','utf8').split('`')[1];
// Deliberately omit CORS: unreadable pixels must use the conservative fallback.
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==','base64');
const media=http.createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'image/png'});res.end(png);});
const listen=server=>new Promise(r=>server.listen(0,'127.0.0.1',()=>r(server.address().port)));
(async()=>{
const mediaPort=await listen(media);
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style><style>${supervisorCss}</style><style>
:root{--vscode-editor-background:#202020;--vscode-foreground:#ddd;--vscode-descriptionForeground:#999;--vscode-font-family:system-ui}
body{display:block;background:#202020;margin:0}#backdrop{position:fixed;inset:0;background:#202020}#picture{position:absolute;inset:0;width:100%;height:100%;object-fit:fill}#opposite{position:absolute;inset:0 0 0 50%;background:#202020}
#panel,#second{position:fixed;top:60px;left:30px;width:360px;height:260px;padding:20px;display:block;color:var(--vscode-foreground)}#second{left:auto;right:30px}#panel small{color:var(--vscode-descriptionForeground)}
</style></head><body><div id="backdrop"><img id="picture" hidden><div id="opposite" hidden></div></div><div id="panel" class="ui-settings-panel"><h2>Supervisor</h2><small>Monitor subtasks and processes.</small><p>Auto-open code diff</p><p>Keep temporary replies</p></div><div id="second" class="dropdown-panel" hidden>Second panel</div>
<script>${bundle}</script><script>
const pause=ms=>new Promise(r=>setTimeout(r,ms)),panel=document.getElementById('panel'),picture=document.getElementById('picture'),second=document.getElementById('second'),opposite=document.getElementById('opposite');
const opacity=el=>Number((el.style.getPropertyValue('--oc-panel-background').match(/(\\d+)%/)||[])[1]||50)/100;
function theme(light){document.documentElement.style.setProperty('--vscode-editor-background',light?'#fff':'#202020');document.documentElement.style.setProperty('--vscode-foreground',light?'#222':'#ddd');document.documentElement.style.setProperty('--vscode-descriptionForeground',light?'#666':'#999');document.getElementById('backdrop').style.background=light?'#fff':'#202020';}
async function image(color){const canvas=document.createElement('canvas');canvas.width=canvas.height=64;const c=canvas.getContext('2d');c.fillStyle=color;c.fillRect(0,0,64,64);picture.src=canvas.toDataURL();picture.hidden=false;await picture.decode();await pause(350);}
(async()=>{const checks={};await pause(350);
if(matchMedia('(forced-colors: active)').matches){checks.forcedColorsNoOverride=!panel.style.getPropertyValue('--oc-panel-background');checks.forcedColorsNoBlur=getComputedStyle(panel).backdropFilter==='none';}
else{
checks.darkBaseline=opacity(panel)===.5;
const chat=document.createElement('div');chat.className='chat-area';chat.style.cssText='position:fixed;inset:0';document.getElementById('backdrop').append(chat);
const supervisor=document.createElement('div'),side=document.createElement('div');
supervisor.id='supervisor-panel';supervisor.textContent='Supervisor';side.className='side-question-panel';side.style.cssText='width:360px;height:260px;top:60px';side.textContent='Side questions';
document.body.append(supervisor,side);second.hidden=false;await pause(950);
const paintedAlpha=el=>{const ctx=document.createElement('canvas').getContext('2d');ctx.fillStyle=getComputedStyle(el).backgroundColor;ctx.fillRect(0,0,1,1);return ctx.getImageData(0,0,1,1).data[3]/255;};
checks.paintedPanelDefaults=[supervisor,side,panel,second].every(el=>el.getBoundingClientRect().width>0&&Math.abs(paintedAlpha(el)-.5)<.01);
checks.chatGradient=getComputedStyle(chat).backgroundImage!=='none'&&opacity(panel)===.5&&opacity(second)===.5;
chat.style.background='#3a3d41';document.documentElement.style.setProperty('--vscode-descriptionForeground','rgba(204,204,204,.6)');await pause(950);
checks.normalBubble=opacity(panel)===.5;
chat.style.background='#202020';chat.innerHTML='<strong style="position:absolute;inset:0;filter:brightness(1.69);opacity:.7">Emphasis</strong>';await pause(950);
checks.textEffects=opacity(panel)===.5;
chat.replaceChildren();chat.style.cssText='position:fixed;inset:0;background:white;opacity:.08';await pause(950);
checks.subtleLayer=opacity(panel)===.5;
chat.style.background='transparent';chat.innerHTML='<div style="position:absolute;inset:0;background:white"></div>';await pause(950);
checks.fadedGroup=opacity(panel)===.5;chat.replaceChildren();
chat.style.cssText='position:fixed;inset:0;background:linear-gradient(white, #eee)';await pause(350);checks.brightGradient=opacity(panel)>=.9;
// Edge virtual time advances timers but can leave compositor animations at t=0.
for(const el of [supervisor,side,panel,second])for(const animation of el.getAnimations())animation.finish();
checks.paintedPanelProtection=[supervisor,side,panel,second].every(el=>paintedAlpha(el)>.85);supervisor.remove();side.remove();
chat.remove();second.hidden=true;theme(false);await pause(950);checks.hiddenPanelReset=!second.style.getPropertyValue('--oc-panel-background');
const rect=panel.getBoundingClientRect();await image('#fff');checks.darkWhiteImage=opacity(panel)>=.9;
checks.blurUnchanged=getComputedStyle(panel).backdropFilter.includes('9px');checks.noLayoutShift=Math.abs(panel.getBoundingClientRect().height-rect.height)<.1;
opposite.hidden=false;second.hidden=false;await pause(350);checks.perPanelIndependent=opacity(panel)>=.9&&opacity(second)===.5;
second.hidden=true;opposite.style.left='75%';const sliding=document.createElement('div');sliding.className='side-question-panel';sliding.style.cssText='width:360px;height:260px;top:60px';document.body.append(sliding);const slide=sliding.animate([{transform:'translateX(100%)'},{transform:'translateX(0)'}],{duration:350,fill:'both'});await pause(450);slide.cancel();await pause(350);checks.afterSlideSamplesFinalPosition=opacity(sliding)>=.9;sliding.remove();opposite.style.left='';
const before=panel.getAttribute('style');let writes=0;const observer=new MutationObserver(rs=>writes+=rs.filter(r=>r.attributeName==='style').length);observer.observe(panel,{attributes:true});await pause(650);observer.disconnect();checks.noFeedbackLoop=writes===0&&before===panel.getAttribute('style');
second.hidden=true;opposite.hidden=true;picture.hidden=true;window.dispatchEvent(new Event('scroll'));await pause(80);checks.noFlickerWhileScrolling=opacity(panel)>=.9;await pause(950);checks.darkBaselineRestored=opacity(panel)===.5;
theme(true);await pause(850);checks.lightBaseline=opacity(panel)===.5;
document.getElementById('backdrop').append(chat);chat.style.cssText='position:fixed;inset:0;background-color:#eee';await pause(950);checks.lightChat=opacity(panel)===.5;chat.remove();
await image('#000');checks.lightBlackImage=opacity(panel)>=.8;checks.lightTextRetained=getComputedStyle(panel).color==='rgb(34, 34, 34)';
theme(false);picture.src='http://127.0.0.1:${mediaPort}/white.png';await picture.decode();await pause(350);checks.unreadableMediaConservative=opacity(panel)>=.9;
panel.hidden=true;await pause(250);checks.hiddenStateRetained=panel.hidden===true;
}
document.documentElement.dataset.checks=JSON.stringify(checks);
})().catch(e=>document.documentElement.dataset.error=String(e.stack||e));
</script></body></html>`;
fs.writeFileSync(path.join(root,'fixture.html'),html);
const server=http.createServer((_req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(html);}),port=await listen(server);
try{
for(const highContrast of [false,true]){
const args=['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--window-size=1100,750','--user-data-dir='+path.join(root,'profile-'+Date.now()),'--virtual-time-budget=20000','--dump-dom',...(highContrast?['--force-high-contrast']:[]),'http://127.0.0.1:'+port];
const child=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args,{windowsHide:true});let output='',errors='';
child.stdout.on('data',d=>output+=d);child.stderr.on('data',d=>errors+=d);const timeout=setTimeout(()=>child.kill(),30000);
const code=await new Promise((r,j)=>{child.on('error',j);child.on('exit',r);});clearTimeout(timeout);
fs.writeFileSync(path.join(root,highContrast?'high-contrast-dom.html':'normal-dom.html'),output);
const match=output.match(/data-checks="([^"]+)"/),checks=match?JSON.parse(match[1].replace(/&quot;/g,'"')):null;
console.log(JSON.stringify({highContrast,code,checks,error:output.match(/data-error="([^"]+)"/)?.[1],...(checks?{}:{stderr:errors.slice(-400)})}));
if(code!==0||!checks||Object.values(checks).some(v=>!v))throw Error('Panel contrast browser acceptance failed');
}
}finally{server.close();media.close();}
})().catch(e=>{console.error(e.message);media.close();process.exitCode=1;});
