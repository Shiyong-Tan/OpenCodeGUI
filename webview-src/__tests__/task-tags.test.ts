import {TaskTags,taskLabel,acceptsTaskNotice} from '../task-tags/model';
import {taskCaption} from '../task-tags/label';

test('short confirmations acquire a title only from their supplied task context',()=>{
 expect(taskCaption('Go ahead')).toEqual({label:'Task',locked:false});
 expect(taskCaption('Go ahead',['Build consolidated HPC header collector'])).toEqual({label:'HPC header',locked:true});
 expect(taskCaption('Please continue',['Derive two-sphere K/L recurrence']).label).toContain('K/L');
 expect(taskCaption('Please work on it',['Prepare segmentation masks']).label).toBe('segmentation masks');
});

test('actions distinguish requests about the same artifact',()=>{
 expect(taskCaption('Please make the PDF concise.').label).toBe('PDF shorten');
 expect(taskCaption('Please change the PDF font.').label).toBe('PDF fonts');
 expect(taskCaption('Please derive the K/L recurrence.').label).toBe('K/L derive');
});

test('every prompt prefers its scoped child title, including after provisional caption reload',()=>{
 const prompt='Please make the PDF concise.';
 expect(taskCaption(prompt,['Prepare HPC metadata']).label).toBe('HPC metadata');
 let m=new TaskTags(undefined);m.start('A','msg_A','reply',prompt);
 expect(m.visible('A')[0]).toMatchObject({label:'PDF shorten',labelLocked:false});
 m=new TaskTags(m.save());m.start('A','msg_A','reply2',prompt,['Prepare HPC metadata']);
 expect(m.visible('A')[0]).toMatchObject({label:'HPC metadata',labelLocked:true,title:prompt});
 m.start('A','msg_A','reply3',prompt,['Prepare segmentation masks']);
 expect(m.visible('A')[0].label).toBe('HPC metadata');
});

test('old frozen prompt captions can upgrade and placeholder child titles do not freeze a caption',()=>{
 const saved={entries:[{sessionId:'A',rootId:'msg_A',anchorId:'reply',label:'PDF shorten',labelSource:'Please make the PDF concise.',captionVersion:2,labelLocked:true,background:true,phase:'running',terminal:false,acknowledged:false}]};
 const m=new TaskTags(saved);
 m.start('A','msg_A','reply','Please make the PDF concise.',['Background task','Subagent report']);
 expect(m.visible('A')[0].labelLocked).toBe(false);
 m.start('A','msg_A','reply','Please make the PDF concise.',['Prepare HPC metadata']);
 expect(m.visible('A')[0].label).toBe('HPC metadata');
});

test('task captions enrich once, survive reload and canonical rekey, and keep the original hover prompt',()=>{
 let m=new TaskTags(undefined);
 m.start('A','local','reply','Go ahead');
 expect(m.visible('A')[0].label).toBe('Task');
 m.start('B','msg_B','replyB','Go ahead',['Prepare segmentation masks']);
 m.start('A','local','reply','Go ahead',['Build consolidated HPC header collector']);
 m.migrate('A','local','msg_A');m=new TaskTags(m.save());
 m.start('A','msg_A','reply2','Go ahead',['Verify unrelated PDF fonts']);
 expect(m.visible('A')[0]).toMatchObject({label:'HPC header',title:'Go ahead',anchorId:'reply2'});
 expect(m.visible('B')[0].label).toBe('segmentation masks');
});

test('completion notices cannot outrun bubble acceptance and stale cached completion yields to the accepted receipt',()=>{
 const rounds=[{rootId:'msg_A',anchorId:'msg_replyA',phase:'working'}];
 expect(acceptsTaskNotice(rounds,'msg_A','msg_replyA',true)).toBe(false);
 expect(acceptsTaskNotice(rounds,'msg_A','msg_foreign',true)).toBe(false);
 expect(acceptsTaskNotice(rounds,'msg_A','msg_replyA',false)).toBe(true);
 const model=new TaskTags(undefined);model.start('ses_A','msg_A','msg_replyA','HPC metadata');
 model.status('ses_A','msg_A','msg_replyA','complete',true);
 model.reconcile('ses_A','msg_A','msg_replyA','running',false);
 expect(model.visible('ses_A')[0]).toMatchObject({phase:'running',terminal:false});
 rounds[0].phase='complete';expect(acceptsTaskNotice(rounds,'msg_A','msg_replyA',true)).toBe(true);
 model.reconcile('ses_A','msg_A','msg_replyA','complete',true);
 expect(model.visible('ses_A')[0]).toMatchObject({phase:'complete',terminal:true});
 expect(acceptsTaskNotice([], 'msg_A','msg_replyA',true)).toBe(true); // Proven foreground-only completion has no background receipt.
});

test.each([
 ["Let's focus on coalescence case. First, please read the derivation of the drainage model proposed by Chester.", 'coalescence'],
 ["Let’s focus on the bubble coalescence model.", 'bubble coalescence'],
 ["It's about the current results. Please fix ACDC cache persistence.", 'ACDC cache'],
 ['Could you explain why this happens? Please investigate the notebook import error.', 'notebook import'],
 ['I think the figures look good. Could you add velocity vectors to the notebook?', 'velocity vectors'],
 ['Please fix [ACDC cache](https://example.com/unrelated-keyword) in the notebook.', 'ACDC cache'],
 ['> old quoted segmentation\nPlease prepare HPC metadata', 'HPC metadata'],
 ["Let's do it. It's done. We'll check this.", 'Task'],
 ['Please fix this:\n> ACDC cache persistence', 'ACDC cache'],
 ['Please make a comparison of bubble coalescence.', 'bubble coalescence'],
 ['Please compare segmentation masks.', 'segmentation masks'],
])('task labels retain distinctive request phrases: %s', (prompt, expected) => {
 expect(taskLabel(prompt)).toBe(expected);
});

test('multiline task labels survive reload without losing their source or changing task identity',()=>{
 const m=new TaskTags(undefined),prompt='Please help me with this.\n\nFix ACDC cache persistence.';
 m.start('A','msg_A','reply_A',prompt);m.status('A','msg_A','reply_A','complete',true);
 const restored=new TaskTags(m.save()).visible('A')[0];
 expect(restored).toMatchObject({label:'ACDC cache save/load',rootId:'msg_A',anchorId:'reply_A',terminal:true,phase:'complete',acknowledged:false});
});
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
