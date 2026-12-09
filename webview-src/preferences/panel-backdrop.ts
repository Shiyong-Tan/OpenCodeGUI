import { composite, parseColor, type Rgb, type Rgba, type BackdropSample } from './panel-contrast-policy';

export const PANEL_SURFACES='.session-panel,.dropdown-panel,.ui-settings-panel,.side-question-panel,.oc-hover-tooltip,.quota-tooltip,.chat-selection-copy-menu,.question-overlay-card,#supervisor-panel';
interface Pixels { source:string; width:number; height:number; data?:Uint8ClampedArray }

/** Samples only already-rendered content. No screenshot, fetch, CORS change or
 * host/model message. Tainted/unreadable media stays explicitly uncertain. */
export class PanelBackdrop {
    private readonly images=new WeakMap<HTMLImageElement,Pixels>();
    constructor(private readonly doc:Document,private readonly win:Window){}
    reader(){
        const styles=new WeakMap<Element,CSSStyleDeclaration>();
        const style=(el:Element)=>{let s=styles.get(el);if(!s){s=this.win.getComputedStyle(el);styles.set(el,s);}return s;};
        return (panel:HTMLElement,base:Rgb):BackdropSample[]=>{
            const r=panel.getBoundingClientRect(),left=Math.max(0,r.left),top=Math.max(0,r.top),right=Math.min(this.win.innerWidth,r.right),bottom=Math.min(this.win.innerHeight,r.bottom);
            if(right<=left||bottom<=top)return [];
            const samples:BackdropSample[]=[];
            for(let row=0;row<4;row++)for(let col=0;col<3;col++){
                const x=left+(right-left)*(col+.5)/3,y=top+(bottom-top)*(row+.5)/4;
                const layers=this.doc.elementsFromPoint(x,y).filter(el=>!el.closest(PANEL_SURFACES));
                let color:Rgb=base,uncertain=false,groupUncertain=false;
                for(const el of layers.reverse().slice(-24)){
                    const css=style(el);if(css.visibility==='hidden'||+css.opacity===0)continue;
                    const bg=parseColor(css.backgroundColor);
                    if(bg){color=composite(bg,color,bg[3]);if(bg[3]>.99)uncertain=false;}
                    else if(css.backgroundColor)uncertain=true;
                    if(css.backgroundImage!=='none')uncertain=true;
                    if((+css.opacity>0&&+css.opacity<.99)||css.filter!=='none')groupUncertain=true;
                    const tag=el.tagName.toLowerCase();
                    if(tag==='img'){
                        const pixel=this.pixel(el as HTMLImageElement,x,y,css);
                        if(pixel){color=composite(pixel,color,pixel[3]);if(pixel[3]>.99)uncertain=false;}
                        else uncertain=true;
                    }else if(['canvas','video','iframe','object'].includes(tag))uncertain=true;
                    else if(tag==='svg'){const box=el.getBoundingClientRect();if(box.width>48&&box.height>48)uncertain=true;}
                }
                samples.push({color,uncertain:uncertain||groupUncertain});
            }
            return samples;
        };
    }
    private pixel(image:HTMLImageElement,x:number,y:number,style:CSSStyleDeclaration):Rgba|undefined {
        if(!image.complete||!image.naturalWidth||!image.naturalHeight)return;
        let pixels=this.images.get(image);
        if(!pixels||pixels.source!==image.currentSrc||pixels.width!==image.naturalWidth||pixels.height!==image.naturalHeight){
            pixels={source:image.currentSrc,width:image.naturalWidth,height:image.naturalHeight};this.images.set(image,pixels);
            // Rasterize once at thumbnail resolution. A fresh canvas confines a
            // SecurityError to this image, preserving sampling for other images.
            try{const canvas=this.doc.createElement('canvas');canvas.width=canvas.height=32;
                const ctx=canvas.getContext('2d',{willReadFrequently:true});if(ctx){ctx.drawImage(image,0,0,32,32);pixels.data=ctx.getImageData(0,0,32,32).data;}
            }catch{/* Cross-origin pixels cannot be claimed as observed. */}
        }
        if(!pixels.data)return;
        const box=image.getBoundingClientRect();
        if(!box.width||!box.height||style.transform!=='none'||style.filter!=='none')return;
        const paddingX=parseFloat(style.paddingLeft)+parseFloat(style.borderLeftWidth),paddingY=parseFloat(style.paddingTop)+parseFloat(style.borderTopWidth);
        const width=box.width-paddingX-parseFloat(style.paddingRight)-parseFloat(style.borderRightWidth),height=box.height-paddingY-parseFloat(style.paddingBottom)-parseFloat(style.borderBottomWidth);
        if(width<=0||height<=0)return;
        let w=width,h=height;const fit=style.objectFit;
        if(['contain','cover','scale-down','none'].includes(fit)){
            const scale=fit==='none'?1:fit==='cover'?Math.max(width/pixels.width,height/pixels.height):Math.min(fit==='scale-down'?1:Infinity,width/pixels.width,height/pixels.height);
            w=pixels.width*scale;h=pixels.height*scale;
        }else if(fit!=='fill')return;
        const position=style.objectPosition.split(/\s+/);
        if(position.length!==2||position.some(v=>!/^[-\d.]+%$/.test(v)))return;
        const u=(x-box.left-paddingX-(width-w)*parseFloat(position[0])/100)/w,v=(y-box.top-paddingY-(height-h)*parseFloat(position[1])/100)/h;
        if(u<0||u>=1||v<0||v>=1)return [0,0,0,0];
        const i=(Math.min(31,Math.floor(v*32))*32+Math.min(31,Math.floor(u*32)))*4,data=pixels.data;
        return [data[i]/255,data[i+1]/255,data[i+2]/255,data[i+3]/255];
    }
}
