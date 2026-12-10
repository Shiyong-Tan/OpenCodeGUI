export type TaskPhase='running'|'complete'|'attention';
export interface TaskTag {sessionId:string;rootId:string;anchorId:string;label:string;title?:string;phase:TaskPhase;terminal:boolean;acknowledged:boolean;background?:boolean}
export function taskLabel(text:string){
    const line=text.split('\n').filter(s=>!s.trim().startsWith('>')).join(' ').replace(/[*_`#\[\]]/g,'').trim();
    if(/[\u3400-\u9fff]/.test(line.slice(0,16)))return line.replace(/^(请你|请|帮我|麻烦)/,'').slice(0,8)||'任务';
    const words=line.match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu)||[];
    const generic=new Set('please the a an to for of and can you could i would like given prepare create make help me us we our this that these those is are be with in on at from it its as by do does did have has had will should need want now then also use using implement check inspect review run test update add change fix get let lets following based task work code file files current currently previous previously existing latest new next last first second same different other another original just still already yet actually really very more most much many some any all each both only about regarding into through over under before after here there what why how whether which who when where again continue start finish done results result output outputs information details process thing things'.split(' '));
    const candidates=words.map((word,index)=>({word,index})).filter(w=>!generic.has(w.word.toLowerCase()));
    const acronym=candidates.find(w=>/^[A-Z][A-Z0-9]{1,}$/.test(w.word));
    if(acronym){
        // Keep the acronym with its nearest meaningful context, rather than
        // combining it with the first unrelated word elsewhere in the prompt.
        const neighbour=candidates.filter(w=>w.word.toLowerCase()!==acronym.word.toLowerCase())
            .sort((a,b)=>Math.abs(a.index-acronym.index)-Math.abs(b.index-acronym.index)||b.index-a.index)[0];
        return [acronym,...(neighbour?[neighbour]:[])].sort((a,b)=>a.index-b.index).map(w=>w.word).join(' ');
    }
    return [...new Map(candidates.map(w=>[w.word.toLowerCase(),w.word])).values()].slice(0,2).join(' ')||'Task';
}
export class TaskTags {
    readonly entries=new Map<string,TaskTag>();expanded=false;
    key(session:string,root:string){return JSON.stringify([session,root]);}
    constructor(saved:unknown){
        const v=saved as {entries?:unknown[];expanded?:boolean}|undefined;this.expanded=v?.expanded===true;
        if(Array.isArray(v?.entries))for(const value of v.entries.slice(-256)){
            const t=value as TaskTag;if(!t||!['sessionId','rootId','anchorId','label'].every(k=>typeof t[k as keyof TaskTag]==='string'&&String(t[k as keyof TaskTag]).length<=512)||!['running','complete','attention'].includes(t.phase))continue;
            this.entries.set(this.key(t.sessionId,t.rootId),{...t,title:typeof t.title==='string'?t.title.slice(0,512):t.label,label:taskLabel(t.title||t.label),terminal:t.terminal===true,acknowledged:t.acknowledged===true});
        }
    }
    start(sessionId:string,rootId:string,anchorId:string,text:string){
        if(!sessionId||!rootId||!anchorId)return;
        const key=this.key(sessionId,rootId),old=this.entries.get(key);
        if(old){if(!old.background){old.background=true;old.terminal=false;old.phase='running';}old.anchorId=anchorId;if(text!=='Task'){old.label=taskLabel(text);}return;}
        const title=text.split('\n').find(s=>s.trim()&&!s.trim().startsWith('>'))?.replace(/[*_`#]/g,'').trim().slice(0,256)||taskLabel(text);
        this.entries.set(key,{sessionId,rootId,anchorId,label:taskLabel(text),title,phase:'running',terminal:false,acknowledged:false,background:true});
        while(this.entries.size>256)this.entries.delete(this.entries.keys().next().value!);
    }
    migrate(session:string,from:string,to:string){
        if(from===to)return;const old=this.entries.get(this.key(session,from));if(!old)return;
        const existing=this.entries.get(this.key(session,to));this.entries.delete(this.key(session,from));
        this.entries.set(this.key(session,to),existing?{...existing,acknowledged:existing.acknowledged||old.acknowledged}:{...old,rootId:to});
    }
    status(session:string,root:string,anchor:string,phase:TaskPhase,terminal:boolean){
        const t=this.entries.get(this.key(session,root));if(!t)return;
        if(t.terminal&&!terminal)return;t.anchorId=anchor||t.anchorId;t.phase=phase;t.terminal=terminal;
    }
    click(tag:TaskTag){if(tag.terminal)tag.acknowledged=true;}
    dismiss(tag:TaskTag){tag.acknowledged=true;}
    visible(session:string){return [...this.entries.values()].filter(t=>t.sessionId===session&&t.background===true&&!t.acknowledged);}
    save(){return {entries:[...this.entries.values()],expanded:this.expanded};}
}
