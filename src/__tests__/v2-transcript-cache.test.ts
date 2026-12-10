import { V2Backend } from '../transport/protocol/V2Backend';
import { V2Transport } from '../transport/protocol/V2Transport';
import { message } from '../transport/protocol/V2Codec';
import { BackendOperationError, type BackendMessage } from '../transport/protocol/BackendContract';

const record = (id: string, kind: string, extra = {}, session = 'ses_A') => message({id,type:kind,time:{created:1,completed:2},
    ...(kind==='user'?{text:id}:kind==='assistant'?{content:[{type:'text',text:id}]}:kind==='idle'?{outcome:'succeeded'}:{}),...extra},session);
function fixture(initial: BackendMessage[]) {
    let rows = initial;
    const backend = new V2Backend({} as V2Transport);
    const pages = jest.spyOn(backend.sessions,'messages').mockImplementation(async (_session,input={})=>{
        const ordered=input.order==='desc'?[...rows].reverse():rows;
        const from=Number(input.cursor || 0),limit=input.limit || 200;
        return {items:ordered.slice(from,from+limit),next:from+limit<ordered.length?String(from+limit):undefined};
    });
    jest.spyOn(backend.controls,'active').mockResolvedValue({});
    return {backend,pages,set:(next:BackendMessage[])=>{rows=next;}};
}
const sealed = () => [record('msg_user','user'),record('msg_answer','assistant'),record('msg_idle','idle')];

test('a warm completed execution reads only its new suffix and preserves full projection identity',async()=>{
    const initial=[record('msg_user','user'),...Array.from({length:500},(_,i)=>record(`msg_step${i}`,'assistant')),record('msg_idle','idle')];
    const f=fixture(initial);await f.backend.projection('ses_A');expect(f.pages).toHaveBeenCalledTimes(3);
    f.pages.mockClear();f.set([...initial,record('msg_next','user'),record('msg_final','assistant'),record('msg_done','idle')]);
    const result=await f.backend.projection('ses_A');
    expect(f.pages).toHaveBeenCalledTimes(1);expect(f.pages).toHaveBeenCalledWith('ses_A',{order:'desc',limit:8,cursor:undefined});
    expect(result.messages.at(-1)!.info).toMatchObject({id:'msg_final',parentID:'msg_next',finish:'stop'});
    expect(result.messages.slice(0,-2).map(m=>m.info.id)).toEqual(initial.filter(m=>m.kind!=='idle').map(m=>m.id));
});

test('mutable text and tool state after the sealed prefix are fetched again',async()=>{
    const initial=[...sealed(),record('msg_next','user'),record('msg_work','assistant',{time:{created:3},content:[{type:'text',text:'Partial'},{type:'tool',id:'call_A',name:'shell',state:{status:'running'}}]})];
    const f=fixture(initial);await f.backend.transcript('ses_A');
    f.set([...initial.slice(0,-1),record('msg_work','assistant',{content:[{type:'text',text:'Complete'},{type:'tool',id:'call_A',name:'shell',state:{status:'completed'}}]}),record('msg_done','idle')]);
    const result=await f.backend.projection('ses_A');
    expect(result.messages.at(-1)!.parts).toEqual(expect.arrayContaining([expect.objectContaining({text:'Complete'}),expect.objectContaining({state:expect.objectContaining({status:'completed'})})]));
    expect(result.messages.at(-1)!.info.finish).toBe('stop');
});

test('a missing boundary replaces the prefix with a complete fresh transcript, never resurrecting reverted records',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');
    f.set([record('msg_new','user'),record('msg_new_reply','assistant'),record('msg_new_idle','idle')]);
    expect((await f.backend.transcript('ses_A')).map(r=>r.id)).toEqual(['msg_new','msg_new_reply','msg_new_idle']);
});

test('a changed boundary triggers a cold proof instead of joining incompatible histories',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');f.pages.mockClear();
    f.set([...sealed().slice(0,-1),record('msg_idle','idle',{outcome:'failed'})]);
    expect((await f.backend.projection('ses_A')).outcome).toBe('failed');
    expect(f.pages.mock.calls.map(call=>call[1]?.order)).toEqual(['desc',undefined]);
});

