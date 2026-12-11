export interface SegmentState {
    noticeKey: string;
    anchorMsgId: string;
    endMsgId: string;
    memberMsgIds: string[];
    mergedInvalidSegments?: SegmentState[];
    applied?: boolean;
    restoreAllowed?: boolean;
    collapsed?: boolean;
    createdAt: number;
    updatedAt: number;
}

export type UndoSegmentsBySession = Map<string, Map<string, SegmentState>>;

export function hydrateUndoSegments(raw: string | undefined): UndoSegmentsBySession {
    const hydrated: UndoSegmentsBySession = new Map();
    if (!raw) return hydrated;
    const parsed = JSON.parse(raw) as Record<string, Record<string, SegmentState>>;
    for (const [sessionId, segments] of Object.entries(parsed)) {
        const segmentMap = new Map<string, SegmentState>();
        for (const [noticeKey, segment] of Object.entries(segments)) {
            segmentMap.set(noticeKey, segment);
        }
        hydrated.set(sessionId, segmentMap);
    }
    return hydrated;
}

export function serializeUndoSegments(segmentsBySession: UndoSegmentsBySession): string {
    const serialized: Record<string, Record<string, SegmentState>> = {};
    for (const [sessionId, segmentMap] of segmentsBySession) {
        const segments: Record<string, SegmentState> = {};
        for (const [noticeKey, segment] of segmentMap) segments[noticeKey] = segment;
        serialized[sessionId] = segments;
    }
    return JSON.stringify(serialized);
}

/** Preserve the entire saved tree; invalid cyclic/oversized payloads must not silently flatten it. */
export function sanitizeSegmentSnapshot(value: unknown, now = Date.now): SegmentState | null {
    const ancestors = new Set<string>(); let count = 0;
    const visit = (input: unknown): SegmentState | null => {
        if (!input || typeof input !== 'object') return null;
        const row = input as Partial<SegmentState>;
        if (typeof row.noticeKey !== 'string') return null;
        if (ancestors.has(row.noticeKey) || ancestors.size >= 64 || ++count > 4096) throw Error('Invalid reverted segment tree');
        const members = Array.isArray(row.memberMsgIds) ? [...new Set(row.memberMsgIds.filter(id => typeof id === 'string' && id.startsWith('msg_')))] : [];
        const anchor = typeof row.anchorMsgId === 'string' && row.anchorMsgId.startsWith('msg_') ? row.anchorMsgId : members[0];
        if (!anchor || !members.length) return null;
        ancestors.add(row.noticeKey);
        const children = (Array.isArray(row.mergedInvalidSegments) ? row.mergedInvalidSegments : []).map(visit).filter((child): child is SegmentState => !!child);
        ancestors.delete(row.noticeKey);
        return {noticeKey:row.noticeKey,anchorMsgId:anchor,endMsgId:typeof row.endMsgId === 'string' && row.endMsgId.startsWith('msg_') ? row.endMsgId : members[members.length-1],
            memberMsgIds:members,mergedInvalidSegments:children,applied:row.applied ?? true,restoreAllowed:row.restoreAllowed !== false,collapsed:row.collapsed !== false,
            createdAt:typeof row.createdAt === 'number' ? row.createdAt : now(),updatedAt:typeof row.updatedAt === 'number' ? row.updatedAt : now()};
    };
    return visit(value);
}

/** Previously reverted descendants remain excluded even when they are still individually restorable. */
export function revertedSegmentMembers(segment: Partial<SegmentState>): string[] {
    if (segment.applied === false) return [];
    return [...new Set([...(segment.memberMsgIds || []), ...(segment.mergedInvalidSegments || []).flatMap(revertedSegmentMembers)])];
}
