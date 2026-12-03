import type { SideView } from '../../src/side-question/SideQuestionProtocol';
export class SideQuestionState {
    readonly threads=new Map<string,SideView>();readonly removed=new Set<string>();activeId='';
    receive(value:unknown,select=false):boolean {
        const t=value as SideView;
        if(!t||typeof t.id!=='string'||!/^side_[\w-]{1,100}$/.test(t.id)||this.removed.has(t.id)||typeof t.title!=='string'||
            !Number.isSafeInteger(t.revision)||typeof t.running!=='boolean'||typeof t.source?.quote!=='string'||typeof t.source?.sessionId!=='string'||typeof t.source?.messageId!=='string'||
            !Array.isArray(t.messages)||t.messages.some(m=>!m||typeof m.id!=='string'||typeof m.text!=='string'||!['user','assistant'].includes(m.role)))return false;
        const old=this.threads.get(t.id);if(old&&old.revision>t.revision)return false;
        this.threads.set(t.id,t);if(select||!this.activeId)this.activeId=t.id;return true;
    }
    remove(id:string){this.removed.add(id);this.threads.delete(id);if(this.activeId===id)this.activeId=[...this.threads.keys()].at(-1)||'';}
    get active(){return this.threads.get(this.activeId);}
    get newestFirst(){return [...this.threads.values()].reverse();}
}
