import { nativeInputRoots } from '../transport/protocol/V2InputOwnership';
import { message } from '../transport/protocol/V2Codec';
import { projectHistory } from '../transport/protocol/V2HistoryProjection';
import { executionWindowProven } from '../transport/protocol/V2ExecutionWindow';
const native = (id: string, type: string, more = {}) => message({ id, type, time: { created: 1 }, ...more }, 'ses_A');
const user = native('msg_user', 'user', { text: 'Fixture' });
const assistant = native('msg_answer', 'assistant', { agent: 'reviewer', model: { providerID: 'provider', id: 'child-model', variant: 'high' },
    finish: 'stop', time: { created: 2, completed: 3 }, content: [{ type: 'text', text: 'Answer' }, { type: 'tool', id: 'call_A', name: 'read', state: { status: 'completed', content: [{ type: 'text', text: 'Read result' }] } }] });

const dispatch = (child = 'ses_child') => native('msg_dispatch', 'assistant', { content: [{ type: 'tool', id: 'call_dispatch', name: 'supervisor_dispatch',
    state: { status: 'completed', content: [{ type: 'text', text: JSON.stringify({ childSessionId: child }) }] } }] });
const report = native('msg_report', 'synthetic', { metadata: { source: 'subagent', childID: 'ses_child', state: 'completed' } });

describe('interleaved child report immediately after a direct final', () => {
    const task = { version: 1, sessionId: 'ses_A', taskId: 'msg_sat' };
    const prompt = native(task.taskId, 'user', { text: 'SAT?', metadata: { ocUiTask: task } });
    const search = native('msg_search', 'assistant', { finish: 'tool-calls', time: { created: 2, completed: 3 },
        content: [{ type: 'tool', id: 'call_search', name: 'grep', state: { status: 'completed', content: [] } }] });
    const answer = (id = task.taskId, phase = 'final_answer') => native('msg_sat_answer', 'assistant', {
        finish: 'stop', time: { created: 4, completed: 5 },
        content: [{ type: 'text', text: '<!-- oc-ui:reply-to=' + id + ' --> Answer', native: { phase } }] });
    const suffix = [prompt, search, answer(), report];

    test('history length and activity of another task do not change the stop', () => {
        expect(executionWindowProven('ses_A', suffix, { rootId: prompt.id })).toBe(true);
        const idle = native('msg_idle', 'idle', { outcome: 'succeeded' });
        for (const prefix of [[], [user, dispatch()]]) {
            for (const tail of [[], [assistant], [assistant, idle]]) {
                const projection = projectHistory('ses_A', [...prefix, ...suffix, ...tail], tail.length < 2);
                const info = (id: string) => projection.messages.find(m => m.info.id === id)?.info;
                expect(info('msg_sat_answer')).toMatchObject({ parentID: prompt.id, finish: 'stop', time: { completed: 5 } });
                if (tail.length) expect(info(assistant.id)?.parentID).toBe(prefix.length ? user.id : report.id);
            }
        }
    });

    test('unresolved continuations, incomplete tools and mismatched IDs stay open', () => {
        const append = native('msg_append', 'user', { text: 'More', metadata: { ocUiTask: task } });
        const tool = (name: string, status: string) => native('msg_tool', 'assistant', {
            finish: 'tool-calls', time: { created: 2, completed: 3 },
            content: [{ type: 'tool', id: 'call_tool', name, state: { status, content: [] } }] });
        for (const frame of [[append, answer()], [answer('msg_other')], [answer(task.taskId, 'commentary')],
            [tool('subagent', 'completed'), answer()], [tool('supervisor_dispatch', 'completed'), answer()],
            [tool('grep', 'running'), answer()], [dispatch(), answer()]]) {
            expect(projectHistory('ses_A', [prompt, ...frame, report], true).messages.at(-1)?.info.finish).toBeUndefined();
        }
    });
});

test('a trailing report needs dispatch ancestry even before the next assistant starts',()=>{
    const other=native('msg_other','user',{text:'Other task'});
    const final=native('msg_final','assistant',{finish:'stop',time:{created:2,completed:3},
        content:[{type:'text',text:'Answer',native:{phase:'final_answer'}}]});
    const suffix=[other,final,report],scope={rootId:other.id};
    expect(executionWindowProven('ses_A',suffix,scope)).toBe(false);
    const full=[user,dispatch(),...suffix];
    expect(executionWindowProven('ses_A',full,scope)).toBe(true);
    expect(projectHistory('ses_A',full,true).messages.at(-1)?.info).toMatchObject({parentID:other.id,finish:'stop'});
    expect(projectHistory('ses_A',[other,dispatch(),final,report],true).messages.at(-1)?.info.finish).toBeUndefined();
});

test('a waited subagent report keeps its proven user root through final and idle', () => {
    const idle = native('msg_idle', 'idle', { outcome: 'succeeded' });
    const result = projectHistory('ses_A', [user, dispatch(), report, assistant, idle], false);
    expect(result.messages.at(-1)!.info).toMatchObject({ id: 'msg_answer', parentID: 'msg_user', finish: 'stop' });
});