test('unsealed transcripts are not cached as immutable prefixes',async()=>{
    const f=fixture([record('msg_user','user'),record('msg_stream','assistant',{time:{created:2}})]);
    await f.backend.transcript('ses_A');await f.backend.transcript('ses_A');
    expect(f.pages.mock.calls.map(call=>call[1]?.order)).toEqual([undefined,undefined]);
});

test('an idle after an unresolved tool does not make that tool part of an immutable prefix',async()=>{
    const f=fixture([record('msg_user','user'),record('msg_tool','assistant',{content:[{type:'tool',id:'call_A',name:'shell',state:{status:'running'}}]}),record('msg_idle','idle')]);
    await f.backend.transcript('ses_A');await f.backend.transcript('ses_A');
    expect(f.pages.mock.calls.map(call=>call[1]?.order)).toEqual([undefined,undefined]);
});



test('a native running status still suppresses an old idle final after a cache hit',async()=>{
    const f=fixture(sealed());await f.backend.projection('ses_A');
    jest.spyOn(f.backend.controls,'active').mockResolvedValue({ses_A:'running'});
    const next=await f.backend.projection('ses_A');expect(next.active).toBe(true);expect(next.outcome).toBeUndefined();expect(next.messages.at(-1)!.info.finish).toBeUndefined();
});

test('explicit invalidation discards a warm prefix',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');f.pages.mockClear();f.backend.invalidateTranscript('ses_A');
    await f.backend.transcript('ses_A');expect(f.pages.mock.calls[0][1]?.order).toBeUndefined();
});

test('failed refresh does not commit a partial prefix and later recovery succeeds',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');
    f.pages.mockRejectedValueOnce(new BackendOperationError('authentication','GET transcript'));
    await expect(f.backend.transcript('ses_A')).rejects.toThrow('authentication');
    expect((await f.backend.transcript('ses_A')).at(-1)!.id).toBe('msg_idle');
});

test('different sessions remain independent and native duplicates fail closed',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');
    f.set(sealed().map(r=>({...r,sessionId:'ses_B'})));await f.backend.transcript('ses_B');
    f.pages.mockResolvedValueOnce({items:[record('msg_x','assistant'),record('msg_x','assistant')],next:'next'});
    await expect(f.backend.transcript('ses_A')).rejects.toThrow('duplicate');
});

test('invalidation during a refresh rejects its stale result and does not refill the cache',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');
    let release!:(value:{items:BackendMessage[]})=>void;
    f.pages.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
    const pending=f.backend.transcript('ses_A');await Promise.resolve();await Promise.resolve();
    f.backend.invalidateTranscript('ses_A');release({items:[...sealed()].reverse()});
    await expect(pending).rejects.toThrow('invalidated');f.pages.mockClear();
    await f.backend.transcript('ses_A');expect(f.pages.mock.calls[0][1]?.order).toBeUndefined();
});

test('queued reads obtain fresh suffixes rather than sharing a pre-final in-flight response',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');f.pages.mockClear();
    let release!:(value:{items:BackendMessage[]})=>void;
    f.pages.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
    const first=f.backend.transcript('ses_A');await Promise.resolve();await Promise.resolve();
    const second=f.backend.transcript('ses_A');f.set([...sealed(),record('msg_new','user'),record('msg_final','assistant'),record('msg_done','idle')]);
    release({items:[...sealed()].reverse()});
    expect((await first).at(-1)!.id).toBe('msg_idle');expect((await second).at(-1)!.id).toBe('msg_done');expect(f.pages).toHaveBeenCalledTimes(2);
});

test('an oversized fresh suffix retries the same cursor at a smaller size',async()=>{
    const f=fixture(sealed());await f.backend.transcript('ses_A');f.pages.mockClear();
    f.pages.mockRejectedValueOnce(new BackendOperationError('invalid_response','V2 response bound'));
    await f.backend.transcript('ses_A');expect(f.pages.mock.calls.map(c=>c[1]?.limit)).toEqual([8,4]);
});

test('the connection-local cache evicts the oldest session instead of retaining unbounded history',async()=>{
    const f=fixture(sealed());
    for(let i=0;i<5;i++){f.set(sealed().map(r=>({...r,sessionId:`ses_${i}`})));await f.backend.transcript(`ses_${i}`);}
    f.pages.mockClear();f.set(sealed().map(r=>({...r,sessionId:'ses_0'})));await f.backend.transcript('ses_0');
    expect(f.pages.mock.calls[0][1]?.order).toBeUndefined();
});
