import {reportedTaskFiles} from '../changes/ReportedTaskFiles';
import type {PromptChangeProof} from '../background/NativePromptChanges';
const report=(taskId:string,added:string[],at=100,sessionId='ses_parent')=>({report:{version:1 as const,sessionId,taskId,added,modified:[],deleted:[]},messageId:'msg_reply'+at,at});
const proof=(reports:PromptChangeProof['reports']):PromptChangeProof=>({records:[],owners:new Map(),children:[],taskIds:new Set(['msg_A']),reports});
test('all registered same-task reports accumulate; an empty report preserves earlier changes',()=>{
 expect(reportedTaskFiles(proof([report('msg_A',['old.py']),report('msg_A',['current.py'],200),report('msg_B',['foreign.py'],300)]),'ses_parent','msg_A',p=>p)).toEqual(['old.py','current.py']);
 expect(reportedTaskFiles(proof([report('msg_A',['old.py']),report('msg_A',[],200)]),'ses_parent','msg_A',p=>p)).toEqual(['old.py']);
});
test('foreign sessions, unregistered tasks and missing reports do not define a list',()=>{
 expect(reportedTaskFiles(proof([report('msg_A',['foreign.py'],100,'ses_foreign')]),'ses_parent','msg_A',p=>p)).toBeUndefined();
 expect(reportedTaskFiles(proof([report('msg_B',['foreign.py'])]),'ses_parent','msg_B',p=>p)).toBeUndefined();
 expect(reportedTaskFiles(proof([]),'ses_parent','msg_A',p=>p)).toBeUndefined();
});
