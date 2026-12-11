import {reportedTaskFiles} from '../changes/ReportedTaskFiles';
import type {PromptChangeProof} from '../background/NativePromptChanges';
const report=(taskId='msg_A',files=['a.py'],sessionId='ses_parent')=>({version:1 as const,sessionId,taskId,added:files,modified:[],deleted:[]});
const proof=(reports:NonNullable<PromptChangeProof['reports']>):PromptChangeProof=>({records:[],owners:new Map(),children:[],taskIds:new Set(['msg_A']),reports});
test('all registered reports are unioned without requiring a final main summary',()=>{
 const p=proof([{report:report(),messageId:'msg_old',at:1},{report:report('msg_A',['last.py']),messageId:'msg_final',at:2}]);
 expect(reportedTaskFiles(p,'ses_parent','msg_A',p=>p)).toEqual(['a.py','last.py']);
});
test('a later empty report preserves earlier changes; foreign and unregistered reports are ignored',()=>{
 const p=proof([{report:report(),messageId:'msg_old',at:1},{report:report('msg_A',[]),messageId:'msg_final',at:2},{report:report('msg_B'),messageId:'msg_B',at:3},{report:report('msg_A',['foreign.py'],'ses_other'),messageId:'msg_other',at:4}]);
 expect(reportedTaskFiles(p,'ses_parent','msg_A',p=>p)).toEqual(['a.py']);
 expect(reportedTaskFiles({...p,taskIds:new Set()},'ses_parent','msg_A',p=>p)).toBeUndefined();
});
