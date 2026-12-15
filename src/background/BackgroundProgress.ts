import { createHash } from 'crypto';
import type { BackgroundRound } from './BackgroundProtocol';

/** Display samples can change every second without new agent/tool work. */
export function backgroundProgressKey(round:BackgroundRound):string {
    return createHash('sha256').update(JSON.stringify([round.replyId,round.text,round.phase,
        round.children.map(child=>[child.sessionId,child.text,child.tools.map(tool=>[
            tool.sessionId,tool.assistantMessageId,tool.callId,tool.name,tool.status,tool.input
        ])])])).digest('hex');
}
