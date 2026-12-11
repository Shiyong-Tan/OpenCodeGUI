import type { BackgroundScope } from '../background/BackgroundProtocol';
import type { ChangeListRecord } from './ChangeListInjection';
import type { SessionMap } from '../undo/types';

export function ownedSettlementRecord(record:ChangeListRecord|undefined,scope:BackgroundScope):record is ChangeListRecord {
    return !!record&&record.promptOwned===true&&record.id===`system:changeList:prompt:${scope.rootId}`&&
        (record.rootUserMessageId||record.userMessageId)===scope.rootId&&record.anchorMessageId===scope.anchorId;
}
/** Explicit successful publication, including empty/read-only results, is durable. */
export function settledPromptRecord(record:ChangeListRecord|undefined,scope:BackgroundScope,replyId:string):boolean {
    return ownedSettlementRecord(record,scope)&&record.settlementPending!==true&&record.settledReplyId===replyId&&(!record.unverifiedFiles?.length||record.fileEvidenceVersion===2);
}
/** Old versions need persisted Git proof; a file list or commit name alone is insufficient. */
export function legacyPromptSettlement(record:ChangeListRecord|undefined,scope:BackgroundScope,replyId:string,map:SessionMap|null):boolean {
    return ownedSettlementRecord(record,scope)&&!record.settledReplyId&&record.settlementPending!==true&&!!record.commitHead&&
        ![scope.rootId,scope.anchorId].some(id=>map?.pendingPromptChanges?.includes(id))&&
        [scope.rootId,scope.anchorId,replyId].every(id=>map?.msgToCommit?.[id]===record.commitHead);
}
