import { panelOpacity,parseColor,composite,contrast,type Rgb } from '../preferences/panel-contrast-policy';
const dark:Rgb=[32/255,32/255,32/255],light:Rgb=[1,1,1],black:Rgb=[0,0,0],muted:Rgb=[.6,.6,.6];

test('dark themes become more opaque over white imagery and retain the baseline over dark content',()=>{
    expect(panelOpacity(dark,[[.85,.85,.85],muted],[{color:dark}])).toBe(.5);
    const opacity=panelOpacity(dark,[[.85,.85,.85],muted],[{color:light}]);
    expect(opacity).toBeGreaterThanOrEqual(.9);
    expect(contrast(muted,composite(dark,light,opacity))).toBeGreaterThan(4.4);
});
test('ordinary chat colors allow muted descriptions without relaxing the primary text target',()=>{
    const main:Rgb=[.85,.85,.85],description=[.8,.8,.8,.6] as const;
    const bubble={color:[58/255,61/255,65/255] as Rgb};
    expect(panelOpacity(dark,[main,description],[bubble])).toBe(.5);
    expect(panelOpacity(dark,[description],[bubble])).toBeGreaterThan(.5);
    const blue={color:[0,122/255,204/255] as Rgb};
    const medium=panelOpacity(dark,[main,description],[blue]);
    expect(medium).toBeGreaterThan(.5);
    expect(medium).toBeLessThan(panelOpacity(dark,[main,description],[bubble,{color:light}]));
    expect(panelOpacity(dark,[main,description],[{...bubble,uncertain:true}])).toBeGreaterThanOrEqual(.9);
});
test('light themes adapt symmetrically to black imagery using their own dark text',()=>{
    const text:Rgb=[.35,.35,.35];
    expect(panelOpacity(light,[text],[{color:light}])).toBe(.5);
    const opacity=panelOpacity(light,[text],[{color:black}]);expect(opacity).toBeGreaterThan(.8);
    expect(contrast(text,composite(light,black,opacity))).toBeGreaterThan(4.4);
});
test('one bright region cannot be hidden by the average, and unreadable media remains conservative',()=>{
    const mixed=[...Array.from({length:11},()=>({color:dark})),{color:light}];
    expect(panelOpacity(dark,[muted],mixed)).toBe(panelOpacity(dark,[muted],[{color:light}]));
    expect(panelOpacity(dark,[muted],[{color:dark,uncertain:true}])).toBeGreaterThan(.8);
});
test('custom theme contrast ceilings and translucent text never invent unavailable contrast',()=>{
    const base:Rgb=[.2,.25,.4],text:Rgb=[.45,.45,.55];
    expect(panelOpacity(base,[text],[{color:light}])).toBeLessThanOrEqual(1);
    expect(panelOpacity(dark,[[1,1,1,.5]],[{color:light}])).toBeGreaterThanOrEqual(panelOpacity(dark,[[1,1,1]],[{color:light}]));
    expect(panelOpacity(dark,[muted],[])).toBe(.5);
});
test('browser computed RGB, alpha and color-mix values parse without accepting invalid colors',()=>{
    expect(parseColor('rgb(255, 0, 128)')).toEqual([1,0,128/255,1]);
    expect(parseColor('rgb(100% 0% 50% / 40%)')).toEqual([1,0,.5,.4]);
    expect(parseColor('color(srgb 0.2 0.3 0.4 / 0.5)')).toEqual([.2,.3,.4,.5]);
    expect(parseColor('transparent')).toEqual([0,0,0,0]);
    expect(parseColor('not-a-color')).toBeUndefined();
});
