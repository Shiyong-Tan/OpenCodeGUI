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
        .map(part => part.text as string).join('\n\n');
    return text.trim() ? { messageId: record.id, text } : undefined;
}
/** The raw latest reply remains separate from the combined display. */
export function finalAnswerDisplay(round: {finalAnswers?:FinalAnswer[];replyPhase?:string;replyId:string;text:string;phase:string}): string {
    if (!round.finalAnswers?.length) return round.text;
    const texts = round.finalAnswers.map(answer => answer.text);
    if ((!['complete','failed'].includes(round.phase) || round.replyPhase!=='commentary') && round.text.trim() &&
        !round.finalAnswers.some(answer => answer.messageId === round.replyId)) texts.push(round.text);
    return texts.join('\n\n');
}
