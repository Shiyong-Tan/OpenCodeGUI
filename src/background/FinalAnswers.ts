import { stripReplyMetadata } from '../association/ReplyMetadata';
import type { BackendMessage } from '../transport/protocol/BackendContract';

export interface FinalAnswer { messageId: string; text: string }
export function replyPhase(record: BackendMessage): 'commentary' | 'final_answer' | undefined {
    const parts=Array.isArray(record.native.content)?record.native.content.filter(p=>p?.type==='text'):[];
    if(parts.some(p=>p.native?.phase==='final_answer'))return 'final_answer';
    if(parts.length&&parts.every(p=>p.native?.phase==='commentary'))return 'commentary';
}
/** Native phase declares intent; neither a stop finish nor text length does. */
export function finalAnswer(record: BackendMessage): FinalAnswer | undefined {
    if (record.kind !== 'assistant' || !Array.isArray(record.native.content)) return;
    const completed = (record.native.time as {completed?:unknown} | undefined)?.completed;
    if (typeof completed !== 'number' || !Number.isFinite(completed) || completed < record.createdAt) return;
    const text = record.native.content.filter(part => part?.type === 'text' &&
        part.native?.phase === 'final_answer' && typeof part.text === 'string')
        .map(part => stripReplyMetadata(part.text as string)).join('\n\n');
    return text.trim() ? { messageId: record.id, text } : undefined;
}
/** Presentation only: receipts retain every answer and its proven prompt owner. */
export function finalAnswerPresentation(round: {finalAnswers?:FinalAnswer[];replyPhase?:string;replyId:string;text:string;phase:string}): {text:string;previousAnswers:FinalAnswer[]} {
    const answers=round.finalAnswers||[];
    const latest=answers[answers.length-1];
    const useReply=round.text.trim()&&(!['complete','failed'].includes(round.phase)||round.replyPhase!=='commentary');
    const selected=useReply?answers.find(answer=>answer.messageId===round.replyId)||{messageId:round.replyId,text:round.text}:latest;
    return {text:selected?.text||round.text,previousAnswers:answers.filter(answer=>answer.messageId!==selected?.messageId)};
}
export function finalAnswerDisplay(round: Parameters<typeof finalAnswerPresentation>[0]):string {
    return finalAnswerPresentation(round).text;
}
