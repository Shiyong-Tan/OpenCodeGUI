import type { BackgroundReport } from '../../src/background/BackgroundProtocol';
/** Remove only the native envelope for this exact child; preserve the report body. */
export function backgroundReportBody(text:string,sessionId:string):string {
    const wrapper=/^\s*<subagent\b([^>]*)>\s*([\s\S]*?)\s*<\/subagent>\s*$/i.exec(text);
    const id=wrapper&&/\bsessionID\s*=\s*["']([^"']+)["']/i.exec(wrapper[1]);
    return id?.[1]===sessionId?wrapper![2]:text;
}
/** Terminal child evidence remains distinct from a main-agent final. */
export function appendBackgroundReports(container:HTMLElement,values:unknown,render:(body:HTMLElement,text:string)=>void):void {
    if(!Array.isArray(values))return;
    for(const report of values.slice(0,128) as BackgroundReport[]){
        if(!report||typeof report.text!=='string'||typeof report.title!=='string')continue;
        const details=document.createElement('details'),summary=document.createElement('summary');
        details.className='background-report';
        const arrow=document.createElement('span');arrow.className='background-report-chevron';arrow.textContent='\u203a';arrow.setAttribute('aria-hidden','true');
        const title=document.createElement('span');title.className='background-report-title';title.textContent=report.title;
        const status=document.createElement('span');status.className='background-report-status';
        status.dataset.outcome=report.outcome;status.textContent=report.outcome==='failed'?'Failed':['cancelled','interrupted'].includes(report.outcome)?'Cancelled':'Finished';
        summary.appendChild(arrow);summary.appendChild(title);summary.appendChild(status);details.appendChild(summary);
        const body=document.createElement('div');body.className='background-report-body';details.appendChild(body);
        let mounted=false;details.addEventListener('toggle',()=>{if(details.open&&!mounted){render(body,backgroundReportBody(report.text,report.sessionId)||'Report delivered without a text payload.');mounted=true;}});
        container.appendChild(details);
    }
}
