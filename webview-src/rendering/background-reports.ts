import type { BackgroundReport } from '../../src/background/BackgroundProtocol';
/** Terminal child evidence is shown as evidence, never as a main-agent final. */
export function appendBackgroundReports(container:HTMLElement,values:unknown,render:(body:HTMLElement,text:string)=>void):void {
    if(!Array.isArray(values))return;
    for(const report of values.slice(0,128) as BackgroundReport[]){
        if(!report||typeof report.text!=='string'||typeof report.title!=='string')continue;
        const details=document.createElement('details'),summary=document.createElement('summary');
        details.className='background-report';details.style.marginTop='12px';
        summary.textContent=report.title+' · '+report.outcome;summary.style.cursor='pointer';
        details.appendChild(summary);
        const body=document.createElement('div');body.className='subagent-inline-text';details.appendChild(body);
        let mounted=false;details.addEventListener('toggle',()=>{if(details.open&&!mounted){render(body,report.text||'Report delivered without a text payload.');mounted=true;}});
        container.appendChild(details);
    }
}
