import {appendBackgroundReports,backgroundReportBody} from '../rendering/background-reports';
class Element {children:Element[]=[];style:Record<string,string>={};dataset:Record<string,string>={};className='';textContent='';open=false;listeners:Record<string,()=>void>={};appendChild(v:Element){this.children.push(v);}addEventListener(k:string,f:()=>void){this.listeners[k]=f;}setAttribute(){}}
test('completed child evidence uses a separate status badge and expands lazily with readable report text',()=>{
 const before=global.document;global.document={createElement:()=>new Element()} as unknown as Document;
 try{const parent=new Element(),render=jest.fn((body:HTMLElement,text:string)=>body.textContent=text);appendBackgroundReports(parent as unknown as HTMLElement,[{sessionId:'ses_child',title:'Original task',text:'<subagent sessionID="ses_child" state="completed">\nActual evidence\n</subagent>',outcome:'completed'}],render);
 const card=parent.children[0],header=card.children[0];expect(header.children[1].textContent).toBe('Original task');expect(header.children[2].textContent).toBe('Finished');expect(render).not.toHaveBeenCalled();card.open=true;card.listeners.toggle();card.listeners.toggle();expect(render).toHaveBeenCalledTimes(1);expect(card.children[1].textContent).toBe('Actual evidence');expect(card.children[1].className).toBe('background-report-body');}finally{global.document=before;}
});
test('only the verified child wrapper is removed, preserving Markdown, math and quoted markup',()=>{
 const inner='**Evidence**\n\n$\\lambda=10^{-3}$\n\n[file](report.md)';
 expect(backgroundReportBody('<subagent sessionID="ses_A" state="completed">\n'+inner+'\n</subagent>','ses_A')).toBe(inner);
 const foreign='<subagent sessionID="ses_B">Other</subagent>';expect(backgroundReportBody(foreign,'ses_A')).toBe(foreign);
 const quoted='Example: '+foreign;expect(backgroundReportBody(quoted,'ses_B')).toBe(quoted);
});
