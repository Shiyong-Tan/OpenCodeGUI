import { internalTaskPrompt, stripReplyMetadata, replyTaskId, fileReport, ReplyMetadataStream, taskFromInput, publicProtocolValue } from '../association/ReplyMetadata';
const identity='<!-- oc-ui:reply-to=msg_A -->';
const files={version:1,sessionId:'ses_A',taskId:'msg_A',added:['new.py'],modified:['src/a.py'],deleted:['old.py']};
const footer=`<!-- oc-ui:files=${JSON.stringify(files)} -->`;
test('task injection preserves the original visible prompt and a reloadable private identity',()=>{
 const input=internalTaskPrompt('Please work on it.','ses_A','msg_A');
 expect(stripReplyMetadata(input.text)).toBe('Please work on it.');
 expect(taskFromInput(input.text)).toEqual(input.metadata.ocUiTask);
 expect(taskFromInput(input.text,input.metadata)).toEqual({version:1,sessionId:'ses_A',taskId:'msg_A'});
});
test('only a leading header pairs with an unfenced trailing file report',()=>{
 const wire=identity+'\n\nVisible response\n\n'+footer;
 expect(replyTaskId(wire)).toBe('msg_A');expect(fileReport(wire)).toEqual(files);
 expect(fileReport('> '+wire)).toBeUndefined();expect(fileReport(identity+'\n```json\n'+footer+'\n```')).toBeUndefined();
 expect(stripReplyMetadata(wire).trim()).toBe('Visible response');
 expect(stripReplyMetadata('<!-- oc-ui:reply-to=task_old_experiment -->\nVisible')).toBe('Visible');
});
test.each(['../outside.py','/tmp/out.py','C:\\out.py','https://host/a.py','.git/config','src/../out.py','bad\u0000.py'])('untrusted file paths are rejected: %s',path=>{
 const report={...files,added:[path]};expect(fileReport(identity+'\n<!-- oc-ui:files='+JSON.stringify(report)+' -->')).toBeUndefined();
});
test('all split points hide private data and preserve visible text exactly',()=>{
 const wire=identity+'\n\nHello world\n\n'+footer;
 for(let split=0;split<=wire.length;split++){
  const stream=new ReplyMetadataStream(),output=stream.delta('part',wire.slice(0,split))+stream.delta('part',wire.slice(split));
  expect(output.trim()).toBe('Hello world');expect(output).not.toContain('msg_A');expect(output).not.toContain('new.py');
  expect(stream.ended('part',wire).trim()).toBe('Hello world');
 }
});
test('token-by-token streaming never exposes partially generated headers or file JSON',()=>{
 const stream=new ReplyMetadataStream(),wire=identity+'\nPublic text\n'+footer;let output='';
 for(const char of wire){output+=stream.delta('part',char);expect(output).not.toMatch(/oc-ui|msg_A|added|new\.py/);}
 expect(output.trim()).toBe('Public text');
});
test('malformed metadata is hidden even when JSON is invalid or contains a comment delimiter',()=>{
 expect(stripReplyMetadata('Body\n<!-- oc-ui:files={"modified":["bad-->name"]} -->').trim()).toBe('Body');
 expect(stripReplyMetadata('Body\n<!-- oc-ui:files={"modified":')).toBe('Body\n');
 expect(stripReplyMetadata('x <')).toBe('x <');expect(stripReplyMetadata('<!-- ordinary comment -->')).toBe('<!-- ordinary comment -->');
});
test('private wire state never leaks through nested tool presentation, and parts remain isolated',()=>{
 expect(publicProtocolValue({input:{prompt:internalTaskPrompt('Child work','ses_A','msg_A').text},metadata:{ocUiTask:files,sessionID:'ses_child'}})).toEqual({input:{prompt:'Child work'},metadata:{sessionID:'ses_child'}});
 const stream=new ReplyMetadataStream();expect(stream.delta('A','<!-- oc-ui:reply-')).toBe('');expect(stream.delta('B','Other')).toBe('Other');
 stream.clear();expect(stream.delta('A','Restart')).toBe('Restart');
});

test('history reload projects public text and child tool prompts without leaking private task context',()=>{
 const {message}=require('../transport/protocol/V2Codec');
 const {projectHistory}=require('../transport/protocol/V2HistoryProjection');
 const input=internalTaskPrompt('Visible user','ses_A','msg_A');
 const records=[message({id:'msg_A',type:'user',time:{created:1},...input},'ses_A'),message({id:'msg_reply',type:'assistant',time:{created:2},content:[{type:'text',text:identity+'\nPublic answer\n'+footer},{id:'call',type:'tool',name:'subagent',state:{status:'completed',input:{prompt:input.text},content:[{type:'text',text:identity+'\nChild answer'}]}}]},'ses_A')];
 const history=projectHistory('ses_A',records,false);
 expect(history.messages[0].parts[0].text).toBe('Visible user');
 expect(history.messages[1].parts[0].text.trim()).toBe('Public answer');
 expect(JSON.stringify(history.messages)).not.toMatch(/oc-ui|new\.py|Child work/);
 expect((records[0].native as any).metadata.ocUiTask.taskId).toBe('msg_A');
});

test('every agent reports its own changes for GUI aggregation with explicit empty reports',()=>{
 const first=internalTaskPrompt('Parent work','ses_A','msg_A');
 expect(first.text).toContain('main agent does NOT need to maintain a combined child file list');
 expect(first.text).toContain('known partial changes when ending unsuccessfully');
 expect(first.text).toContain('original task ID across Append, steering and follow-up dispatches');
 expect(first.text).toContain('using empty arrays when you changed nothing');
 expect(first.text).toContain('GUI merges file reports from all main-agent and subagent messages');
 expect(first.text).not.toContain('omit the file comment if nothing changed');
 const delegated=internalTaskPrompt('Child work','ses_A','msg_A');
 expect(taskFromInput(delegated.text)).toEqual(first.metadata.ocUiTask);
 expect(stripReplyMetadata(delegated.text)).toBe('Child work');
 const empty=identity+'\nNo files changed.\n<!-- oc-ui:files='+JSON.stringify({...files,added:[],modified:[],deleted:[]})+' -->';
 expect(fileReport(empty)).toMatchObject({taskId:'msg_A',added:[],modified:[],deleted:[]});
});