test('a background result after a new prompt stays on its dispatch root', () => {
    const other = native('msg_other', 'user', { text: 'Other task' });
    const result = projectHistory('ses_A', [user, dispatch(), other, report, assistant], false);
    expect(result.messages.at(-1)!.info.parentID).toBe('msg_user');
});

test('unknown and cross-prompt reused child reports cannot borrow the latest user root', () => {
    expect(projectHistory('ses_A', [user, report, assistant], false).messages.at(-1)!.info.parentID).toBe('msg_report');
    const other = native('msg_other', 'user', { text: 'Other task' });
    expect(projectHistory('ses_A', [user, dispatch(), other, dispatch(), report, assistant], false).messages.at(-1)!.info.parentID).toBe('msg_report');
});

test.each(['completed','failed','cancelled','succeeded','interrupted'])('a child reported %s can be explicitly dispatched for a later prompt', state => {
    const firstReport = native('msg_first_report', 'synthetic', { metadata: { source: 'subagent', childID: 'ses_child', state } });
    const other = native('msg_other', 'user', { text: 'Add a persistent cache' });
    const secondDispatch = native('msg_second_dispatch', 'assistant', { content: [{ type: 'tool', id: 'call_second', name: 'subagent',
        state: { status: 'completed', metadata: { sessionID: 'ses_child' }, input: { sessionID: 'ses_child' } } }] });
    const idle = native('msg_idle', 'idle', { outcome: 'succeeded' });
    const result = projectHistory('ses_A', [user, dispatch(), firstReport, other, secondDispatch, report, assistant, idle], false);
    expect(result.messages.at(-1)!.info).toMatchObject({ parentID: 'msg_other', finish: 'stop' });
});

test('a nonterminal report does not authorize cross-prompt reuse', () => {
    const progress = native('msg_progress', 'synthetic', { metadata: { source: 'subagent', childID: 'ses_child', state: 'running' } });
    const other = native('msg_other', 'user', { text: 'Other task' });
    const result = projectHistory('ses_A', [user, dispatch(), progress, other, dispatch(), report, assistant], false);
    expect(result.messages.at(-1)!.info.parentID).toBe('msg_report');
});

test('a structured terminal dispatch is also completion evidence before later reuse', () => {
    const finished = native('msg_finished_dispatch', 'assistant', { content: [{ type: 'tool', id: 'call_finished', name: 'supervisor_dispatch',
        state: { status: 'completed', content: [{ type: 'text', text: JSON.stringify({ event:'completed',phase:'terminal',childSessionId:'ses_child' }) }] } }] });
    const other = native('msg_other', 'user', { text:'Another task' });
    const result = projectHistory('ses_A',[user,finished,other,dispatch(),report,assistant],false);
    expect(result.messages.at(-1)!.info.parentID).toBe('msg_other');
});

test('an unattributed terminal report cannot erase an unresolved overlapping dispatch',()=>{
    const other=native('msg_other','user',{text:'Overlapping request'}),third=native('msg_third','user',{text:'Later request'});
    const result=projectHistory('ses_A',[user,dispatch(),other,dispatch(),report,third,dispatch(),report,assistant],false);
    expect(result.messages.at(-1)!.info.parentID).toBe('msg_report');
});

test('history preserves live per-kind text ordinals across reasoning and parallel tools', () => {
    const answer = native('msg_answer', 'assistant', { content: [
        { type: 'reasoning', text: '' }, { type: 'text', text: 'Same' },
        { type: 'tool', id: 'call_A', name: 'read', state: { status: 'completed' } },
        { type: 'text', text: 'Same' }, { type: 'reasoning', text: '' },
    ] });
    expect(projectHistory('ses_A', [user, answer], true).messages[1].parts.map(part => part.id))
        .toEqual(['msg_answer_reasoning_0', 'msg_answer_0', 'msg_answer_call_A', 'msg_answer_1', 'msg_answer_reasoning_1']);
});
test('provider completion never projects an assistant final without explicit execution outcome', () => {
    const result = projectHistory('ses_A', [user, assistant], false);
    expect(result.messages[1].info).toMatchObject({ id: 'msg_answer', parentID: 'msg_user', modelID: 'child-model', variant: 'high' });
    expect(result.messages[1].info.finish).toBeUndefined();
    expect(result.messages[1].parts[1]).toMatchObject({ callID: 'call_A', state: { status: 'completed', output: 'Read result' } });
});
test('idle outcome completes only the owning last assistant and active execution suppresses stale final', () => {
    const idle = native('msg_idle', 'idle', { outcome: 'succeeded' });
    expect(projectHistory('ses_A', [user, assistant, idle], false).messages[1].info.finish).toBe('stop');
    expect(projectHistory('ses_A', [user, assistant, idle], true).messages[1].info.finish).toBeUndefined();
    const next = native('msg_next', 'user', { text: 'Next' });
    const result = projectHistory('ses_A', [user, assistant, idle, next], true);
    expect(result.messages[1].info.finish).toBe('stop'); expect(result.messages[2].info.role).toBe('user');
});
test('compaction, model selection and unknown controls are retained separately from visible answers', () => {
    const controls = [native('msg_compact', 'compaction', { summary: 'Secret summary', status: 'completed' }), native('msg_model', 'model-switched'), native('msg_future', 'future')];
    const result = projectHistory('ses_A', [user, ...controls, assistant], false);
    expect(result.messages).toHaveLength(2); expect(result.controls).toHaveLength(3);
    expect(JSON.stringify(result.messages)).not.toContain('Secret summary');
});


