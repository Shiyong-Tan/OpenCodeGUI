import { hydrateUndoSegments, serializeUndoSegments, sanitizeSegmentSnapshot, revertedSegmentMembers, type SegmentState } from '../undo/UndoSegmentPersistence';

const segment: SegmentState = {
    noticeKey: 'system:undo:msg_a',
    anchorMsgId: 'msg_a',
    endMsgId: 'msg_b',
    memberMsgIds: ['msg_a', 'msg_b'],
    restoreAllowed: true,
    createdAt: 1,
    updatedAt: 2,
};

describe('undo segment persistence', () => {
    test('round-trips sessions and notice-key maps without rewriting segment fields', () => {
        const source = new Map([['session-a', new Map([[segment.noticeKey, segment]])]]);
        const hydrated = hydrateUndoSegments(serializeUndoSegments(source));
        expect(hydrated.get('session-a')?.get(segment.noticeKey)).toEqual(segment);
    });

    test('uses an empty registry when storage is absent', () => {
        expect(hydrateUndoSegments(undefined).size).toBe(0);
    });

    test('keeps malformed JSON observable to the caller', () => {
        expect(() => hydrateUndoSegments('{')).toThrow();
    });
});

test('nested restorable/discarded receipts preserve all levels and independent fold states',()=>{
 const grand={...segment,noticeKey:'grand',memberMsgIds:['msg_c'],collapsed:false,restoreAllowed:false};
 const child={...segment,noticeKey:'child',memberMsgIds:['msg_b'],collapsed:true,mergedInvalidSegments:[grand]};
 const outer={...segment,noticeKey:'outer',memberMsgIds:['msg_a'],mergedInvalidSegments:[child]};
 const copy=sanitizeSegmentSnapshot(outer)!;
 expect(copy).toMatchObject(outer);expect(copy.mergedInvalidSegments![0]).not.toBe(child);
 expect(revertedSegmentMembers(copy)).toEqual(['msg_a','msg_b','msg_c']);
 const hydrated=hydrateUndoSegments(serializeUndoSegments(new Map([['ses_A',new Map([['outer',copy]])]])));
 expect(hydrated.get('ses_A')!.get('outer')).toEqual(copy);
});
test('cyclic segment payloads fail instead of flattening valid ancestors',()=>{
 const cyclic={...segment,mergedInvalidSegments:[] as SegmentState[]};cyclic.mergedInvalidSegments.push(cyclic);
 expect(()=>sanitizeSegmentSnapshot(cyclic)).toThrow('Invalid reverted segment tree');
});
