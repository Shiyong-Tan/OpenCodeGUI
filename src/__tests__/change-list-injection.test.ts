import { injectChangeListRecords, type ChangeListRecord } from '../changes/ChangeListInjection';

function record(id: string, anchorMessageId: string, createdAt = 1): ChangeListRecord {
    return { id, anchorMessageId, createdAt, commitHead: `head-${id}`, commitBase: `base-${id}`, files: [`${id}.ts`] };
}

describe('change-list injection', () => {
    test('a prompt-owned background list cannot be migrated to a later continuation owner on reload',()=>{
        const list={...record('cl-A','msg_A'),promptOwned:true,sharedFiles:['shared.py']};
        const result=injectChangeListRecords({messages:[{id:'msg_A',role:'assistant',text:'A'},{id:'msg_B',role:'assistant',text:'B'}],records:[list],resolveOwner:()=> 'msg_B'});
        expect(result.messages.map(m=>m.id)).toEqual(['msg_A','cl-A','msg_B']);
        expect(result.messages[1].meta?.sharedFiles).toEqual(['shared.py']);
    });
    test('places records immediately after their resolved owner in creation order', () => {
        const result = injectChangeListRecords({
            messages: [
                { role: 'user', id: 'msg-user', text: 'request' },
                { role: 'assistant', id: 'msg-owner', text: 'done' },
                { role: 'user', id: 'msg-later', text: 'later' },
            ],
            records: [record('cl-late', 'msg-old', 2), record('cl-early', 'msg-old', 1)],
            resolveOwner: (candidate) => candidate === 'msg-old' ? 'msg-owner' : candidate,
        });
        expect(result.messages.map((message) => message.id)).toEqual([
            'msg-user', 'msg-owner', 'cl-early', 'cl-late', 'msg-later',
        ]);
        expect(result.counts.injectedByResolvedAnchor).toBe(2);
    });

    test('converts an existing placeholder with the same id without duplicating it', () => {
        const result = injectChangeListRecords({
            messages: [{ role: 'system', id: 'cl-existing', text: 'placeholder', meta: { preserved: true } }],
            records: [record('cl-existing', 'missing')],
            resolveOwner: (candidate) => candidate,
        });
        expect(result.messages).toHaveLength(1);
        expect(result.messages[0]).toEqual(expect.objectContaining({
            id: 'cl-existing', role: 'system', text: '',
            meta: expect.objectContaining({ kind: 'changeList', preserved: true, files: ['cl-existing.ts'] }),
        }));
        expect(result.counts.convertedByExistingId).toBe(1);
    });

    test('does not append records whose owner cannot be resolved', () => {
        const missing: string[] = [];
        const result = injectChangeListRecords({
            messages: [{ role: 'assistant', id: 'msg-owner', text: 'done' }],
            records: [record('cl-missing', 'msg-gone')],
            resolveOwner: (candidate) => candidate,
            onMissingAnchor: (item) => missing.push(item.id),
        });
        expect(result.messages.map((message) => message.id)).toEqual(['msg-owner']);
        expect(missing).toEqual(['cl-missing']);
    });
});

test('readonly related-file metadata survives reload and stays attached to the original assistant despite another foreground owner',()=>{
 const r={...record('related-A','msg_A',1),files:['related.py'],sharedFiles:['related.py'],unverifiedFiles:['related.py'],settlementPending:true,promptOwned:true};
 const restored=JSON.parse(JSON.stringify([r]));
 const next=injectChangeListRecords({messages:[{id:'msg_A',role:'assistant',text:'A final'},{id:'msg_B',role:'assistant',text:'B final'}],records:restored,resolveOwner:()=> 'msg_B'});
 expect(next.messages.map(m=>m.id)).toEqual(['msg_A','related-A','msg_B']);
 expect(next.messages[1].meta).toMatchObject({unverifiedFiles:['related.py'],settlementPending:true,promptOwned:true,anchorMessageId:'msg_A'});
});

test('a persisted empty settlement receipt does not become a visible file card on reload',()=>{
 const messages:import('../changes/ChangeListInjection').SessionMessage[]=[{id:'msg_root',role:'user',text:'Question'},{id:'msg_anchor',role:'assistant',text:'Answer'}];
 const result=injectChangeListRecords({messages,records:[{id:'system:changeList:prompt:msg_root',files:[],promptOwned:true,settledReplyId:'msg_final',anchorMessageId:'msg_anchor',rootUserMessageId:'msg_root',commitHead:'',commitBase:'',createdAt:1}],resolveOwner:()=>null});
 expect(result.messages).toEqual(messages);
});
