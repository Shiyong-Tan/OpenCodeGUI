/** All side discussions share one disclosure preference for the lifetime of the view. */
export function bindExcerptVisibility(details:HTMLDetailsElement, saved:boolean|undefined, persist:()=>void){
    details.open=saved??true;
    details.addEventListener('toggle',persist);
}

/** Animation owns visibility only; main-view layout changes once per explicit toggle. */
export class SidePanelVisibility {
    private requested:boolean|undefined;private animation:Animation|undefined;private epoch=0;
    private timer:number|undefined;
    constructor(private readonly panel:HTMLElement,private readonly win:Window){}
    set(open:boolean){
        if(this.requested===open)return;
        const first=this.requested===undefined;this.requested=open;const epoch=++this.epoch;
        if(this.timer!==undefined)this.win.clearTimeout(this.timer);
        const wasHidden=this.panel.hidden,style=this.win.getComputedStyle(this.panel);
        const from={transform:wasHidden?'translateX(calc(100% + 16px))':style.transform,opacity:wasHidden?'0':style.opacity};
        this.animation?.cancel();this.panel.inert=!open;this.panel.setAttribute('aria-hidden',String(!open));
        if(first||this.win.matchMedia('(prefers-reduced-motion: reduce)').matches||typeof this.panel.animate!=='function'){this.panel.hidden=!open;return;}
        this.panel.hidden=false;
        const animation=this.panel.animate([from,{transform:open?'translateX(0)':'translateX(calc(100% + 16px))',opacity:open?'1':'0'}],{duration:180,easing:'cubic-bezier(.2,.8,.2,1)',fill:'both'});
        this.animation=animation;
        const finish=()=>{if(this.epoch!==epoch||this.animation!==animation)return;this.panel.hidden=!open;this.animation=undefined;this.win.clearTimeout(this.timer);this.timer=undefined;animation.cancel();};
        // Backgrounded Webviews can defer animation completion events indefinitely.
        this.timer=this.win.setTimeout(finish,200);
        void animation.finished.then(finish).catch(()=>undefined);
    }
}