test('Goal continuation keeps its visible root across rounds and append; resume starts a new canonical root', () => {
    const kickoff = native('msg_goal', 'synthetic', { text: 'private kickoff instructions', description: 'Goal: Finish tests', metadata: { source: 'goal', goalID: 'g' } });
    const continuation = native('msg_cont', 'synthetic', { text: 'private continuation', metadata: { source: 'goal', goalID: 'g' } });
    const nextAnswer = native('msg_next', 'assistant', { content: [{ type: 'text', text: 'Final result' }] });
    const idle = native('msg_idle', 'idle', { outcome: 'succeeded' });
    const result = projectHistory('ses_A', [kickoff, assistant, continuation, nextAnswer, idle], false);
    expect(result.messages.map(m => m.info.id)).toEqual(['msg_goal', 'msg_answer', 'msg_next']);
    expect(result.messages[2].info).toMatchObject({ parentID: 'msg_goal', finish: 'stop' });
    expect(JSON.stringify(result.messages)).not.toContain('private');
    const appended = projectHistory('ses_A', [kickoff, user, continuation, nextAnswer], true);
    expect(appended.messages.at(-1)!.info.parentID).toBe('msg_user');
    const resumed = native('msg_resumed', 'synthetic', { text: 'private resume', metadata: { source: 'goal', goalID: 'g' } });
    const reloaded = projectHistory('ses_A', [kickoff, assistant, idle, resumed, nextAnswer], true);
    expect(reloaded.messages.at(-1)!.info.parentID).toBe('msg_resumed');
    expect(reloaded.messages.at(-2)!.info).toMatchObject({ id: 'msg_resumed', role: 'user' });
});

test('a known child notification injected between a new prompt tool round and its continuation cannot steal that execution',()=>{
 const other=native('msg_B','user',{text:'New investigation'});
 const busy=native('msg_B_read','assistant',{finish:'tool-calls',time:{created:2,completed:3},content:[{type:'tool',id:'read_B',name:'read',state:{status:'completed'}}]});
 const next=native('msg_B_dispatch','assistant',{content:dispatch('ses_new_child').native.content}),final=native('msg_B_final','assistant',{finish:'stop',content:[{type:'text',text:'B final'}]});
 const projected=projectHistory('ses_A',[user,dispatch(),native('msg_early','assistant',{finish:'stop',content:[]}),other,busy,report,next,final],false);
 expect(projected.messages.find(m=>m.info.id==='msg_dispatch')?.info.parentID).toBe('msg_user');
 expect(projected.messages.at(-2)!.info.parentID).toBe('msg_B');
 expect(projected.messages.at(-1)!.info.parentID).toBe('msg_B');
});

test('an unknown report stays unowned without stealing a proven active tool frame',()=>{
 const busy=native('msg_busy','assistant',{finish:'tool-calls',time:{created:2,completed:3},content:[{type:'tool',id:'call_read',name:'read',state:{status:'completed'}}]});
 const result=projectHistory('ses_A',[user,busy,report,assistant],false);
 expect(nativeInputRoots([user,busy,report,assistant]).has(report.id)).toBe(false);
 expect(result.messages.at(-1)!.info.parentID).toBe(user.id);
});

test('an explicit follow-up to a pending child keeps history on the original prompt, matching background ownership',()=>{
 const other=native('msg_other','user',{text:'Check progress'});
 const follow=native('msg_follow','assistant',{content:[{type:'tool',id:'follow',name:'subagent',state:{status:'completed',input:{sessionID:'ses_child'},metadata:{sessionID:'ses_child'}}}]});
 expect(projectHistory('ses_A',[user,dispatch(),other,follow,report,assistant],false).messages.at(-1)!.info.parentID).toBe('msg_user');
});

test('a verified foreign notification seals only a completed formal frame without session idle',()=>{
    const other=native('msg_B','user',{text:'Second'});
    const answer=native('msg_B_final','assistant',{finish:'stop',time:{created:10,completed:11},
        content:[{type:'text',text:'Answer',native:{phase:'final_answer'}}]});
    const frame=[user,dispatch(),other,answer];
    expect(projectHistory('ses_A',[...frame,report],true).messages.at(-1)?.info)
        .toMatchObject({parentID:'msg_B',finish:'stop',time:{completed:11}});
    for(const records of [frame,[other,answer,report],[user,dispatch(),answer,report]])
        expect(projectHistory('ses_A',records,true).messages.at(-1)?.info.finish).toBeUndefined();
});
