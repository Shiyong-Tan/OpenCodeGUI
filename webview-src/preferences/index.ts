import { TemporaryHistory } from './temporary-history';
import { mountPanelContrast } from './panel-contrast';
import type { UiPreferences } from '../../src/preferences/UiPreferences';
declare const vscode:{postMessage(value:unknown):void};
interface Host {refresh():void}
const history=new TemporaryHistory();let settings:UiPreferences={autoOpenDiff:true,temporaryHistory:false};
const target=window as unknown as {__ocUiPreferences?:unknown;__ocUiPreferencesHost?:Host};
target.__ocUiPreferences={history,project:<T extends Parameters<TemporaryHistory['project']>[1]>(sessionId:string,message:T)=>history.project(sessionId,message,settings.temporaryHistory)};
function mount(){
    const button=document.getElementById('ui-settings-toggle'),host=target.__ocUiPreferencesHost;if(!button||!host)return;
    const panel=document.createElement('div');panel.className='ui-settings-panel';panel.hidden=true;panel.setAttribute('role','region');panel.setAttribute('aria-label','Chat settings');
    panel.innerHTML='<label><span>Auto-open code diff<small>Open a diff editor when the assistant changes files.</small></span><input type="checkbox" role="switch" data-setting="autoOpenDiff"></label><label><span>Keep temporary replies<small>Show earlier temporary text while working. Final replies always replace it.</small></span><input type="checkbox" role="switch" data-setting="temporaryHistory"></label><div class="ui-settings-error" role="status"></div>';
    document.body.appendChild(panel);
    const supervisor=document.getElementById('supervisor-settings-slot');if(supervisor){panel.prepend(supervisor);supervisor.hidden=false;}
    const inputs=Array.from(panel.querySelectorAll<HTMLInputElement>('input[data-setting]'));
    function position(){const r=button!.getBoundingClientRect();panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,r.right-panel.offsetWidth))+'px';panel.style.top=r.bottom+6+'px';}
    function open(value:boolean){panel.hidden=!value;button!.setAttribute('aria-expanded',String(value));if(value)position();}
    button.onclick=()=>open(panel.hidden);
    document.addEventListener('pointerdown',e=>{if(!panel.hidden&&!panel.contains(e.target as Node)&&!button.contains(e.target as Node))open(false);});
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();open(false);button.focus();}});
    window.addEventListener('resize',()=>{if(!panel.hidden)position();});
    for(const input of inputs)input.onchange=()=>{input.disabled=true;vscode.postMessage({type:'setUiPreference',key:input.dataset.setting,value:input.checked});};
    window.addEventListener('message',event=>{
        const v=event.data;if(v?.type!=='uiPreferences')return;
        if(typeof v.preferences?.autoOpenDiff==='boolean'&&typeof v.preferences?.temporaryHistory==='boolean')settings={...v.preferences};
        for(const input of inputs){input.checked=settings[input.dataset.setting as keyof UiPreferences];input.disabled=false;}
        panel.querySelector('.ui-settings-error')!.textContent=typeof v.error==='string'?v.error:'';host.refresh();
    });
    for(const input of inputs)input.checked=settings[input.dataset.setting as keyof UiPreferences];
    vscode.postMessage({type:'getUiPreferences'});
}
function initialize(){mountPanelContrast(window,document);mount();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
