import { BackgroundRoundReader } from '../background/BackgroundRoundReader';
import { message } from '../transport/protocol/V2Codec';
import type { V2Backend } from '../transport/protocol/V2Backend';
const scope={sessionId:'ses_parent',rootId:'msg_A',anchorId:'msg_anchorA'};
function fixture(){
    let now=100;const record=(id:string,type:string,extra:Record<string,unknown>={})=>message({id,type,time:{created:++now},...(type==='assistant'?{content:[]}:{}),...extra},scope.sessionId);
    const assistant=(id:string,text:string,child?:string)=>record(id,'assistant',{content:[{type:'text',text},...(child?[{type:'tool',id:'call_'+child,name:'subagent',state:{status:'completed',input:{},metadata:{sessionID:child,status:'running'},content:[]}}]:[])]});
    const report=(id:string,childID:string)=>record(id,'synthetic',{metadata:{source:'subagent',childID,state:'completed'},description:'Finished'});
    let rows=[record('msg_A','user'),assistant('msg_startA','Starting','ses_childA'),assistant('msg_anchorA','Working in background'),record('msg_idleA','idle',{outcome:'succeeded'})];
    let active:Record<string,string>={ses_childA:'running'};
    const getSession=jest.fn(async(id:string)=>({id,parentId:id==='ses_parent'?undefined:'ses_parent',location:{directory:'D:/workspace'},native:{time:{updated:now}},title:id}));
    const messages=jest.fn(async(id:string,input:any)=>{
        if(id!=='ses_parent')return {items:[]};
        const data=[...rows].reverse(),offset=input.cursor?Number(input.cursor):0,items=data.slice(offset,offset+input.limit);
        return {items,...(offset+items.length<data.length?{next:String(offset+items.length)}:{})};
    });
    const backend={transport:{connection:{directory:'D:/workspace'}},sessions:{getSession,messages},controls:{active:async()=>active}} as unknown as V2Backend;
    return {backend,record,assistant,report,getSession,messages,rows:()=>rows,push:(...items:typeof rows)=>rows.push(...items),active:(value:typeof active)=>active=value};
}
test('an early final remains a background projection while a later prompt keeps its independent native owner',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    const first=(await reader.read(f.backend,[scope]))[0];expect(first).toMatchObject({phase:'working',anchorId:'msg_anchorA',replyId:'msg_anchorA',children:[{sessionId:'ses_childA'}]});
    f.push(f.record('msg_B','user'),f.assistant('msg_replyB','Reply to B'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope]))[0].text).toBe('Working in background');
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_resultA','The PPT is ready'),f.record('msg_doneA','idle',{outcome:'succeeded'}));f.active({ses_parent:'running'});
    const complete=(await reader.read(f.backend,[scope]))[0];expect(complete).toMatchObject({phase:'complete',replyId:'msg_resultA',text:'The PPT is ready',parentId:'msg_reportA',children:[]});
    expect(complete.orderedIds).toEqual(f.rows().map(r=>r.id));expect(reader.reportRoot('ses_parent','ses_childA')).toBeUndefined();
    expect(reader.messageRoot('ses_parent','msg_reportA')).toBe('msg_A');
    expect(reader.messageRoot('ses_parent','msg_replyB')).toBe('msg_B');
});
test('two background rounds finish out of order without borrowing the other reply or child',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();f.push(f.record('msg_B','user'),f.assistant('msg_startB','Starting B','ses_childB'),f.assistant('msg_anchorB','B working'),f.record('msg_idleB','idle',{outcome:'succeeded'}));
    f.active({ses_childA:'running',ses_childB:'running'});const other={...scope,rootId:'msg_B',anchorId:'msg_anchorB'};
    expect((await reader.read(f.backend,[scope,other])).map(r=>r.childIds)).toEqual([['ses_childA'],['ses_childB']]);
    f.push(f.report('msg_reportB','ses_childB'),f.assistant('msg_resultB','B complete'),f.record('msg_doneB','idle',{outcome:'succeeded'}));f.active({ses_childA:'running'});
    const [a,b]=await reader.read(f.backend,[scope,other]);expect(a.phase).toBe('working');expect(b).toMatchObject({phase:'complete',text:'B complete'});
});
test('a child report or tool-only execution cannot seal an older waiting message as the final report',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();await reader.read(f.backend,[scope]);f.active({});
    f.push(f.report('msg_reportA','ses_childA'),f.record('msg_doneA','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope]))[0].phase).toBe('summarizing');
    f.push(f.record('msg_toolOnly','assistant'),f.record('msg_idleAgain','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[scope]))[0].phase).not.toBe('complete');
});
test('already completed child work before the anchor, ordinary unrelated roots and foreign children do not establish a background task',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    const last=f.rows().splice(2);f.push(f.report('msg_beforeAnchor','ses_childA'),...last);f.active({});
    expect(await reader.read(f.backend,[scope])).toEqual([]);
    await expect(reader.read(f.backend,[{...scope,anchorId:'msg_wrong'}])).resolves.toEqual([]);
    const foreign=fixture();foreign.getSession.mockImplementation(async(id:string)=>({id,parentId:'ses_foreign',location:{directory:'D:/workspace'},native:{time:{updated:1}},title:id}));
    await expect(new BackgroundRoundReader().read(foreign.backend,[scope])).rejects.toThrow('ancestry');
});

test('a nested running descendant prevents closure, and its sealed waiting reply cannot become the final result',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();
    f.getSession.mockImplementation(async(id:string)=>({id,parentId:id==='ses_parent'?undefined:id==='ses_nested'?'ses_childA':'ses_parent',location:{directory:'D:/workspace'},native:{time:{updated:1}},title:id}));
    f.push(f.report('msg_reportA','ses_childA'),f.assistant('msg_waiting','Waiting for nested work'),f.record('msg_waitIdle','idle',{outcome:'succeeded'}));f.active({ses_nested:'running'});
    const waiting=(await reader.read(f.backend,[scope]))[0];expect(waiting).toMatchObject({phase:'working',replySealed:true,children:[{sessionId:'ses_nested'}]});
    f.active({});const checkpoint={...scope,waitingReplyId:'msg_waiting'};
    expect((await reader.read(f.backend,[checkpoint]))[0].phase).toBe('summarizing');
    f.push(f.report('msg_reportAgain','ses_childA'),f.assistant('msg_result','Nested work verified'),f.record('msg_lastIdle','idle',{outcome:'succeeded'}));
    expect((await reader.read(f.backend,[checkpoint]))[0]).toMatchObject({phase:'complete',text:'Nested work verified'});
});

test('unresolved child reuse across roots stays uncertain instead of attributing a completion to either task',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();f.push(f.record('msg_B','user'),f.assistant('msg_startB','Reused child','ses_childA'),f.assistant('msg_anchorB','B waiting'));
    f.push(f.report('msg_report','ses_childA'),f.assistant('msg_unknown','Ambiguous report'),f.record('msg_idle','idle',{outcome:'succeeded'}));f.active({});
    const rows=await reader.read(f.backend,[scope,{...scope,rootId:'msg_B',anchorId:'msg_anchorB'}]);
    expect(rows.map(r=>r.phase)).toEqual(['working','working']);expect(reader.reportRoot('ses_parent','ses_childA')).toBe('unknown');
});

test('a read started before service invalidation cannot repopulate routing ownership',async()=>{
    const f=fixture(),reader=new BackgroundRoundReader();let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    const original=f.getSession.getMockImplementation()!;
    f.getSession.mockImplementation(async id=>{await gate;return original(id);});
    const pending=reader.read(f.backend,[scope]);reader.clearRouting();release();
    await expect(pending).rejects.toThrow('binding changed');
    expect(reader.reportRoot('ses_parent','ses_childA')).toBeUndefined();expect(reader.messageRoot('ses_parent','msg_anchorA')).toBeUndefined();
});
