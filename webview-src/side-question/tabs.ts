/** Owns horizontal tab-strip navigation only; discussion identity stays in SideQuestionState. */
export function mountSideTabs(win:Window,viewport:HTMLElement,previous:HTMLButtonElement,next:HTMLButtonElement){
    function refresh(reveal=false){
        if(reveal){
            const active=viewport.querySelector<HTMLElement>('[aria-selected="true"]');
            if(active){
                const frame=viewport.getBoundingClientRect(),item=active.getBoundingClientRect();
                if(item.left<frame.left)viewport.scrollLeft+=item.left-frame.left;
                else if(item.right>frame.right)viewport.scrollLeft+=item.right-frame.right;
            }
        }
        previous.disabled=viewport.scrollLeft<=1;
        next.disabled=viewport.scrollLeft+viewport.clientWidth>=viewport.scrollWidth-1;
    }
    function move(direction:number){
        viewport.scrollBy({left:direction*Math.max(120,viewport.clientWidth*.75),behavior:win.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }
    previous.onclick=()=>move(-1);next.onclick=()=>move(1);
    viewport.addEventListener('scroll',()=>refresh(),{passive:true});
    win.addEventListener('resize',()=>refresh(true));
    const observer=new ResizeObserver(()=>refresh());observer.observe(viewport);
    return {refresh};
}
