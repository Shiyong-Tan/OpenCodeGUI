import { PanelBackdrop, PANEL_SURFACES } from './panel-backdrop';
import { panelOpacity, parseColor, rgb } from './panel-contrast-policy';
interface Surface { opacity:number; ownStyle?:string; pending?:number; since?:number; animation?:Animation }

/** Owns per-surface contrast only. No session, layout, scrolling, visibility,
 * snapshot or preference writes; disposal restores the stylesheet's base. */
export function mountPanelContrast(win:Window,doc:Document):()=>void {
    const surfaces=new Map<HTMLElement,Surface>(),backdrop=new PanelBackdrop(doc,win);
    const probe=doc.createElement('span');probe.setAttribute('aria-hidden','true');
    probe.style.cssText='position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;background:var(--vscode-editor-background,#202020);color:var(--vscode-descriptionForeground,var(--vscode-foreground,#ccc))';
    doc.body.appendChild(probe);
    const reduce=win.matchMedia('(prefers-reduced-transparency: reduce)'),forced=win.matchMedia('(forced-colors: active)'),motion=win.matchMedia('(prefers-reduced-motion: reduce)');
    let timer:number|undefined,due=Infinity,scrollTimer:number|undefined,scrolling=false,disposed=false,visible=false,lastRead=0,baseline=.5;
    const styleText=(el:HTMLElement)=>el.getAttribute('style')??'';
    function schedule(delay=80){
        if(disposed||doc.hidden)return;delay=Math.max(delay,200-(Date.now()-lastRead));const next=Date.now()+delay;if(timer!==undefined&&due<=next)return;
        if(timer!==undefined)win.clearTimeout(timer);due=next;timer=win.setTimeout(()=>{timer=undefined;due=Infinity;refresh();},delay);
    }
    const resize=typeof ResizeObserver==='function'?new ResizeObserver(()=>schedule()):undefined;
    function reset(el:HTMLElement,state:Surface){state.animation?.cancel();state.animation=undefined;el.style.removeProperty('--oc-panel-background');state.ownStyle=styleText(el);state.opacity=baseline;state.pending=undefined;}
    function refresh(){
        lastRead=Date.now();visible=false;
        const candidates=Array.from(doc.querySelectorAll<HTMLElement>(PANEL_SURFACES));
        for(const [el,state] of surfaces)if(!el.isConnected){state.animation?.cancel();resize?.unobserve(el);surfaces.delete(el);}
        const css=win.getComputedStyle(probe),base=parseColor(css.backgroundColor),muted=parseColor(css.color);
        const declared=parseFloat(css.getPropertyValue('--oc-panel-base-opacity'))/100;
        baseline=Number.isFinite(declared)&&declared>=0&&declared<=1?declared:.5;
        const cssApi=(win as Window&{CSS?:{supports(property:string,value:string):boolean}}).CSS;
        const enabled=!reduce.matches&&!forced.matches&&cssApi?.supports('background','color-mix(in srgb, black, transparent)')&&cssApi?.supports('backdrop-filter','blur(1px)');
        const sample=backdrop.reader(),writes:Array<()=>void>=[];
        for(const el of candidates.slice(0,32)){
            let state=surfaces.get(el);if(!state){state={opacity:baseline};surfaces.set(el,state);resize?.observe(el);}
            const s=state;
            if(!enabled||!base){if(el.style.getPropertyValue('--oc-panel-background'))writes.push(()=>reset(el,s));continue;}
            const rect=el.getBoundingClientRect(),own=win.getComputedStyle(el);
            if(el.hidden||el.getAttribute('aria-hidden')==='true'||own.display==='none'||own.visibility==='hidden'||!rect.width||!rect.height){
                if(s.opacity!==baseline||s.animation)writes.push(()=>reset(el,s));
                continue;
            }
            visible=true;
            // Sliding panes can move without resizing or mutating their DOM.
            // Observe their final backdrop without owning/cancelling that motion.
            if(typeof el.getAnimations==='function'&&el.getAnimations().some(a=>a!==s.animation&&a.playState==='running'))schedule(200);
            const foreground=parseColor(own.color);if(!foreground)continue;
            const theme=rgb(base),desired=panelOpacity(theme,[foreground,...(muted?[muted]:[])],sample(el,theme),baseline);
            if(desired===s.opacity){s.pending=undefined;continue;}
            if(desired<s.opacity){
                if(scrolling)continue;
                if(s.pending!==desired){s.pending=desired;s.since=Date.now();schedule(500);continue;}
                const remaining=500-(Date.now()-(s.since??Date.now()));if(remaining>0){schedule(remaining);continue;}
            }
            const before=own.backgroundColor;
            writes.push(()=>{
                s.animation?.cancel();s.animation=undefined;s.opacity=desired;s.pending=undefined;
                el.style.setProperty('--oc-panel-background',`color-mix(in srgb, var(--vscode-editor-background, #202020) ${Math.round(desired*100)}%, transparent)`);
                s.ownStyle=styleText(el);
                if(!motion.matches&&typeof el.animate==='function'){
                    const animation=el.animate([{backgroundColor:before},{backgroundColor:win.getComputedStyle(el).backgroundColor}],{duration:160,easing:'ease-out'});s.animation=animation;
                    void animation.finished.catch(()=>undefined).then(()=>{if(s.animation===animation)s.animation=undefined;});
                }
            });
        }
        writes.forEach(write=>write());
    }
    const mutations=new MutationObserver(records=>{
        if(records.some(r=>{
            if(r.target===probe)return false;
            const el=r.target instanceof Element?r.target:r.target.parentElement;if(!el)return true;
            const surface=el.closest<HTMLElement>(PANEL_SURFACES);
            if(surface&&el!==surface)return false;
            if(surface&&r.type==='attributes'&&r.attributeName==='style'&&surfaces.get(surface)?.ownStyle===styleText(surface))return false;
            if(!visible&&!surface&&el!==doc.body){
                if(r.type==='attributes')return !!el.querySelector(PANEL_SURFACES);
                return Array.from(r.addedNodes).some(node=>node instanceof Element&&(node.matches(PANEL_SURFACES)||!!node.querySelector(PANEL_SURFACES)));
            }
            return true;
        }))schedule();
    });
    mutations.observe(doc.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden','open','aria-hidden','src','srcset','data-vscode-theme-id','data-vscode-theme-kind']});
    function onScroll(event:Event){
        if(!visible)return;
        if(event.target instanceof Element&&event.target.closest(PANEL_SURFACES))return;
        scrolling=true;if(scrollTimer!==undefined)win.clearTimeout(scrollTimer);
        scrollTimer=win.setTimeout(()=>{scrolling=false;schedule(0);},180);schedule(120);
    }
    const onChange=()=>schedule(0),onLayout=()=>schedule();
    win.addEventListener('scroll',onScroll,{capture:true,passive:true});win.addEventListener('resize',onLayout);
    doc.addEventListener('load',onLayout,true);doc.addEventListener('visibilitychange',onChange);
    for(const media of [reduce,forced,motion])media.addEventListener('change',onChange);
    schedule(0);
    return()=>{disposed=true;if(timer!==undefined)win.clearTimeout(timer);if(scrollTimer!==undefined)win.clearTimeout(scrollTimer);
        mutations.disconnect();resize?.disconnect();win.removeEventListener('scroll',onScroll,true);win.removeEventListener('resize',onLayout);
        doc.removeEventListener('load',onLayout,true);doc.removeEventListener('visibilitychange',onChange);
        for(const media of [reduce,forced,motion])media.removeEventListener('change',onChange);
        for(const [el,state] of surfaces)reset(el,state);surfaces.clear();probe.remove();
    };
}
