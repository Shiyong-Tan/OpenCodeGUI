export type TaskPhase='running'|'complete'|'attention';
export interface TaskTag {sessionId:string;rootId:string;anchorId:string;label:string;title?:string;phase:TaskPhase;terminal:boolean;acknowledged:boolean}
export function taskLabel(text:string){
    const line=text.split('\n').filter(s=>!s.trim().startsWith('>')).join(' ').replace(/[*_`#\[\]]/g,'').trim();
    if(/[\u3400-\u9fff]/.test(line.slice(0,16)))return line.replace(/^(请你|请|帮我|麻烦)/,'').slice(0,8)||'任务';
    const words=line.match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)||[];
    return words.filter(w=>!['please','the','a','an','to','for','of','and','can','you','could','i','would','like'].includes(w.toLowerCase())).slice(0,2).join(' ')||'Task';
}
export class TaskTags {
    readonly entries=new Map<string,TaskTag>();expanded=false;
    key(session:string,root:string){return JSON.stringify([session,root]);}
    constructor(saved:unknown){
        const v=saved as {entries?:unknown[];expanded?:boolean}|undefined;this.expanded=v?.expanded===true;
        if(Array.isArray(v?.entries))for(const value of v.entries.slice(-256)){
            const t=value as TaskTag;if(!t||!['sessionId','rootId','anchorId','label'].every(k=>typeof t[k as keyof TaskTag]==='string'&&String(t[k as keyof TaskTag]).length<=512)||!['running','complete','attention'].includes(t.phase))continue;
            this.entries.set(this.key(t.sessionId,t.rootId),{...t,title:typeof t.title==='string'?t.title.slice(0,512):t.label,terminal:t.terminal===true,acknowledged:t.acknowledged===true});
        }
    }
    start(sessionId:string,rootId:string,anchorId:string,text:string){
        if(!sessionId||!rootId||!anchorId)return;
        const key=this.key(sessionId,rootId),old=this.entries.get(key);
        if(old){old.anchorId=anchorId;return;}
        const title=text.split('\n').find(s=>s.trim()&&!s.trim().startsWith('>'))?.replace(/[*_`#]/g,'').trim().slice(0,256)||taskLabel(text);
        this.entries.set(key,{sessionId,rootId,anchorId,label:taskLabel(text),title,phase:'running',terminal:false,acknowledged:false});
        while(this.entries.size>256)this.entries.delete(this.entries.keys().next().value!);
    }
    migrate(session:string,from:string,to:string){
        if(from===to)return;const old=this.entries.get(this.key(session,from));if(!old)return;
        const existing=this.entries.get(this.key(session,to));this.entries.delete(this.key(session,from));
        this.entries.set(this.key(session,to),existing||{...old,rootId:to});
    }
    status(session:string,root:string,anchor:string,phase:TaskPhase,terminal:boolean){
        const t=this.entries.get(this.key(session,root));if(!t)return;
        if(t.terminal&&!terminal)return;t.anchorId=anchor||t.anchorId;t.phase=phase;t.terminal=terminal;
    }
    click(tag:TaskTag){if(tag.terminal)tag.acknowledged=true;}
    visible(session:string){return [...this.entries.values()].filter(t=>t.sessionId===session&&!t.acknowledged);}
    save(){return {entries:[...this.entries.values()],expanded:this.expanded};}
}
