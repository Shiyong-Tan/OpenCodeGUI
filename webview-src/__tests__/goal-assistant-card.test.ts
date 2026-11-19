import { GoalAssistantCardProjection } from '../goal/assistant-card';
import type { GoalProgress } from '../goal/progress';
class Node {
    className='';dataset:Record<string,string>={};children:Node[]=[];parent:Node|null=null;
    get firstChild(){return this.children[0]||null;}
    matches(selector:string){return selector.startsWith('.message.bot')?this.className==='message bot'&&!!this.dataset.messageId:this.className===selector.slice(1);}
    querySelector(selector:string):Node|null{
        if(selector.startsWith(':scope > '))return this.children.find(n=>n.matches(selector.slice(9)))||null;
        for(const n of this.children){if(n.matches(selector))return n;const found=n.querySelector(selector);if(found)return found;}return null;
    }
    insertBefore(node:Node,_before:Node|null){node.parent=this;this.children.unshift(node);}
    appendChild(node:Node){node.parent=this;this.children.push(node);}
}
function fixture(){
    let scope:{sessionId:string;goalId:string;messageId:string;activity:boolean}|undefined={sessionId:'ses_A',goalId:'goal_A',messageId:'msg_reply',activity:true};
    const create=jest.fn(()=>{const element=new Node(),badge=new Node();element.className='oc-goal-live';badge.className='oc-goal-badge';return {element,badge} as unknown as GoalProgress;});
    const projection=new GoalAssistantCardProjection(()=>scope,(_s,id)=>id==='tmp:reply'?'msg_reply':id,create);
    const root=(id='msg_reply')=>{const row=new Node(),bubble=new Node(),content=new Node();row.className='message-row bot';bubble.className='message bot';bubble.dataset.messageId=id;content.className='message-content';row.appendChild(bubble);bubble.appendChild(content);return {row,bubble,content};};
    return {projection,create,root,scope(value:typeof scope){scope=value;}};
}
test('detached assistant candidates contain their own badge and activity before measurement, without moving accepted nodes',()=>{
    const f=fixture(),accepted=f.root(),candidate=f.root('tmp:reply');
    f.projection.prepare(accepted.row as unknown as HTMLElement,'ses_A');const live=f.projection.adopt(accepted.bubble as unknown as HTMLElement,'goal_A')!;
    f.projection.prepare(candidate.row as unknown as HTMLElement,'ses_A');
    const next=f.projection.adopt(candidate.bubble as unknown as HTMLElement,'goal_A')!;
    expect(next).not.toBe(live);expect((live.element as unknown as Node).parent).toBe(accepted.content);
    expect((live.badge as unknown as Node).parent).toBe(accepted.bubble);
    expect((next.element as unknown as Node).parent).toBe(candidate.content);
    f.projection.prepare(candidate.row as unknown as HTMLElement,'ses_A');expect(f.create).toHaveBeenCalledTimes(2);
    expect(f.projection.adopt(candidate.bubble as unknown as HTMLElement,'goal_B')).toBeUndefined();
});
test('foreign sessions, unrelated or nested bubbles and absent native Goal ownership remain untouched',()=>{
    const f=fixture(),other=f.root('msg_other'),foreign=f.root(),nested=f.root(),wrapper=new Node();
    wrapper.appendChild(nested.row);
    f.projection.prepare(other.row as unknown as HTMLElement,'ses_A');f.projection.prepare(foreign.row as unknown as HTMLElement,'ses_B');
    f.projection.prepare(wrapper as unknown as HTMLElement,'ses_A');f.scope(undefined);f.projection.prepare(nested.row as unknown as HTMLElement,'ses_A');
    expect(f.create).not.toHaveBeenCalled();
});
test('foreground activity prepares only the badge; the ordinary tool renderer retains ownership of tools',()=>{
    const f=fixture();f.scope({sessionId:'ses_A',goalId:'goal_A',messageId:'msg_reply',activity:false});
    const target=f.root();f.projection.prepare(target.row as unknown as HTMLElement,'ses_A');
    expect(target.bubble.children[0].className).toBe('oc-goal-badge');expect(target.content.children).toHaveLength(0);
});
