import {appendBackgroundReports} from '../rendering/background-reports';
class Element {children:Element[]=[];style:Record<string,string>={};className='';textContent='';open=false;listeners:Record<string,()=>void>={};appendChild(v:Element){this.children.push(v);}addEventListener(k:string,f:()=>void){this.listeners[k]=f;}}
test('completed child reports expand lazily as evidence without pretending to be active subagents',()=>{
 const before=global.document;global.document={createElement:()=>new Element()} as unknown as Document;
 try{const parent=new Element(),render=jest.fn((body:HTMLElement,text:string)=>body.textContent=text);appendBackgroundReports(parent as unknown as HTMLElement,[{title:'Original task',text:'Actual evidence',outcome:'completed'}],render);
 const card=parent.children[0];expect(card.children[0].textContent).toBe('Original task · completed');expect(render).not.toHaveBeenCalled();card.open=true;card.listeners.toggle();card.listeners.toggle();expect(render).toHaveBeenCalledTimes(1);expect(card.children[1].textContent).toBe('Actual evidence');}finally{global.document=before;}
});
