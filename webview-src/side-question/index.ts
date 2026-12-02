import { mountSideQuestions, type SideHost, type SavedView } from './panel';
declare const vscode:{postMessage(value:unknown):void;getState():Record<string,unknown>|undefined;setState(value:unknown):void};
function mount(){
    const target=window as unknown as {__ocSideQuestionHost?:SideHost;__ocSideQuestions?:ReturnType<typeof mountSideQuestions>};
    if(!target.__ocSideQuestionHost)return;
    const ui=mountSideQuestions(document,target.__ocSideQuestionHost,v=>vscode.postMessage(v),{
        read:()=>vscode.getState()?.sideQuestionsView as SavedView|undefined,
        write:value=>vscode.setState({...vscode.getState(),sideQuestionsView:value}),
    });
    target.__ocSideQuestions=ui;window.addEventListener('message',event=>ui?.receive(event.data));
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
