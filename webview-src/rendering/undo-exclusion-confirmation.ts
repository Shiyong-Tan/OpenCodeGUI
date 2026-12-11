interface UndoMessage {role?:string;meta?:Record<string,unknown>}
interface UndoView {timeline:readonly string[];messagesById:ReadonlyMap<string,UndoMessage>;hiddenSet?:ReadonlySet<string>}
export const UNVERIFIED_UNDO_NOTICE='Ownership of these files for this prompt is not yet verified. They are excluded from automatic Undo; this does not necessarily mean another prompt changed them.';
export const SHARED_UNDO_NOTICE='Some files were changed by multiple prompts. They are excluded from automatic Undo because their changes cannot be separated safely.';
export function undoExclusions(session:UndoView,anchorId:string):{files:string[];unverified:boolean}{
    const start=session.timeline.indexOf(anchorId),files=new Set<string>();let unverified=false;
    if(start<0)return {files:[],unverified};
    const range=new Set(session.timeline.slice(start).filter(id=>!session.hiddenSet?.has(id)));
    for(const [id,message] of session.messagesById){
        const meta=message.meta;
        if(meta?.kind!=='changeList'||meta.reverted===true||session.hiddenSet?.has(id)||
            ![id,meta.anchorMessageId,meta.stableAnchorMessageId,meta.rootUserMessageId].some(key=>typeof key==='string'&&range.has(key)))continue;
        const listed=new Set(Array.isArray(meta.files)?meta.files:[]);
        for(const key of ['unverifiedFiles','sharedFiles'])for(const file of Array.isArray(meta[key])?meta[key] as unknown[]:[]){
            if(typeof file!=='string'||!listed.has(file))continue;
            files.add(file);if(key==='unverifiedFiles')unverified=true;
        }
    }
    return {files:[...files].sort(),unverified};
}
const dialogs=new WeakMap<Document,()=>void>();let sequence=0;
export function confirmMessageUndo(document:Document,session:UndoView,anchorId:string):Promise<boolean>{
    return confirmUndoExclusions(document,undoExclusions(session,anchorId));
}
/** Presentation only; the normal Undo operation and its timeout start after approval. */
export function confirmUndoExclusions(document:Document,scope:ReturnType<typeof undoExclusions>):Promise<boolean>{
    if(!scope.files.length)return Promise.resolve(true);
    dialogs.get(document)?.();
    return new Promise(resolve=>{
        const previous=document.activeElement as HTMLElement|null;
        const overlay=document.createElement('div');overlay.className='undo-exclusion-overlay';
        const dialog=document.createElement('div');dialog.className='undo-exclusion-dialog';
        dialog.setAttribute('role','alertdialog');dialog.setAttribute('aria-modal','true');
        const title=document.createElement('h3');title.id=`undo-exclusion-${++sequence}`;title.textContent='Files excluded from automatic Undo';
        dialog.setAttribute('aria-labelledby',title.id);
        const message=document.createElement('p');message.id=title.id+'-message';message.textContent=scope.unverified?UNVERIFIED_UNDO_NOTICE:SHARED_UNDO_NOTICE;
        dialog.setAttribute('aria-describedby',message.id);
        const list=document.createElement('ul');
        for(const file of scope.files.slice(0,12)){const item=document.createElement('li');item.textContent=file;list.appendChild(item);}
        if(scope.files.length>12){const item=document.createElement('li');item.textContent=`And ${scope.files.length-12} more files`;list.appendChild(item);}
        const question=document.createElement('p');question.textContent='Continue with the standard Undo checks? Ownership and conflict protection will still apply.';
        const actions=document.createElement('div');actions.className='undo-exclusion-actions';
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';
        const proceed=document.createElement('button');proceed.type='button';proceed.className='primary';proceed.textContent='Continue';
        let closed=false;
        const close=(approved:boolean)=>{if(closed)return;closed=true;overlay.remove();dialogs.delete(document);if(previous?.isConnected)previous.focus();resolve(approved);};
        dialogs.set(document,()=>close(false));
        cancel.addEventListener('click',()=>close(false));proceed.addEventListener('click',()=>close(true));
        overlay.addEventListener('click',event=>{if(event.target===overlay)close(false);});
        overlay.addEventListener('keydown',event=>{
            if(event.key==='Escape'){event.preventDefault();close(false);}
            if(event.key==='Tab'){event.preventDefault();(document.activeElement===cancel?proceed:cancel).focus();}
        });
        actions.append(cancel,proceed);dialog.append(title,message,list,question,actions);overlay.appendChild(dialog);document.body.appendChild(overlay);cancel.focus();
    });
}
