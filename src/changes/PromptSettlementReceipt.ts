import type { BackgroundScope } from '../background/BackgroundProtocol';
import type { ChangeListRecord } from './ChangeListInjection';
import type { SessionMap } from '../undo/types';

export function ownedSettlementRecord(record:ChangeListRecord|undefined,scope:BackgroundScope):record is ChangeListRecord {
    return !!record&&record.promptOwned===true&&record.id===`system:changeList:prompt:${scope.rootId}`&&
        (record.rootUserMessageId||record.userMessageId)===scope.rootId&&record.anchorMessageId===scope.anchorId;
}
/** Collection is at most once per terminal native reply, independent of Git readiness. */
export function collectedPromptRecord(record:ChangeListRecord|undefined,scope:BackgroundScope,replyId:string):boolean {
    return ownedSettlementRecord(record,scope)&&record.fileEvidenceVersion===3&&record.collectedReplyId===replyId&&
        ['collecting','complete','failed'].includes(record.collectionState||'');
}
/** Explicit successful publication, including empty/read-only results, is durable. */
export function settledPromptRecord(record:ChangeListRecord|undefined,scope:BackgroundScope,replyId:string,requiredVersion?:string):boolean {
    return ownedSettlementRecord(record,scope)&&record.settlementPending!==true&&record.settledReplyId===replyId&&(!requiredVersion||record.settledRoundVersion===requiredVersion)&&(!record.unverifiedFiles?.length||record.fileEvidenceVersion===2);
}
export function backgroundSettlementVersion(snapshot:unknown,scope:BackgroundScope,replyId:string):string|undefined{
    const rounds=(snapshot as {sessionData?:{meta?:{backgroundRounds?:Array<BackgroundScope&{replyId:string;completionNotice?:string;version:string}>}}})?.sessionData?.meta?.backgroundRounds;
    return rounds?.find(r=>r.sessionId===scope.sessionId&&r.rootId===scope.rootId&&r.anchorId===scope.anchorId&&r.replyId===replyId&&r.completionNotice==='missing_summary')?.version;
}
/** Old versions need persisted Git proof; a file list or commit name alone is insufficient. */
export function legacyPromptSettlement(record:ChangeListRecord|undefined,scope:BackgroundScope,replyId:string,map:SessionMap|null):boolean {
    return ownedSettlementRecord(record,scope)&&!record.settledReplyId&&record.settlementPending!==true&&!!record.commitHead&&
        ![scope.rootId,scope.anchorId].some(id=>map?.pendingPromptChanges?.includes(id))&&
        [scope.rootId,scope.anchorId,replyId].every(id=>map?.msgToCommit?.[id]===record.commitHead);
}
