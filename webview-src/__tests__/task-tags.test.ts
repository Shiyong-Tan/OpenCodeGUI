import {TaskTags,taskLabel} from '../task-tags/model';
test('one prompt has one persistent tag despite multiple children and canonical rekey',()=>{
    const m=new TaskTags(undefined);m.start('ses_A','local-A','tmp:A','Please prepare HPC code');m.migrate('ses_A','local-A','msg_A');
    m.start('ses_A','msg_A','msg_replyA','Please prepare HPC code');expect(m.visible('ses_A')).toHaveLength(1);
    expect(m.visible('ses_A')[0]).toMatchObject({rootId:'msg_A',anchorId:'msg_replyA',label:'HPC'});
});
test('running clicks retain the tag, completion remains unread until clicked, and reload preserves acknowledgement',()=>{
    let m=new TaskTags(undefined);m.start('ses_A','msg_A','msg_replyA','HPC metadata');
    m.click(m.visible('ses_A')[0]);expect(m.visible('ses_A')).toHaveLength(1);
    m.status('ses_A','msg_A','msg_replyA','running',false);expect(m.visible('ses_A')[0].terminal).toBe(false);
    m.status('ses_A','msg_A','msg_replyA','complete',true);m=new TaskTags(m.save());
    expect(m.visible('ses_A')[0].phase).toBe('complete');m.click(m.visible('ses_A')[0]);
    m=new TaskTags(m.save());m.status('ses_A','msg_A','msg_replyA','complete',true);expect(m.visible('ses_A')).toEqual([]);
});
test('historical completions do not create tags and later stale running observations cannot reopen completed tags',()=>{
    const m=new TaskTags(undefined);m.status('ses_A','msg_history','msg_old','complete',true);expect(m.entries.size).toBe(0);
    m.start('ses_A','msg_A','msg_replyA','Segmentation plan');m.status('ses_A','msg_A','msg_replyA','complete',true);
    m.status('ses_A','msg_A','msg_replyA','running',false);expect(m.visible('ses_A')[0].phase).toBe('complete');
    expect(m.visible('ses_B')).toEqual([]);
});
test('keywords exclude quoted excerpts and do not require a model',()=>{
    expect(taskLabel('> old quoted task\nPlease inspect encoding evidence')).toBe('encoding evidence');
    expect(taskLabel('请检查分割结果')).toBe('检查分割结果');
});

test('distinctive keywords outrank generic instructions',()=>{
 expect(taskLabel('Given the following, please prepare segmentation results')).toBe('segmentation');
 expect(taskLabel('Please prepare code for HPC metadata collection')).toBe('HPC metadata');
});

test('dismissing an active tag persists without cancelling or reopening on progress and completion',()=>{
 let m=new TaskTags(undefined);m.start('A','local','reply','HPC metadata');
 m.dismiss(m.visible('A')[0]);expect(m.entries.get(m.key('A','local'))?.terminal).toBe(false);
 m.migrate('A','local','msg_A');m=new TaskTags(m.save());
 m.start('A','msg_A','reply2','HPC metadata');m.status('A','msg_A','reply3','complete',true);
 expect(m.visible('A')).toEqual([]);
 m.start('B','msg_B','replyB','Segmentation');expect(m.visible('B')).toHaveLength(1);
});

test('acronyms stay with nearby task context instead of generic modifiers or unrelated opening words',()=>{
 expect(taskLabel('Please review RV current segmentation results')).toBe('RV segmentation');
 expect(taskLabel('Given current results, prepare the segmentation for RV')).toBe('segmentation RV');
 expect(taskLabel('Discuss options, then prepare HPC metadata collection')).toBe('HPC metadata');
 expect(taskLabel('Please check the current segmentation results')).toBe('segmentation');
 expect(taskLabel('Please review the current RV')).toBe('RV');
});
test('restored labels use the improved keyword extraction without changing task state',()=>{
 const m=new TaskTags({entries:[{sessionId:'A',rootId:'msg_A',anchorId:'reply',label:'RV current',title:'Please review RV current segmentation results',phase:'running',terminal:false,acknowledged:true}]});
 expect(m.entries.get(m.key('A','msg_A'))).toMatchObject({label:'RV segmentation',acknowledged:true,phase:'running'});
});

test('legacy foreground tags stay hidden until a verified pending background round qualifies them',()=>{
 const m=new TaskTags({entries:[{sessionId:'A',rootId:'msg_A',anchorId:'reply',label:'Ordinary reply',phase:'complete',terminal:true,acknowledged:false}]});
 expect(m.visible('A')).toEqual([]);m.status('A','msg_A','reply','complete',true);expect(m.visible('A')).toEqual([]);
 m.start('A','msg_A','reply','HPC metadata');m.status('A','msg_A','reply','running',false);
 expect(m.visible('A')).toEqual([expect.objectContaining({background:true,terminal:false,phase:'running'})]);
 m.status('A','msg_A','final','complete',true);expect(new TaskTags(m.save()).visible('A')[0].phase).toBe('complete');
});
