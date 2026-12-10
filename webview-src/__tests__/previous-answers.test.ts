import { appendPreviousAnswers } from '../rendering/previous-answers';

class Element {
    children: Element[]=[];
    dataset: Record<string,string>={};
    attributes: Record<string,string>={};
    listeners: Record<string,()=>void>={};
    classes=new Set<string>();
    classList={add:(name:string)=>this.classes.add(name),toggle:(name:string,on:boolean)=>on?this.classes.add(name):this.classes.delete(name)};
    hidden=false; textContent=''; id=''; className=''; type='';
    append(...nodes:Element[]){this.children.push(...nodes);}
    appendChild(node:Element){this.append(node);}
    setAttribute(key:string,value:string){this.attributes[key]=value;}
    addEventListener(key:string,fn:()=>void){this.listeners[key]=fn;}
    click(){this.listeners.click();}
}
const answers=[{messageId:'msg_earlier',text:'Earlier formulas'},{messageId:'msg_other',text:'Earlier formulas'}];
function mount(owner:object,anchor='msg_anchor'){
    const bubble=new Element(),render=jest.fn((el:HTMLElement,a:{text:string})=>el.textContent=a.text);
    appendPreviousAnswers(bubble as unknown as HTMLElement,owner,anchor,answers,render);
    return {bubble,toggle:bubble.children[0],panel:bubble.children[1],render};
}
let originalDocument:Document;
beforeEach(()=>{originalDocument=global.document;global.document={createElement:()=>new Element()} as unknown as Document;});
afterEach(()=>{global.document=originalDocument;});
test('defaults collapsed, counts receipts by identity, renders rich text only on demand',()=>{
    const f=mount({});
    expect(f.toggle.textContent).toBe('\u25b8 see previous messages (2)');
    expect(f.panel.hidden).toBe(true);expect(f.render).not.toHaveBeenCalled();
    expect(f.toggle.attributes['aria-controls']).toBe(f.panel.id);
    f.toggle.click();
    expect(f.toggle.attributes['aria-expanded']).toBe('true');expect(f.panel.hidden).toBe(false);
    expect(f.panel.children.map(el=>el.dataset.previousAnswerId)).toEqual(['msg_earlier','msg_other']);
    expect(f.render).toHaveBeenCalledTimes(2);
    f.toggle.click();f.toggle.click();expect(f.render).toHaveBeenCalledTimes(2);
});
test('rerenders and switch-back retain expansion only for the owning session and anchor',()=>{
    const owner={};mount(owner).toggle.click();
    expect(mount(owner).panel.hidden).toBe(false);
    expect(mount({},'msg_anchor').panel.hidden).toBe(true);
    expect(mount(owner,'msg_different').panel.hidden).toBe(true);
    expect(mount(JSON.parse(JSON.stringify(owner))).panel.hidden).toBe(true);
});
test('no previous receipts means no control and no reserved space',()=>{
    const bubble=new Element();appendPreviousAnswers(bubble as unknown as HTMLElement,{},'msg_a',[],jest.fn());
    expect(bubble.children).toEqual([]);expect(bubble.classes.size).toBe(0);
});
