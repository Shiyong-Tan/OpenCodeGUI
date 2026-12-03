import type { SideSource, SideView } from '../../src/side-question/SideQuestionProtocol';
import { SideQuestionState } from './state';
import { SidePanelVisibility } from './visibility';
import { mountSideTabs } from './tabs';
import { createSideModelControls,type SideModelHost,type SideSelection } from './models';
export interface SideHost {renderMarkdown(element:HTMLElement,text:string):void;reveal(sessionId:string,messageId:string):void;models?:SideModelHost;sendIcon?:string;stopIcon?:string}
export interface SavedView {activeId?:string;open?:boolean;drafts?:Record<string,string>;selections?:Record<string,SideSelection>}
const newId=()=>`side_${crypto.randomUUID()}`;
const trash='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M6 7l.8 12a2 2 0 0 0 2 2h6.4a2 2 0 0 0 2-2L18 7M10 11v6m4-6v6" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const sourceIcon='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m7 17 10-10M7 7h10v10" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const chevron='<svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m12 5-5 5 5 5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/** Presentation-only discussion view; all answers and lifecycle belong to the extension service. */
export function mountSideQuestions(doc:Document,host:SideHost,post:(value:unknown)=>void,storage:{read():SavedView|undefined;write(value:SavedView):void}){
    const win=doc.defaultView!,toggle=doc.getElementById('side-question-toggle');if(!toggle)return;
    const state=new SideQuestionState(),saved=storage.read()||{};state.activeId=saved.activeId||'';
    let opened=saved.open===true,wide=win.innerWidth>=1000,activeRendered='',tabsSignature='',armedDelete='',errorText='';
    const drafts:Record<string,string>={...saved.drafts},pending=new Map<string,{id:string;text:string}>(),unread=new Set<string>(),errors=new Map<string,string>();
    let requestedCreate='';
    let savedSignature='';
    const selections:Record<string,SideSelection>={...saved.selections};
    const panel=doc.createElement('aside');panel.className='side-question-panel';panel.id='side-question-panel';panel.setAttribute('aria-label','Side questions');
    panel.innerHTML=`<header class="sq-header"><span class="sq-heading">Side questions</span><button type="button" class="icon-btn sq-new" title="New side question" aria-label="New side question">+</button><button type="button" class="icon-btn sq-collapse" title="Collapse side questions" aria-label="Collapse side questions">×</button></header><nav class="sq-tab-strip" aria-label="Side discussion navigation"><button type="button" class="icon-btn sq-tabs-prev" aria-label="Scroll tabs left" title="Scroll tabs left">${chevron}</button><div class="sq-tabs" role="tablist" aria-label="Side discussions"></div><button type="button" class="icon-btn sq-tabs-next" aria-label="Scroll tabs right" title="Scroll tabs right">${chevron}</button></nav><div class="sq-source-bar"><details><summary>Selected excerpt</summary><blockquote class="sq-quote"></blockquote></details><button type="button" class="icon-btn sq-source" title="Show original message" aria-label="Show original message">${sourceIcon}</button><button type="button" class="icon-btn sq-delete" title="Delete discussion" aria-label="Delete discussion">⌫</button></div><div class="sq-messages" role="log" aria-label="Side question conversation" tabindex="0"></div><div class="sq-error" role="status"></div><form class="sq-composer"><textarea aria-label="Side question" placeholder="Ask about the selected text…" rows="2"></textarea><div class="sq-composer-footer"><div class="left-tools"><div class="select-wrapper model-wrapper"><select class="sq-model-select" aria-label="Side question model"></select></div><div class="select-wrapper variant-wrapper"><select class="sq-variant-select" aria-label="Side question variant"></select></div></div><button type="submit" class="sq-send send-btn" aria-label="Send">Send</button></div></form>`;
    doc.body.appendChild(panel);
    const panelVisibility=new SidePanelVisibility(panel,win);
    let toggleIntent:boolean|undefined;
    let internalPointer=false;
    panel.addEventListener('pointerdown',()=>{internalPointer=true;});
    const get=<T extends HTMLElement>(selector:string)=>panel.querySelector<T>(selector)!;
    const tabs=get('.sq-tabs'),messages=get('.sq-messages'),quote=get('.sq-quote'),composer=get<HTMLTextAreaElement>('textarea'),send=get<HTMLButtonElement>('.sq-send'),error=get('.sq-error');
    const tabNavigation=mountSideTabs(win,tabs,get<HTMLButtonElement>('.sq-tabs-prev'),get<HTMLButtonElement>('.sq-tabs-next'));
    const modelSelect=get<HTMLSelectElement>('.sq-model-select'),variantSelect=get<HTMLSelectElement>('.sq-variant-select');
    const modelControls=host.models&&createSideModelControls(host.models,modelSelect,variantSelect,send,()=>!!state.active?.running,s=>{if(state.activeId){selections[state.activeId]=s;persist();}});
    const persist=()=>{const value={activeId:state.activeId,open:opened,drafts:{...drafts},selections:{...selections}},signature=JSON.stringify(value);if(signature!==savedSignature){savedSignature=signature;storage.write(value);}};
    function visibility(){
        if(opened&&state.activeId)unread.delete(state.activeId);
        panelVisibility.set(opened);doc.body.classList.toggle('side-question-split',opened&&wide);
        const header=toggle!.closest('.session-header');if(header)panel.style.setProperty('--sq-header-height',header.getBoundingClientRect().bottom+'px');
        toggle!.setAttribute('aria-expanded',String(opened));toggle!.classList.toggle('is-active',opened);toggle!.classList.toggle('has-unread',unread.size>0);
        if(opened)win.requestAnimationFrame(()=>tabNavigation.refresh());
        persist();
    }
    function setOpen(value:boolean,focus=false){opened=value;visibility();if(value){render();win.requestAnimationFrame(()=>tabNavigation.refresh(true));if(focus)composer.focus();}}
    function render(){
        if(!state.active&&state.threads.size)state.activeId=state.newestFirst[0].id;
        const t=state.active,changed=activeRendered!==state.activeId;
        if(changed){activeRendered=state.activeId;messages.replaceChildren();composer.value=drafts[state.activeId]||'';armedDelete='';errorText='';}
        const signature=JSON.stringify(state.newestFirst.map(t=>[t.id,t.title,t.running,unread.has(t.id),t.id===state.activeId]));
        if(signature!==tabsSignature){const left=tabs.scrollLeft;tabsSignature=signature;tabs.replaceChildren();for(const thread of state.newestFirst){
            const item=doc.createElement('div');item.className='sq-tab-item';item.dataset.active=String(thread.id===state.activeId);
            const b=doc.createElement('button');b.type='button';b.role='tab';b.className='sq-tab';b.textContent=thread.title;b.title=thread.title;
            b.dataset.threadId=thread.id;b.setAttribute('aria-selected',String(thread.id===state.activeId));if(thread.running)b.classList.add('is-running');if(unread.has(thread.id))b.classList.add('has-unread');
            b.onclick=()=>{drafts[state.activeId]=composer.value;state.activeId=thread.id;unread.delete(thread.id);render();visibility();composer.focus();};
            const close=doc.createElement('button');close.type='button';close.className='sq-tab-close';
            close.innerHTML='<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
            close.setAttribute('aria-label','Delete discussion: '+thread.title);close.title='Delete discussion';
            close.onclick=e=>{e.stopPropagation();post({type:'sideQuestionDelete',id:thread.id});};
            item.append(b,close);tabs.appendChild(item);
        }tabs.scrollLeft=left;}
        tabNavigation.refresh(changed);
        const excerpt=t?.source.quote||'';if(quote.dataset.text!==excerpt){quote.dataset.text=excerpt;host.renderMarkdown(quote,excerpt);}get('.sq-source-bar').hidden=!t;
        get<HTMLButtonElement>('.sq-new').disabled=!t;
        const deletion=get<HTMLButtonElement>('.sq-delete'),armed=armedDelete===t?.id;
        if(deletion.dataset.armed!==String(armed)){deletion.dataset.armed=String(armed);deletion.innerHTML=armed?'Delete?':trash;}
        if(!t){messages.textContent='Select part of an answer, then choose Side question to discuss it here.';composer.disabled=true;send.disabled=true;error.textContent=errorText;return;}
        const follow=changed||messages.scrollHeight-messages.scrollTop-messages.clientHeight<48;
        const byId=new Map(Array.from(messages.querySelectorAll<HTMLElement>('[data-side-message]')).map(el=>[el.dataset.sideMessage,el]));
        for(const m of t.messages){
            let row=byId.get(m.id);if(!row){row=doc.createElement('article');row.className=`sq-message sq-${m.role}`;row.dataset.sideMessage=m.id;row.innerHTML='<div class="sq-message-body"></div><div class="sq-message-error"></div>';messages.appendChild(row);}
            const content=row.querySelector<HTMLElement>('.sq-message-body')!,text=m.text||(t.running&&m.role==='assistant'?'Thinking…':'');
            if(content.dataset.text!==text){content.dataset.text=text;host.renderMarkdown(content,text);}
            row.querySelector<HTMLElement>('.sq-message-error')!.textContent=m.error||'';
        }
        if(!t.messages.length)messages.textContent='Ask your question below. The original conversation stays where it is.';
        else for(const row of Array.from(messages.childNodes))if(row.nodeType===Node.TEXT_NODE)row.remove();
        if(follow)messages.scrollTop=messages.scrollHeight;
        composer.disabled=false;send.disabled=pending.has(t.id);send.classList.toggle('is-busy',t.running);
        const mode=t.running?'stop':'send';if(send.dataset.mode!==mode){send.dataset.mode=mode;send.innerHTML=(t.running?host.stopIcon:host.sendIcon)||(t.running?'Stop':'Send');send.setAttribute('aria-label',t.running?'Stop':'Send');send.title=t.running?'Stop':'Send';}
        modelControls?.sync(selections[t.id]||(t.model?{model:t.model,variant:t.variant||''}:undefined));
        if(modelControls&&!selections[t.id]){const selection=modelControls.current();if(selection.model)selections[t.id]=selection;}
        error.textContent=errors.get(state.activeId)||errorText;
    }
    function create(source:SideSource|{fromId:string}){errorText='';requestedCreate=newId();setOpen(true);post({type:'sideQuestionCreate',id:requestedCreate,...('fromId' in source?source:{source})});}
    toggle.addEventListener('pointerdown',()=>{toggleIntent=!opened;});
    win.addEventListener('pointerup',()=>{setTimeout(()=>{toggleIntent=undefined;internalPointer=false;},0);});
    toggle.addEventListener('click',()=>{const next=toggleIntent??!opened;toggleIntent=undefined;setOpen(next,true);});get('.sq-collapse').onclick=()=>setOpen(false);
    get('.sq-new').onclick=()=>{if(state.active)create({fromId:state.active.id});};
    get('.sq-source').onclick=()=>{const s=state.active?.source;if(s)host.reveal(s.sessionId,s.messageId);};
    get('.sq-delete').onclick=()=>{if(!state.active)return;if(armedDelete!==state.activeId){armedDelete=state.activeId;render();return;}post({type:'sideQuestionDelete',id:state.activeId});};
    composer.addEventListener('input',()=>{drafts[state.activeId]=composer.value;persist();});
    get('form').addEventListener('submit',e=>{e.preventDefault();submit();});
    composer.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setOpen(false);toggle.focus();}else if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();e.stopPropagation();submit();}});
    panel.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='c'){
        const selection=win.getSelection();if(!selection||selection.isCollapsed||!messages.contains(selection.anchorNode)||!messages.contains(selection.focusNode))return;
        e.preventDefault();e.stopPropagation();post({type:'copySelectedText',sessionId:state.active?.source.sessionId,text:selection.toString()});
    }});
    function submit(){const t=state.active;if(!t||pending.has(t.id))return;if(t.running){post({type:'sideQuestionStop',id:t.id});return;}
        const text=composer.value.trim();if(!text)return;const requestId=newId();pending.set(t.id,{id:requestId,text});errorText='';errors.delete(t.id);render();const selection=modelControls?.current();post({type:'sideQuestionSend',id:t.id,requestId,text,...(selection?.model?selection:{})});}
    doc.addEventListener('pointerdown',e=>{if(opened&&!wide&&!panel.contains(e.target as Node)&&!toggle.contains(e.target as Node)&&!(e.target as Element).closest?.('.quote-selection-btn'))setOpen(false);});
    panel.addEventListener('focusout',event=>{
        const destination=event.relatedTarget as Node|null;
        if(internalPointer||!destination||panel.contains(destination)||destination===toggle)return;
        queueMicrotask(()=>{if(opened&&!wide&&!panel.contains(doc.activeElement)&&doc.activeElement!==toggle)setOpen(false);});
    });
    win.addEventListener('blur',()=>{if(!wide)setOpen(false);});
    win.addEventListener('resize',()=>{wide=win.innerWidth>=1000;visibility();});
    panel.addEventListener('click',e=>{
        const anchor=(e.target as Element).closest<HTMLAnchorElement>('a[href^="ocfile://open"]');if(!anchor)return;e.preventDefault();
        try{const url=new URL(anchor.href);post({type:'openFileAtLocation',path:url.searchParams.get('path'),line:Number(url.searchParams.get('line')||1),sessionId:state.active?.source.sessionId});}catch{/* Invalid links cannot become commands. */}
    });
    function receive(raw:unknown){
        const data=raw as {type:string;thread?:SideView;threads?:SideView[];select?:boolean;id?:string;message?:string};if(!data)return;
        if(data.type==='init'||data.type==='models'){render();return;}
        if(data.type==='sideQuestionsState'){for(const t of data.threads||[])state.receive(t);}
        else if(data.type==='sideQuestionUpdate'&&data.thread){
            const select=data.select===true&&data.thread.id===requestedCreate;
            const before=state.threads.get(data.thread.id);if(!state.receive(data.thread,select))return;
            if(select)requestedCreate='';
            const request=pending.get(data.thread.id);if(request&&data.thread.messages.some(m=>m.id===request.id)){
                pending.delete(data.thread.id);if((drafts[data.thread.id]||'').trim()===request.text){drafts[data.thread.id]='';if(data.thread.id===state.activeId)composer.value='';}
            }
            if(before?.running&&!data.thread.running&&(!opened||state.activeId!==data.thread.id))unread.add(data.thread.id);
        }else if(data.type==='sideQuestionRemoved'&&data.id){state.remove(data.id);delete drafts[data.id];delete selections[data.id];pending.delete(data.id);}
        else if(data.type==='sideQuestionError'){if(data.id)pending.delete(data.id);const message=data.message||'Side question failed.';if(data.id&&state.threads.has(data.id))errors.set(data.id,message);else errorText=message;}
        else return;
        render();visibility();if(data.select&&opened&&data.thread?.id===state.activeId)composer.focus();
    }
    render();visibility();post({type:'sideQuestionRead'});
    return {create,receive,state,setOpen,panel};
}
