interface SegmentMessage {
    id?: string;
    role?: string;
    meta?: Record<string, unknown>;
}
interface SegmentView {
    timeline: readonly string[];
    messagesById: ReadonlyMap<string, SegmentMessage>;
    backgroundRounds?: readonly {
        rootId: string;
        anchorId: string;
        replyId: string;
        finalAnswers?: readonly { messageId: string }[];
    }[];
}

/** Presentation closure only: never widen native Undo or persisted segment members. */
export function segmentDisplayMembers(session: SegmentView, members: readonly string[]): string[] {
    const edges = new Map<string, Set<string>>();
    const link = (owner: unknown, id: string) => {
        if (typeof owner !== 'string' || !session.messagesById.has(id)) return;
        const dependents = edges.get(owner) || new Set<string>();
        dependents.add(id);
        edges.set(owner, dependents);
    };
    for (const round of session.backgroundRounds || []) {
        const replies = [round.anchorId, round.replyId, ...(round.finalAnswers || []).map(a => a.messageId)];
        // A reply may hide its backing/earlier replies, but cannot hide its user root.
        for (const owner of [round.rootId, ...replies]) for (const id of replies) link(owner, id);
    }
    for (const [id, message] of session.messagesById) {
        const meta = message.meta || {};
        const receipt = meta.backgroundReply as { anchorId?: string; rootId?: string } | undefined;
        if (message.role === 'assistant') {
            link(receipt?.anchorId, id);
            link(receipt?.rootId, id);
            const parent = meta.parentID || meta.parentId || meta.parentClientMessageId;
            if (typeof parent === 'string' && session.messagesById.get(parent)?.role === 'user') link(parent, id);
            for (const answer of Array.isArray(meta.previousAnswers) ? meta.previousAnswers : []) {
                if (answer && typeof answer.messageId === 'string') link(id, answer.messageId);
            }
        }
        if (meta.kind === 'changeList') {
            for (const owner of [meta.rootUserMessageId, meta.userMessageId, meta.anchorMessageId,
                meta.stableAnchorMessageId, meta.assistantMessageId]) link(owner, id);
        }
    }
    const selected = new Set(members), queue = [...selected];
    for (let index = 0; index < queue.length; index++) {
        for (const id of edges.get(queue[index]) || []) {
            if (!selected.has(id)) { selected.add(id); queue.push(id); }
        }
    }
    const ordered = session.timeline.filter(id => selected.delete(id));
    return [...ordered, ...selected];
}
