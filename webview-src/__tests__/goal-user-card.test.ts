import vm from 'vm';
import { GoalUserCardProjection } from '../goal/user-card';
const { extractCurrentMainFunction } = require('../../scripts/chat-window-adaptive-range-harness');
class Node {
    className=''; dataset: Record<string,string>={}; children: Node[]=[]; parent: Node|null=null; connected=false;
    onclick?: (this: Node,event: unknown)=>void;
    get isConnected(): boolean { return this.connected || !!this.parent?.isConnected; }
    get firstChild() { return this.children[0]||null; }
    matches(selector: string): boolean { return selector==='.message.user[data-message-id]' ? this.className==='message user'&&!!this.dataset.messageId : selector==='.oc-goal[data-goal-card-goal]' ? this.className==='oc-goal'&&!!this.dataset.goalCardGoal : selector==='button' ? this.className==='button' : this.className.split(' ').includes(selector.slice(1)); }
    querySelectorAll(selector: string): Node[] { return this.children.flatMap(c=>[...(c.matches(selector)?[c]:[]),...c.querySelectorAll(selector)]); }
    querySelector(selector: string): Node|null { return selector.startsWith(':scope > ') ? this.children.find(c=>c.matches(selector.slice(9)))||null : this.querySelectorAll(selector)[0]||null; }
    insertBefore(child: Node,_before: Node|null) { child.parent=this; this.children.unshift(child); }
    append(child: Node) { child.parent=this; this.children.push(child); }
    cloneNode(): Node { const n=new Node();n.className=this.className;n.dataset={...this.dataset};for(const c of this.children)n.append(c.cloneNode());return n; }
}
function fixture() {
    const live=new Node();live.connected=true;
    const card=new Node();card.className='oc-goal';card.dataset.goalCardGoal='goal_A';live.append(card);
    const button=new Node();button.className='button';button.onclick=jest.fn();card.append(button);
    let scope: {sessionId:string;goalId:string;rootId:string;card:HTMLElement}|undefined={sessionId:'ses_A',goalId:'goal_A',rootId:'msg_goal',card:card as unknown as HTMLElement};
    const projection=new GoalUserCardProjection(()=>scope,(_s,id)=>id==='local-goal'?'msg_goal':id);
    const root=(id='msg_goal')=>{const row=new Node();row.className='message user';row.dataset.messageId=id;const content=new Node();content.className='message-content';row.append(content);return row;};
    return { live,card,button,projection,root,scope(value: typeof scope){scope=value;} };
}
test('preparing or aborting a candidate leaves accepted nodes in place; published controls retain scoped behavior',()=>{
    const f=fixture(),candidate=f.root('local-goal');f.projection.prepare(candidate as unknown as HTMLElement,'ses_A');
    const clone=candidate.querySelector('.oc-goal')!;expect(clone).not.toBe(f.card);expect(f.card.parent).toBe(f.live);
    const button=clone.querySelector('button')!;button.onclick!.call(button,{});expect(f.button.onclick).not.toHaveBeenCalled();
    candidate.connected=true;button.onclick!.call(button,{});expect(f.button.onclick).toHaveBeenCalledTimes(1);
    f.scope(undefined);button.onclick!.call(button,{});expect(f.button.onclick).toHaveBeenCalledTimes(1);
});
test('unrelated identities, another selected session and duplicate preparation cannot acquire Goal cards',()=>{
    const f=fixture(),other=f.root('msg_other'),foreign=f.root();
    f.projection.prepare(other as unknown as HTMLElement,'ses_A');f.projection.prepare(foreign as unknown as HTMLElement,'ses_B');
    expect(other.querySelector('.oc-goal')).toBeNull();expect(foreign.querySelector('.oc-goal')).toBeNull();
    const nested=new Node(),wrapper=new Node();nested.append(wrapper);wrapper.append(f.root());f.projection.prepare(nested as unknown as HTMLElement,'ses_A');expect(nested.querySelector('.oc-goal')).toBeNull();
    const row=f.root();f.projection.prepare(row as unknown as HTMLElement,'ses_A');f.projection.prepare(row as unknown as HTMLElement,'ses_A');expect(row.querySelectorAll('.oc-goal')).toHaveLength(1);
});
test('actual root insertion prepares Goal content before capture or admission measurements',()=>{
    const order: string[]=[],capture={appendChild:()=>order.push('capture')};
    const context=vm.createContext({window:{__ocGoalPrepareRoot:()=>order.push('prepare')},activeSessionId:'ses_A',keyedChatRenderCapture:capture,
        preflightChatRenderRootAdmission:()=>{order.push('measure');return {allowed:false};}});
    vm.runInContext(extractCurrentMainFunction('    function appendChatRenderRoot('),context);
    context.appendChatRenderRoot({});expect(order).toEqual(['prepare','capture']);order.length=0;context.keyedChatRenderCapture=null;
    expect(context.appendChatRenderRoot({})).toBe(false);expect(order).toEqual(['prepare','measure']);
});
