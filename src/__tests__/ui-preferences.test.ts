jest.mock('vscode',()=>({workspace:{},window:{createOutputChannel:()=>({appendLine:()=>undefined})}}),{virtual:true});
import { UiPreferencesController } from '../preferences/UiPreferences';
import { SidebarProvider } from '../SidebarProvider';
import { createUtilityCommandHandler } from '../webview/controllers/UtilityCommandController';
test('the two switches have compatible defaults and serialized persistent writes',async()=>{
    const values=new Map<string,unknown>(),update=jest.fn(async(key:string,value:boolean)=>{values.set(key,value);});
    const p=new UiPreferencesController(()=>({get:<T>(key:string,fallback:T)=>(values.get(key)??fallback) as T,update}));
    expect(p.read()).toEqual({autoOpenDiff:true,temporaryHistory:false});
    await Promise.all([p.set('autoOpenDiff',false),p.set('temporaryHistory',true)]);expect(p.read()).toEqual({autoOpenDiff:false,temporaryHistory:true});
    await expect(p.set('unknown',true)).rejects.toThrow('Invalid');await expect(p.set('autoOpenDiff','false')).rejects.toThrow('Invalid');expect(update).toHaveBeenCalledTimes(2);
});
test('manual changelist diff links remain available with automatic popups disabled',async()=>{
    const host={uiPreferences:{read:()=>({autoOpenDiff:false,temporaryHistory:false})},isGitUndoEnabled:()=>true,openGitDiffForFile:jest.fn(async()=>undefined)};
    const handler=createUtilityCommandHandler(host as any),webview={} as any;
    await handler({type:'openGitDiff',sessionId:'ses_A',filePath:'a.py',commitHead:'head'},webview,webview);
    expect(host.openGitDiffForFile).toHaveBeenCalledWith('ses_A','a.py',webview,'head',undefined);
});
test('disabled automatic diffs do not consume duplicate markers or focus editors',()=>{
    const host={uiPreferences:{read:()=>({autoOpenDiff:false})},hasRenderableDiffPayload:jest.fn(),diffProvider:{updateFromSnapshot:jest.fn()}};
    const prototype=SidebarProvider.prototype as any;
    prototype.tryOpenDiffForEventFile.call(host,{filePath:'a.py'}, {},0,'ses_A','subagent');
    prototype.openDiffForFileChange.call(host,{filePath:'a.py',type:'update',before:'a',after:'b'}, {},0);
    expect(host.hasRenderableDiffPayload).not.toHaveBeenCalled();expect(host.diffProvider.updateFromSnapshot).not.toHaveBeenCalled();
});
