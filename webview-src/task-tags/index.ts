import {TaskTags,acceptsTaskNotice} from './model';
declare const vscode:{getState():Record<string,unknown>|undefined;setState(v:unknown):void;postMessage(v:unknown):void};
interface Message {id:string;role?:string;text?:string;meta?:Record<string,unknown>}
interface Session {timeline:string[];messagesById:Map<string,Message>;hiddenSet?:Set<string>;thinkingId?:string;lastTurnUserId?:string;clientKeyToServerId?:Map<string,string>;backgroundRounds?:Array<{rootId:string;anchorId:string;phase:string;completionNotice?:string;childIds?:string[];children?:Array<{sessionId:string;title:string}>;reports?:Array<{sessionId:string;title?:string}>}>}
interface Host {read(sessionId?:string):{id:string;session?:Session};reveal(session:string,anchor:string):void}
const target=window as unknown as {__ocTaskTagsHost?:Host;__ocTaskTags?:{refresh():void}};
function mount(){
    const host=target.__ocTaskTagsHost,container=document.getElementById('prompt-task-tags');if(!host||!container)return;
    const model=new TaskTags(vscode.getState()?.promptTaskTags);let frame=0,last='',probed=new Set<string>();
    const persist=()=>vscode.setState({...vscode.getState(),promptTaskTags:model.save()});
    const resolve=(session:Session,root:string)=>root.startsWith('msg_')?root:session.clientKeyToServerId?.get(root)||[...session.messagesById.values()].find(m=>m.role==='user'&&m.meta?.clientId===root)?.id||root;
    function observe(id:string,session:Session){
        for(const t of [...model.entries.values()])if(t.sessionId===id)model.migrate(id,t.rootId,resolve(session,t.rootId));
        for(const r of session.backgroundRounds||[]){
            if(!session.timeline.includes(r.rootId)||session.hiddenSet?.has(r.rootId))continue;
            const titles=[...(r.children||[]),...(r.reports||[])].filter(child=>r.childIds?.includes(child.sessionId)).map(child=>child.title||'');
            if(!['complete','failed'].includes(r.phase)||model.entries.get(model.key(id,r.rootId))?.background===true)model.start(id,r.rootId,r.anchorId,session.messagesById.get(r.rootId)?.text||'Task',titles);
            else if(r.childIds?.length){const existing=model.entries.get(model.key(id,r.rootId));if(existing)existing.background=true;}
            model.reconcile(id,r.rootId,r.anchorId,r.completionNotice||r.phase==='failed'?'attention':r.phase==='complete'?'complete':'running',['complete','failed'].includes(r.phase));
        }
    }
    function draw(){
        const {id,session}=host!.read();if(!session){container!.hidden=true;return;}
        observe(id,session);
        const user=session.lastTurnUserId&&resolve(session,session.lastTurnUserId),anchor=session.thinkingId;
        const header=document.querySelector('.session-header');
        if(header)container!.style.top=(header.getBoundingClientRect().bottom+6)+'px';
        const all=model.visible(id).filter(t=>session.timeline.includes(t.rootId)&&!session.hiddenSet?.has(t.rootId));
        const shown=model.expanded?all:all.slice(0,3),signature=JSON.stringify([id,shown,all.length,model.expanded]);
        if(last===signature)return;last=signature;container!.hidden=!all.length;container!.replaceChildren();
        for(const tag of shown){
            const button=document.createElement('div');button.className='prompt-task-tag '+tag.phase;
            const open=document.createElement('button');open.type='button';open.className='task-tag-open';button.append(open);
            const viewport=document.createElement('span');viewport.className='task-tag-viewport';open.append(viewport);
            const label=document.createElement('span');label.className='task-tag-label';label.textContent=tag.label;viewport.append(label);
            const fullName=tag.title||tag.label;button.title=fullName+'\n'+(tag.terminal?'Result ready — click to view':tag.phase==='attention'?'Observation unavailable':'Task active');
            const enter=()=>{label.textContent=fullName;const distance=Math.max(0,label.scrollWidth-container!.clientWidth*2+54);if(distance){label.style.setProperty('--task-tag-distance',-distance+'px');label.style.animationDuration=Math.max(1,distance/36)+'s';label.classList.add('task-tag-marquee');}};
            const leave=()=>{label.classList.remove('task-tag-marquee');label.textContent=tag.label;};
            button.onpointerenter=enter;button.onpointerleave=leave;button.addEventListener('focusin',enter);button.addEventListener('focusout',event=>{if(!button.contains(event.relatedTarget as Node|null))leave();});
            button.dataset.terminal=String(tag.terminal);open.setAttribute('aria-label',button.title);
            const close=document.createElement('button');close.type='button';close.className='task-tag-close';close.textContent='\u00d7';close.title='Stop following this task (does not cancel it)';close.setAttribute('aria-label','Stop following '+fullName);close.onclick=event=>{event.stopPropagation();model.dismiss(tag);persist();last='';draw();};button.append(close);
            button.onclick=()=>{host!.reveal(tag.sessionId,tag.anchorId);model.click(tag);persist();last='';draw();};container!.append(button);
        }
        if(all.length>3){
            const toggle=document.createElement('button');toggle.type='button';toggle.className='prompt-task-tag task-tags-expand';
            const label=document.createElement('span');label.textContent=model.expanded?'Less':`${all.length-3} more`;toggle.append(label);
            const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 16 16');icon.setAttribute('aria-hidden','true');
            const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',model.expanded?'M4 10l4-4 4 4':'M4 6l4 4 4-4');icon.append(path);toggle.append(icon);
            toggle.setAttribute('aria-expanded',String(model.expanded));toggle.setAttribute('aria-label',model.expanded?'Show fewer tasks':`Show ${all.length-3} more tasks`);
            toggle.onclick=()=>{model.expanded=!model.expanded;persist();draw();};container!.append(toggle);
        }
        persist();
        const scopes=all.filter(t=>!t.terminal&&!(t.rootId===user&&anchor)&&t.rootId.startsWith('msg_')&&t.anchorId.startsWith('msg_')&&!probed.has(model.key(id,t.rootId))).slice(0,32);
        if(scopes.length){for(const t of scopes)probed.add(model.key(id,t.rootId));vscode.postMessage({type:'backgroundDiscover',sessionId:id,scopes:scopes.slice(0,32).map(t=>({sessionId:id,rootId:t.rootId,anchorId:t.anchorId}))});}
    }
    function refresh(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw();});}
    window.addEventListener('message',event=>{
        const m=event.data;const observed=typeof m?.sessionId==='string'?host!.read(m.sessionId):undefined;if(observed?.session)observe(observed.id,observed.session);if(m?.type==='promptTaskStatus'&&typeof m.sessionId==='string'&&typeof m.rootId==='string'){
            if(observed?.session&&acceptsTaskNotice(observed.session.backgroundRounds,m.rootId,m.anchorId,m.terminal===true))model.status(m.sessionId,m.rootId,m.anchorId,['running','complete','attention'].includes(m.phase)?m.phase:'attention',m.terminal===true);persist();
        }
        refresh();
    });
    window.addEventListener('resize',refresh);target.__ocTaskTags={refresh};refresh();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
