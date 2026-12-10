import {TaskTags} from './model';
declare const vscode:{getState():Record<string,unknown>|undefined;setState(v:unknown):void;postMessage(v:unknown):void};
interface Message {id:string;role?:string;text?:string;meta?:Record<string,unknown>}
interface Session {timeline:string[];messagesById:Map<string,Message>;hiddenSet?:Set<string>;thinkingId?:string;lastTurnUserId?:string;clientKeyToServerId?:Map<string,string>;backgroundRounds?:Array<{rootId:string;anchorId:string;phase:string}>}
interface Host {read(sessionId?:string):{id:string;session?:Session};reveal(session:string,anchor:string):void}
const target=window as unknown as {__ocTaskTagsHost?:Host;__ocTaskTags?:{refresh():void}};
function mount(){
    const host=target.__ocTaskTagsHost,container=document.getElementById('prompt-task-tags');if(!host||!container)return;
    const model=new TaskTags(vscode.getState()?.promptTaskTags);let frame=0,last='',probed=new Set<string>();
    const persist=()=>vscode.setState({...vscode.getState(),promptTaskTags:model.save()});
    const resolve=(session:Session,root:string)=>root.startsWith('msg_')?root:session.clientKeyToServerId?.get(root)||[...session.messagesById.values()].find(m=>m.role==='user'&&m.meta?.clientId===root)?.id||root;
    function observe(id:string,session:Session){
        for(const t of [...model.entries.values()])if(t.sessionId===id)model.migrate(id,t.rootId,resolve(session,t.rootId));
        const user=session.lastTurnUserId&&resolve(session,session.lastTurnUserId),anchor=session.thinkingId;
        if(user&&anchor)model.start(id,user,anchor,session.messagesById.get(user)?.text||'Task');
        for(const r of session.backgroundRounds||[]){
            if(!session.timeline.includes(r.rootId)||session.hiddenSet?.has(r.rootId))continue;
            if(!['complete','failed'].includes(r.phase))model.start(id,r.rootId,r.anchorId,session.messagesById.get(r.rootId)?.text||'Task');
            model.status(id,r.rootId,r.anchorId,r.phase==='complete'?'complete':r.phase==='failed'?'attention':'running',['complete','failed'].includes(r.phase));
        }
    }
    function draw(){
        const {id,session}=host!.read();if(!session){container!.hidden=true;return;}
        observe(id,session);
        const user=session.lastTurnUserId&&resolve(session,session.lastTurnUserId),anchor=session.thinkingId;
        const header=document.querySelector('.session-header'),shield=document.getElementById('supervisor-toggle');
        if(header)container!.style.top=(Math.max(header.getBoundingClientRect().bottom,shield&&getComputedStyle(shield).display!=='none'?shield.getBoundingClientRect().bottom:0)+6)+'px';
        const all=model.visible(id).filter(t=>session.timeline.includes(t.rootId)&&!session.hiddenSet?.has(t.rootId));
        const shown=model.expanded?all:all.slice(0,3),signature=JSON.stringify([id,shown,all.length,model.expanded]);
        if(last===signature)return;last=signature;container!.hidden=!all.length;container!.replaceChildren();
        for(const tag of shown){
            const button=document.createElement('button');button.type='button';button.className='prompt-task-tag '+tag.phase;
            const label=document.createElement('span');label.className='task-tag-label';label.textContent=tag.label;button.append(label);
            const fullName=tag.title||tag.label;button.title=fullName+'\n'+(tag.terminal?'Result ready — click to view':tag.phase==='attention'?'Observation unavailable':'Task active');
            const enter=()=>{label.textContent=fullName;const distance=Math.max(0,label.scrollWidth-button.clientWidth+24);if(distance){label.style.setProperty('--task-tag-distance',-distance+'px');label.style.animationDuration=Math.max(4,distance/24)+'s';label.classList.add('task-tag-marquee');}};
            const leave=()=>{label.classList.remove('task-tag-marquee');label.textContent=tag.label;};
            button.onpointerenter=enter;button.onpointerleave=leave;button.onfocus=enter;button.onblur=leave;
            button.dataset.terminal=String(tag.terminal);button.setAttribute('aria-label',button.title);button.onclick=()=>{host!.reveal(tag.sessionId,tag.anchorId);model.click(tag);persist();last='';draw();};container!.append(button);
        }
        if(all.length>3){const toggle=document.createElement('button');toggle.type='button';toggle.className='prompt-task-tag task-tags-expand';toggle.textContent=model.expanded?'⌃ Collapse':`⌄ ${all.length-3} more`;toggle.setAttribute('aria-expanded',String(model.expanded));toggle.onclick=()=>{model.expanded=!model.expanded;persist();draw();};container!.append(toggle);}
        persist();
        const scopes=all.filter(t=>!t.terminal&&!(t.rootId===user&&anchor)&&t.rootId.startsWith('msg_')&&t.anchorId.startsWith('msg_')&&!probed.has(model.key(id,t.rootId))).slice(0,32);
        if(scopes.length){for(const t of scopes)probed.add(model.key(id,t.rootId));vscode.postMessage({type:'backgroundDiscover',sessionId:id,scopes:scopes.slice(0,32).map(t=>({sessionId:id,rootId:t.rootId,anchorId:t.anchorId}))});}
    }
    function refresh(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw();});}
    window.addEventListener('message',event=>{
        const m=event.data;const observed=typeof m?.sessionId==='string'?host!.read(m.sessionId):undefined;if(observed?.session)observe(observed.id,observed.session);if(m?.type==='promptTaskStatus'&&typeof m.sessionId==='string'&&typeof m.rootId==='string'){
            model.status(m.sessionId,m.rootId,m.anchorId,['running','complete','attention'].includes(m.phase)?m.phase:'attention',m.terminal===true);persist();
        }
        refresh();
    });
    window.addEventListener('resize',refresh);target.__ocTaskTags={refresh};refresh();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
