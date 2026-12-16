import { bindExcerptVisibility, SidePanelVisibility } from '../side-question/visibility';
test('selected excerpt starts expanded and restores either user choice on remount',()=>{
    let saved:boolean|undefined;
    function mount(){
        const details=Object.assign(new EventTarget(),{open:false}) as HTMLDetailsElement;
        bindExcerptVisibility(details,saved,()=>{saved=details.open;});
        return details;
    }
    const initial=mount();
    expect(initial.open).toBe(true);
    initial.open=false;
    initial.dispatchEvent(new Event('toggle'));
    const reopened=mount();
    expect(reopened.open).toBe(false);
    reopened.open=true;
    reopened.dispatchEvent(new Event('toggle'));
    expect(mount().open).toBe(true);
});
function fixture(reduced=false){
    const animations:Array<{finished:Promise<void>;cancel:jest.Mock;resolve():void}>=[];
    const panel={hidden:true,inert:true,setAttribute:jest.fn(),animate:jest.fn(()=>{let resolve!:()=>void;const finished=new Promise<void>(r=>{resolve=r;});const a={finished,resolve,cancel:jest.fn()};animations.push(a);return a;})};
    const win={getComputedStyle:()=>({transform:'none',opacity:'1'}),matchMedia:()=>({matches:reduced}),setTimeout:(fn:()=>void,ms:number)=>setTimeout(fn,ms),clearTimeout:(id:ReturnType<typeof setTimeout>)=>clearTimeout(id)};
    return {panel,animations,visibility:new SidePanelVisibility(panel as any,win as any)};
}
beforeEach(()=>jest.useFakeTimers());afterEach(()=>{jest.clearAllTimers();jest.useRealTimers();});
test('normal repeated updates do not restart animation, and closing has a bounded completion fallback',()=>{
    const f=fixture();f.visibility.set(false);f.visibility.set(true);f.visibility.set(true);expect(f.panel.animate).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(200);expect(f.panel.hidden).toBe(false);f.visibility.set(false);expect(f.panel.hidden).toBe(false);expect(f.panel.inert).toBe(true);
    jest.advanceTimersByTime(200);expect(f.panel.hidden).toBe(true);
});
test('a stale close completion cannot conceal a reopened panel',async()=>{
    const f=fixture();f.visibility.set(false);f.visibility.set(true);f.visibility.set(false);const closing=f.animations.at(-1)!;f.visibility.set(true);closing.resolve();await Promise.resolve();
    jest.advanceTimersByTime(200);expect(f.panel.hidden).toBe(false);expect(f.panel.inert).toBe(false);
});
test('reduced-motion preferences use immediate transitions',()=>{
    const f=fixture(true);f.visibility.set(false);f.visibility.set(true);expect(f.panel.hidden).toBe(false);f.visibility.set(false);expect(f.panel.hidden).toBe(true);expect(f.panel.animate).not.toHaveBeenCalled();
});
