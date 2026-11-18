import { GoalRootReader } from '../goal/GoalRootReader';
import { goalRootPosition, parseGoalRoot, type GoalRootRecovery } from '../goal/GoalRootProtocol';
import { restoreGoalRoot } from '../goal/GoalRootSnapshot';
import { preserveGoalReplySuffix } from '../goal/GoalReplySnapshot';
import { SnapshotStore } from '../history/SnapshotStore';
import type { V2Backend } from '../transport/protocol/V2Backend';
import type { GoalState } from '../goal/GoalProtocol';
import * as fs from 'fs';
import * as path from 'path';

const root: GoalRootRecovery = { sessionId:'ses_A',goalId:'goal_A',id:'msg_root',text:'Original objective and criteria',createdAt:100,
    orderedIds:['msg_old','msg_root','msg_reply','msg_append'],genesis:false };
const goal: GoalState = { id:'goal_A',objective:root.text,status:'paused',rounds:1,maxRounds:50,updatedAt:100 };
const messages = Object.freeze([
    {id:'msg_old',role:'user',text:'Older final'}, {id:'msg_reply',role:'assistant',text:'Progress'},
    {id:'msg_append',role:'user',text:'Later instruction',meta:{appendedPrompts:[{text:'Keep this append'}]}}
]);
const snapshot = () => ({sessionId:'ses_A',sessionData:{messages,segments:[{stableId:'undo-old'}],
    meta:{timelineMessageIds:messages.map(m=>m.id)}}});

test('repairs exactly the missing native Goal root without rewriting Append, sealed records, order or undo', () => {
    const original=snapshot(),fixed=restoreGoalRoot(original,root) as ReturnType<typeof snapshot>;
    expect(fixed.sessionData.meta.timelineMessageIds).toEqual(['msg_old','msg_root','msg_reply','msg_append']);
    expect(fixed.sessionData.messages.filter(m=>m.id!==root.id)).toEqual(original.sessionData.messages);
    fixed.sessionData.messages.filter(m=>m.id!==root.id).forEach((m,i)=>expect(m).toBe(original.sessionData.messages[i]));
    expect(fixed.sessionData.segments).toBe(original.sessionData.segments);
    expect(fixed.sessionData.messages[1]).toMatchObject({id:root.id,role:'user',text:root.text});
    expect((fixed.sessionData.meta as any).goalHistory).toEqual([{sessionId:'ses_A',goalId:'goal_A',id:'msg_root',kind:'root'}]);
    expect(restoreGoalRoot(fixed,root)).toBe(fixed);
});

test('unknown gaps, reversed order and unproven head or tail never authorize insertion', () => {
    expect(goalRootPosition(['msg_append','msg_old'],root)).toBeUndefined();
    expect(goalRootPosition(['msg_old','msg_unverified','msg_reply'],root)).toBeUndefined();
    expect(goalRootPosition(['msg_reply'],root)).toBeUndefined();
    expect(goalRootPosition(['msg_old','local-unproven-tail'],root)).toBeUndefined();
    expect(goalRootPosition(['msg_old'],root)).toBe(1);
    expect(goalRootPosition(['msg_reply'],{...root,genesis:true})).toBe(0);
    expect(()=>parseGoalRoot({...root,orderedIds:['msg_root','msg_root']},'ses_A','goal_A')).toThrow();
    expect(()=>parseGoalRoot(root,'ses_B','goal_A')).toThrow();
    expect(()=>parseGoalRoot(root,'ses_A','goal_B')).toThrow();
});

test('backing records and undo segments prevent resurrection; foreign sessions cannot be repaired', () => {
    const original=snapshot();
    for(const changed of [
        {...original,sessionId:'ses_B'},
        {...original,sessionData:{...original.sessionData,segments:[{messageIds:['msg_root']}]}},
        {...original,sessionData:{...original.sessionData,meta:{...original.sessionData.meta,segmentBackingMessageIds:['msg_root']}}},
        {...original,sessionData:{...original.sessionData,messages:[...messages,{id:'msg_root',role:'user',text:'Hidden'}]}}
    ]) expect(restoreGoalRoot(changed,root)).toBe(changed);
});

test('native discovery uses metadata, contiguous pagination and original identity; caches per backend and Goal', async () => {
    const record=(id:string,kind='user',metadata:unknown={})=>({id,sessionId:'ses_A',kind,createdAt:100,native:{metadata,...(id==='msg_root'?{description:'Native Goal'}:{})}});
    const read=jest.fn(async (_s:string,query:any)=>query.cursor?{items:[record('msg_root','synthetic',{source:'goal',goalID:'goal_A'}),record('msg_old')]}:
        {items:[record('msg_append'),record('msg_reply','assistant')],next:'older'});
    const backend={sessions:{messages:read}} as unknown as V2Backend,reader=new GoalRootReader();
    expect(await reader.read(backend,'ses_A',goal,['msg_old','msg_append'])).toEqual(root);
    expect(read).toHaveBeenCalledTimes(2);
    await reader.read(backend,'ses_A',goal,['msg_old']);expect(read).toHaveBeenCalledTimes(2);
    expect(await reader.read(backend,'ses_A',{...goal,id:'goal_B'},['msg_old'])).toBeUndefined();
    const foreign={sessions:{messages:async()=>({items:[{...record('msg_root'),sessionId:'ses_B'}]})}} as unknown as V2Backend;
    await expect(reader.read(foreign,'ses_A',goal,[])).rejects.toThrow('identity');
    const manual={sessions:{messages:async()=>({items:[record('msg_root','user',{source:'goal',goalID:'goal_A'})]})}} as unknown as V2Backend;
    expect(await reader.read(manual,'ses_A',goal,[])).toBeUndefined();
});

test('recovered root survives stale snapshot writes and disk reload, but respects a later undo boundary', async () => {
    const base=path.resolve('.lab/goal/snapshot-tests');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'root-'));
    try {
        const make=()=>new SnapshotStore({getDirectory:()=>directory,ensureDir:async()=>{},preserveBeforeWrite:preserveGoalReplySuffix});
        const store=make(),old=snapshot();await store.writeAtomic('ses_A',old);
        await store.updateAtomic('ses_A',value=>restoreGoalRoot(value,root));
        await store.writeAtomic('ses_A',old);
        const loaded=(await make().read('ses_A'))!.obj;
        expect(loaded.sessionData.messages.map((m:any)=>m.id)).toEqual(['msg_old','msg_root','msg_reply','msg_append']);
        expect(loaded.sessionData.messages.filter((m:any)=>m.id!==root.id)).toEqual(messages);
        expect(loaded.sessionData.segments).toEqual(old.sessionData.segments);
        const undone={...old,sessionData:{...old.sessionData,segments:[{messageIds:['msg_root']}]}};
        await store.writeAtomic('ses_A',undone);
        expect((await make().read('ses_A'))!.obj.sessionData.messages).toEqual(messages);
    } finally {if(!path.resolve(directory).startsWith(base+path.sep))throw Error('Fixture escaped');fs.rmSync(directory,{recursive:true,force:true});}
});
