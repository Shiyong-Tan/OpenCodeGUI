import type { ModelUiController,ModelUiControllerOptions } from '../features/models/model-controller';
import type { WebviewModel } from '../features/models/model-state';
export interface SideSelection {model:string;variant:string}
export interface SideModelHost {
    catalog():{models:readonly WebviewModel[];selectedModel:string;selectedVariant:string};
    create(options:Pick<ModelUiControllerOptions,'modelSelect'|'variantSelect'|'sendButton'|'postMessage'|'isBusy'>):ModelUiController;
}
/** Reuse the main picker with a separate state and a local postMessage boundary. */
export function createSideModelControls(host:SideModelHost,model:HTMLSelectElement,variant:HTMLSelectElement,send:HTMLElement,busy:()=>boolean,changed:(s:SideSelection)=>void){
    let synchronizing=false,signature='',previousCatalog:readonly WebviewModel[]|undefined;
    const current=():SideSelection=>({model:controller.state.getSelectedModel(),variant:controller.state.getSelectedVariant()});
    const controller=host.create({modelSelect:model,variantSelect:variant,sendButton:send,isBusy:busy,
        postMessage:value=>{const m=value as {type?:string};if(!synchronizing&&['setModel','setVariant'].includes(m.type||'')){const s=current();model.value=s.model;variant.value=s.variant;changed(s);}},
    });
    model.addEventListener('change',()=>{controller.selectModel(model.value);changed(current());});
    variant.addEventListener('change',()=>{controller.selectVariant(variant.value);changed(current());});
    return {current,sync(selection?:SideSelection){
        const catalog=host.catalog(),next=selection||{model:catalog.selectedModel,variant:catalog.selectedVariant};
        const key=JSON.stringify(next),selected=current();
        if(catalog.models===previousCatalog&&(key===signature||selected.model===next.model&&selected.variant===next.variant)){signature=key;return;}
        signature=key;previousCatalog=catalog.models;synchronizing=true;
        try{controller.setCatalog(catalog.models,next.model,next.variant);controller.renderModelSelect();controller.updateVariantOptions();}finally{synchronizing=false;}
    }};
}
