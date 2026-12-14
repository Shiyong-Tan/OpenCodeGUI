import { taskLabel, taskCaption } from './label';
export { taskLabel } from './label';
export type TaskPhase='running'|'complete'|'attention';
export interface TaskTag {sessionId:string;rootId:string;anchorId:string;label:string;title?:string;labelSource?:string;captionVersion?:number;labelLocked?:boolean;phase:TaskPhase;terminal:boolean;acknowledged:boolean;background?:boolean}
interface AcceptedRound {rootId:string;anchorId:string;phase:string}
/** Transport notices cannot outrun the receipt used to render the bubble. */
export function acceptsTaskNotice(rounds:readonly AcceptedRound[]|undefined,root:string,anchor:string,terminal:boolean):boolean{
    const round=rounds?.find(r=>r.rootId===root);
    return !round||round.anchorId===anchor&&(!terminal||['complete','failed'].includes(round.phase));
}
export class TaskTags {
    readonly entries=new Map<string,TaskTag>();expanded=false;
    key(session:string,root:string){return JSON.stringify([session,root]);}
    constructor(saved:unknown){
        const v=saved as {entries?:unknown[];expanded?:boolean}|undefined;this.expanded=v?.expanded===true;
        if(Array.isArray(v?.entries))for(const value of v.entries.slice(-256)){
            const t=value as TaskTag;if(!t||!['sessionId','rootId','anchorId','label'].every(k=>typeof t[k as keyof TaskTag]==='string'&&String(t[k as keyof TaskTag]).length<=512)||!['running','complete','attention'].includes(t.phase))continue;
            const source=typeof t.labelSource==='string'?t.labelSource.slice(0,4096):typeof t.title==='string'?t.title:t.label;
            this.entries.set(this.key(t.sessionId,t.rootId),{...t,title:typeof t.title==='string'?t.title.slice(0,512):t.label,labelSource:source,label:t.captionVersion===3?t.label:taskCaption(source).label,captionVersion:3,labelLocked:t.captionVersion===3?t.labelLocked===true:false,terminal:t.terminal===true,acknowledged:t.acknowledged===true});
        }
    }
    start(sessionId:string,rootId:string,anchorId:string,text:string,titles:readonly string[]=[]){
        if(!sessionId||!rootId||!anchorId)return;
        const key=this.key(sessionId,rootId),old=this.entries.get(key);
        const labelSource=text.slice(0,4096),caption=taskCaption(text,titles);
        const title=labelSource.split('\n').filter(s=>s.trim()&&!s.trim().startsWith('>')).join(' ').replace(/[*_`#]/g,'').replace(/\s+/g,' ').trim().slice(0,512)||taskLabel(text);
        if(old){if(!old.background){old.background=true;old.terminal=false;old.phase='running';}old.anchorId=anchorId;if(!old.labelLocked){old.label=caption.label;old.labelLocked=caption.locked;old.captionVersion=3;}if(text!=='Task'&&old.labelSource!==labelSource){old.labelSource=labelSource;old.title=title;}return;}
        this.entries.set(key,{sessionId,rootId,anchorId,label:caption.label,labelSource,title,captionVersion:3,labelLocked:caption.locked,phase:'running',terminal:false,acknowledged:false,background:true});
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
    reconcile(session:string,root:string,anchor:string,phase:TaskPhase,terminal:boolean){
        const t=this.entries.get(this.key(session,root));if(!t)return;
        // Accepted session receipts outrank notices cached by an older GUI.
        t.anchorId=anchor;t.phase=phase;t.terminal=terminal;
    }
    dismiss(tag:TaskTag){tag.acknowledged=true;}
    visible(session:string){return [...this.entries.values()].filter(t=>t.sessionId===session&&t.background===true&&!t.acknowledged);}
    save(){return {entries:[...this.entries.values()],expanded:this.expanded};}
}
