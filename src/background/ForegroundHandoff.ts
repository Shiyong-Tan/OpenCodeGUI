import type { FinalizeTurnIdentity } from '../continuation/TurnIdentityResolver';
import type { BackgroundRound, BackgroundScope } from './BackgroundProtocol';

/** Presentation receipt only: the main turn still seals and releases the composer. */
export interface ForegroundHandoff extends BackgroundScope { round?: BackgroundRound }
interface Reader {
    readonly supportsIndependentBackgroundTasks: boolean;
    beginBackgroundHandoff?(scope:BackgroundScope):void;
    readBackgroundRounds(scopes: BackgroundScope[], anchors: ReadonlyMap<string,string>): Promise<BackgroundRound[]>;
    isNativePromptFinal(scope: BackgroundScope): Promise<boolean>;
}
export async function readForegroundHandoff(reader: Reader, identity: FinalizeTurnIdentity,
    log: (message: string) => void): Promise<ForegroundHandoff | undefined> {
    const rootId = identity.rootUserMessageId || identity.userMessageId;
    if (!reader.supportsIndependentBackgroundTasks || !rootId || !identity.assistantMessageId) return;
    const scope = { sessionId: identity.sessionId, rootId, anchorId: identity.assistantMessageId };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        reader.beginBackgroundHandoff?.(scope);
        const observe = async (): Promise<ForegroundHandoff | undefined> => {
            const rounds = await reader.readBackgroundRounds([scope], new Map([[scope.anchorId, rootId]]));
            const round = rounds.find(r => r.sessionId === scope.sessionId && r.rootId === rootId && r.anchorId === scope.anchorId);
            if (!round && await reader.isNativePromptFinal(scope)) return;
            // Terminal follow-ups must be persisted by the monitor before replacing
            // the original reply. Until then this bubble is awaiting delivery.
            return { ...scope, ...(round && !['complete','failed'].includes(round.phase) ? { round } : {}) };
        };
        // Slow/unavailable observation must not hold the composer. The existing
        // persisted monitor owns recovery; this receipt owns no polling loop.
        return await Promise.race([observe(), new Promise<ForegroundHandoff>(resolve => {
            timer = setTimeout(() => resolve(scope), 1000);
        })]);
    } catch (error) {
        log(`EXT: background.handoff.deferred | sessionId=${scope.sessionId} | anchorId=${scope.anchorId} | error=${String(error)}`);
        return scope;
    } finally { if (timer) clearTimeout(timer); }
}
