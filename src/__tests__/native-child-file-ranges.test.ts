import {declaredChildFileTask} from '../background/NativeChildFileRanges';
import {message} from '../transport/protocol/V2Codec';
const task={version:1 as const,sessionId:'ses_parent',taskId:'msg_A'};
const tool=()=>message({id:'msg_call',type:'assistant',time:{created:100},content:[{type:'tool',id:'call',name:'subagent',state:{status:'completed',input:{sessionID:'ses_child',prompt:'<oc-ui-internal>\n'+JSON.stringify(task)+'\n</oc-ui-internal>\nContinue'},metadata:{sessionID:'ses_child'}}}]},'ses_parent').tools[0];
test('confirmed native follow-ups retain the private task declaration for message routing',()=>{
 expect(declaredChildFileTask(tool(),'ses_parent','msg_A','ses_child')).toEqual(task);
});
test('failed, foreign or mismatched follow-ups cannot declare another message owner',()=>{
 expect(declaredChildFileTask({...tool(),status:'error'},'ses_parent','msg_A','ses_child')).toBeUndefined();
 expect(declaredChildFileTask(tool(),'ses_other','msg_A','ses_child')).toBeUndefined();
 expect(declaredChildFileTask(tool(),'ses_parent','msg_B','ses_child')).toBeUndefined();
 expect(declaredChildFileTask(tool(),'ses_parent','msg_A','ses_other')).toBeUndefined();
});
