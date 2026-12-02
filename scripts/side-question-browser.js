'use strict';
// Local visual acceptance: real selection toolbar, compiled panel, Markdown, and a simulated model transport.
const fs=require('fs'),path=require('path'),cp=require('child_process'),{pathToFileURL}=require('url');
const {extractCurrentMainFunction:extract}=require('./chat-window-adaptive-range-harness');
const base=path.resolve('.lab/side-question');fs.mkdirSync(base,{recursive:true});
const browser=process.env.OPENCODE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
for(const width of [720,1400]){
const html=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="../../media/vscode.css"><link rel="stylesheet" href="../../media/main.css"><style>:root{--vscode-font-family:system-ui;--vscode-font-size:13px;--vscode-foreground:#ccc;--vscode-editor-background:#1e1e1e;--vscode-descriptionForeground:#999;--vscode-input-background:#303030;--vscode-button-background:#0e639c;--vscode-button-foreground:white;--vscode-textLink-foreground:#3794ff}#chat{flex:1;overflow:auto;padding:16px;min-height:0}.message{padding:16px;line-height:1.7;background:#303035;border-radius:10px}.test-main-composer{padding:12px}</style><header class="session-header"><div class="session-header-left">Research discussion</div><button id="side-question-toggle" class="icon-btn" title="Side questions" aria-label="Side questions">◫</button></header><div id="chat"><article class="message bot" data-message-id="msg_source"><p id="selection">The regularization parameter controls the strength of the smoothness constraint.</p>${'<p>Further explanation stays in the main conversation. The original answer remains visible while a side question is answered.</p>'.repeat(22)}</article></div><div class="test-main-composer"><textarea id="main-input" placeholder="Ask anything…"></textarea></div><script src="../../media/markdown-it.min.js"></script><script src="../../media/purify.min.js"></script><script src="../../media/rendering.bundle.js"></script><script>
window.addEventListener('error',e=>document.documentElement.dataset.error=e.message);window.addEventListener('unhandledrejection',e=>document.documentElement.dataset.error=String(e.reason));
const activeSessionId='ses_main',chatContainer=document.getElementById('chat'),input=document.getElementById('main-input');let quoteSelectionButton=null,quoteSelectionText='',quoteSelectionSource=null;
const source={id:'msg_source',role:'assistant',text:document.getElementById('selection').textContent+'\\n\\nAdditional context from the original reply.'},store={messagesById:new Map([[source.id,source]])},getSessionState=()=>store;
const getSelectionElement=node=>node?.nodeType===Node.ELEMENT_NODE?node:node?.parentElement;
${['function formatQuoteMarkdown(','    function ensureQuoteSelectionButton(','    function hideQuoteSelectionButton(','    function getSelectedFormulaMarkdown(','    function getKatexMarkdown(','    function isBlockElement(','    function serializeSelectionNode(','    function getSelectionMarkdownText(','    function getQuoteMarkdownFromSelection(','    function showQuoteSelectionButton('].map(marker=>extract(marker)).join('\n')}
const insertQuoteIntoInput=text=>input.value+=text;
const model=new Map(JSON.parse(localStorage.getItem('threads')||'[]').map(t=>[t.id,t])),posts=[];let viewWrites=0;
const saveThreads=()=>localStorage.setItem('threads',JSON.stringify([...model.values()]));
const vscode={getState:()=>JSON.parse(localStorage.getItem('view')||'{}'),setState:v=>{viewWrites++;localStorage.setItem('view',JSON.stringify(v));},postMessage:v=>{
posts.push(v);if(v.type==='sideQuestionRead')queueMicrotask(()=>window.__ocSideQuestions.receive({type:'sideQuestionsState',threads:[...model.values()]}));
if(v.type==='sideQuestionCreate'){const previous=model.get(v.fromId);const t={id:v.id,title:'Regularization question',source:previous?.source||v.source,messages:[],revision:1,running:false};model.set(t.id,t);saveThreads();queueMicrotask(()=>window.__ocSideQuestions.receive({type:'sideQuestionUpdate',thread:t,select:true}));}
if(v.type==='sideQuestionSend'){const t={...model.get(v.id),revision:2,running:true,messages:[{id:v.requestId,role:'user',text:v.text},{id:v.requestId+'_answer',role:'assistant',text:'Working on an explanation…'}]};model.set(t.id,t);saveThreads();queueMicrotask(()=>window.__ocSideQuestions.receive({type:'sideQuestionUpdate',thread:t}));}
}};
const markdown=window.__ocRendering.createMarkdownController({document,renderMarkdown:t=>markdownit().render(t),sanitizeHtml:(t,c)=>DOMPurify.sanitize(t,c),wrapTables:()=>{},linkifyFileRefs:()=>{},writeClipboardText:async()=>true});
window.__ocSideQuestionHost={renderMarkdown:(el,t)=>markdown.renderMarkdownInto(el,t),reveal:()=>{}};
</script><script src="../../media/side-question.bundle.js"></script><script>
const pause=()=>new Promise(r=>setTimeout(r,30));
document.addEventListener('DOMContentLoaded',()=>setTimeout(async()=>{
const ui=window.__ocSideQuestions,toggle=document.getElementById('side-question-toggle'),checks=JSON.parse(localStorage.getItem('checks')||'{}');
if(localStorage.getItem('phase')!=='reload'){
chatContainer.scrollTop=120;const range=document.createRange(),text=document.getElementById('selection').firstChild;range.setStart(text,0);range.setEnd(text,text.length);getSelection().removeAllRanges();getSelection().addRange(range);showQuoteSelectionButton();
checks.quoteAndSideQuestion=quoteSelectionButton.querySelectorAll('button').length===2;quoteSelectionButton.querySelector('.side-question-selection').click();await pause();
checks.responsiveLayout=innerWidth>=1000?document.body.classList.contains('side-question-split'):!document.body.classList.contains('side-question-split');
checks.singleMainMessage=chatContainer.querySelectorAll('.message').length===1;
const area=ui.panel.querySelector('textarea');area.value='What happens if the parameter is zero?';area.dispatchEvent(new Event('input',{bubbles:true}));ui.panel.querySelector('form').dispatchEvent(new Event('submit',{cancelable:true}));await pause();
const top=chatContainer.scrollTop;checks.questionSent=posts.filter(p=>p.type==='sideQuestionSend').length===1;checks.originalComposerUntouched=input.value==='';checks.streamingVisible=ui.panel.textContent.includes('Working on an explanation');
const writes=viewWrites,quoteNode=ui.panel.querySelector('.sq-quote').firstChild;for(let i=3;i<=5;i++)ui.receive({type:'sideQuestionUpdate',thread:{...ui.state.active,revision:i}});checks.noRepeatedViewWrites=viewWrites===writes;checks.excerptNodeStable=ui.panel.querySelector('.sq-quote').firstChild===quoteNode;
area.value='Follow-up draft';area.dispatchEvent(new Event('input',{bubbles:true}));
chatContainer.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));checks.blurBehavior=innerWidth>=1000?!ui.panel.hidden:ui.panel.hidden;
if(!ui.panel.hidden)ui.setOpen(false);
const t={...ui.state.active,revision:10,running:false,messages:[...ui.state.active.messages]};t.messages[t.messages.length-1]={...t.messages.at(-1),text:'## Effect of zero regularization\\nThe smoothness penalty disappears. **Check stability** and the data term before drawing conclusions.\\n\\n- Keep the original experiment fixed.\\n- Compare residuals and reconstruction artifacts.'};model.set(t.id,t);saveThreads();ui.receive({type:'sideQuestionUpdate',thread:t});
checks.completionDoesNotReopen=ui.panel.hidden;checks.unreadIndicator=toggle.classList.contains('has-unread');toggle.click();await pause();checks.reopen= !ui.panel.hidden;checks.draftPreserved=area.value==='Follow-up draft';checks.finalMarkdown=!!ui.panel.querySelector('.sq-assistant h2');checks.originalScrollPreserved=chatContainer.scrollTop===top;
ui.panel.querySelector('.sq-new').click();await pause();checks.multipleTabs=ui.panel.querySelectorAll('[role="tab"]').length===2;ui.panel.querySelector('[role="tab"]').click();checks.threadDraftRetained=area.value==='Follow-up draft';
localStorage.setItem('checks',JSON.stringify(checks));localStorage.setItem('phase','reload');location.reload();return;
}
await pause();if(ui.panel.hidden)toggle.click();checks.reloadDiscussion=ui.panel.textContent.includes('The smoothness penalty disappears');checks.reloadDraft=ui.panel.querySelector('textarea').value==='Follow-up draft';checks.noAutomaticModelCall=posts.every(p=>p.type!=='sideQuestionSend');document.documentElement.dataset.result=JSON.stringify(checks);
},80));
</script>`;
const file=path.join(base,'accept-'+width+'.html');fs.writeFileSync(file,html);
const result=cp.spawnSync(browser,['--headless','--disable-gpu','--no-first-run','--force-device-scale-factor=1','--window-size='+width+',900','--user-data-dir='+path.join(base,'profile-'+width+'-'+Date.now()),'--virtual-time-budget=3500','--screenshot='+path.join(base,'side-'+width+'.png'),'--dump-dom',pathToFileURL(file).href],{encoding:'utf8',windowsHide:true,timeout:30000});
fs.writeFileSync(path.join(base,'dom-'+width+'.html'),result.stdout||'');const found=(result.stdout||'').match(/data-result="([^"]+)"/),checks=found?JSON.parse(found[1].replace(/&quot;/g,'"')):undefined;
console.log(JSON.stringify({width,status:result.status,error:(result.stdout||'').match(/data-error="([^"]+)"/)?.[1],checks}));if(result.status!==0||!checks||Object.values(checks).some(v=>!v))process.exitCode=1;
}
