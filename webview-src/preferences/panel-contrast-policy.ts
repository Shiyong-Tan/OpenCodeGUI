export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];
export interface BackdropSample { color: Rgb; uncertain?: boolean }
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function parseColor(value:string):Rgba|undefined {
    if(value==='transparent')return [0,0,0,0];
    const srgb=/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(value);
    if(srgb)return [clamp(+srgb[1]),clamp(+srgb[2]),clamp(+srgb[3]),clamp(+(srgb[4]??1))];
    const rgb=/^rgba?\((.+)\)$/.exec(value);
    if(!rgb)return;
    const parts=rgb[1].split(/[,\s/]+/).filter(Boolean);
    if(parts.length<3||parts.length>4||parts.some(s=>!/^\d*\.?\d+%?$/.test(s)))return;
    const channel=(s:string)=>clamp(parseFloat(s)/(s.endsWith('%')?100:255));
    const alpha=parts[3]===undefined?1:clamp(parseFloat(parts[3])/(parts[3].endsWith('%')?100:1));
    return [channel(parts[0]),channel(parts[1]),channel(parts[2]),alpha];
}
export function rgb(color:Rgba):Rgb{return [color[0],color[1],color[2]];}
export function composite(front:Rgb|Rgba,back:Rgb,alpha:number):Rgb {
    return [front[0]*alpha+back[0]*(1-alpha),front[1]*alpha+back[1]*(1-alpha),front[2]*alpha+back[2]*(1-alpha)];
}
export function luminance(color:Rgb):number {
    const linear=color.map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
}
export function contrast(a:Rgb,b:Rgb):number {
    const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
/** Preserve the theme's own contrast ceiling. One bright patch must not disappear
 * into an average; unreadable media is checked against both possible extremes. */
export function panelOpacity(base:Rgb,text:readonly (Rgb|Rgba)[],samples:readonly BackdropSample[],minimum=.5):number {
    const floor=Math.max(0,Math.min(1,minimum));
    if(!samples.length)return floor;
    const backgrounds=samples.flatMap(s=>s.uncertain?[s.color,[0,0,0] as Rgb,[1,1,1] as Rgb]:[s.color]);
    const textContrast=(fg:Rgb|Rgba,bg:Rgb)=>contrast(composite(fg,bg,fg.length===4?fg[3]!:1),bg);
    // Keep the primary text target. A theme's muted description can already
    // sit close to its ceiling on solid panels. Allow a modest loss there,
    // progressively restoring the full target on difficult backgrounds.
    const targets=text.map((fg,i)=>{
        const native=textContrast(fg,base),strict=Math.min(4.5,native);
        if(i===0)return strict;
        const comfortable=Math.min(3.5,native*.85);
        const worst=Math.min(...backgrounds.map(bg=>textContrast(fg,composite(base,bg,floor))));
        return comfortable+(strict-comfortable)*clamp(comfortable-worst);
    });
    const readable=(opacity:number)=>backgrounds.every(bg=>text.every((fg,i)=>textContrast(fg,composite(base,bg,opacity))+.06>=targets[i]));
    if(readable(floor))return floor;
    for(let step=Math.ceil(floor*20);step<=20;step++){
        const opacity=step/20;
        if(readable(opacity))return opacity;
    }
    return 1;
}
