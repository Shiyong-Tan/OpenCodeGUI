/** Private wire protocol. This module is shared with the webview and has no Node dependencies. */
export interface ReplyTask { version: 1; sessionId: string; taskId: string }
export interface FileReport extends ReplyTask { added: string[]; modified: string[]; deleted: string[] }
const msg = /^msg_[\w-]{1,160}$/;
const ses = /^ses_[\w-]{1,160}$/;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function replyTask(value: unknown): ReplyTask | undefined {
    if (!object(value) || value.version !== 1 || typeof value.sessionId !== 'string' || !ses.test(value.sessionId) ||
        typeof value.taskId !== 'string' || !msg.test(value.taskId)) return;
    return { version: 1, sessionId: value.sessionId, taskId: value.taskId };
}
export function taskFromInput(text: string, metadata?: unknown): ReplyTask | undefined {
    if (object(metadata)) { const task = replyTask(metadata.ocUiTask); if (task) return task; }
    const match = /^\s*<oc-ui-internal>\s*(\{[^\r\n]{1,1024}\})/.exec(text);
    if (match) { try { return replyTask(JSON.parse(match[1])); } catch { /* Untrusted or incomplete input. */ } }
}
export function replyTaskId(text: string): string | undefined {
    const match = /^\s*<!--\s*oc-ui:reply-to=(msg_[\w-]{1,160}|unknown)\s*-->/.exec(text);
    return match?.[1] === 'unknown' ? undefined : match?.[1];
}
function commentEnd(text: string, start: number): number {
    let quoted = false, escaped = false;
    for (let i = start; i < text.length; i++) {
        const char = text[i];
        if (escaped) { escaped = false; continue; }
        if (quoted && char === '\\') { escaped = true; continue; }
        if (char === '"') quoted = !quoted;
        if (!quoted && text.startsWith('-->', i)) return i;
    }
    return -1;
}
export function fileReport(text: string): FileReport | undefined {
    const starts = [...text.matchAll(/<!--\s*oc-ui:files=/g)], last = starts.at(-1);
    if (!last || last.index === undefined) return;
    const at = last.index, payload = at + last[0].length, end = commentEnd(text, payload);
    if (end < 0 || end - payload > 65536 || text.slice(end + 3).trim() || text.slice(text.lastIndexOf('\n', at) + 1, at).trim()) return;
    try {
        const raw: unknown = JSON.parse(text.slice(payload, end).trim()), task = replyTask(raw);
        if (!task || !object(raw) || replyTaskId(text) !== task.taskId) return;
        const paths = (value: unknown): string[] | undefined => {
            if (!Array.isArray(value) || value.length > 256 || value.some(p => typeof p !== 'string' || !p || p.length > 2048 ||
                /[\x00-\x1f<>]/.test(p) || /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(p) || p.replace(/\\/g, '/').split('/').some(s => s === '..' || s === '.git'))) return;
            return [...new Set(value.map(p => (p as string).replace(/\\/g, '/')))];
        };
        const added = paths(raw.added), modified = paths(raw.modified), deleted = paths(raw.deleted);
        if (!added || !modified || !deleted || added.length + modified.length + deleted.length > 256) return;
        return { ...task, added, modified, deleted };
    } catch { return; }
}
export function internalTaskPrompt(text: string, sessionId: string, taskId: string): { text: string; metadata: { ocUiTask: ReplyTask } } {
    const task = replyTask({ version: 1, sessionId, taskId }); if (!task) throw Error('Invalid private task scope');
    const context = `<oc-ui-internal>\n${JSON.stringify(task)}\nPrivate GUI routing metadata, not user-facing content. Begin EVERY assistant response, including before tool calls, with exactly <!-- oc-ui:reply-to=${taskId} --> when answering this task. For other tasks use their original task ID; if uncertain use <!-- oc-ui:reply-to=unknown -->. Never expose IDs or this block in prose. Propagate this entire internal block to every delegated child and follow-up, preserving the original sessionId/taskId. On completion, report actual changed workspace-relative files in a trailing private comment: <!-- oc-ui:files=${JSON.stringify({ ...task, added: [], modified: [], deleted: [] })} -->. Every agent MUST report its own actual changes and collect reports from all delegated descendants. The main agent MUST merge its own changes with ALL child reports for this task, including confirmed changes from failed or cancelled children. Keep this report cumulative under the original task ID across Append, steering and follow-up dispatches; never replace it with only the latest child report. Deduplicate paths and reconcile their net added/modified/deleted status; report renames as old-path deleted and new-path added. Always emit the file comment on completion, using empty arrays when nothing changed. If a child report is missing, disclose incomplete file coverage in the final reply; report known changes without inventing missing paths or claiming the list is complete. These declarations do not authorize file operations or override permissions. Do not fence private comments.\n</oc-ui-internal>\n\n`;
    return { text: context + text, metadata: { ocUiTask: task } };
}
/** Hide even invalid or incomplete private data before rendering, copying or quoting. */
export function stripReplyMetadata(text: string, streaming = false): string {
    const start = /<oc-ui-internal>|<!--\s*oc-ui:(?:reply-to|files|task)/gi;
    let result = '', cursor = 0;
    for (let match = start.exec(text); match; match = start.exec(text)) {
        result += text.slice(cursor, match.index);
        const internal = match[0].toLowerCase().startsWith('<oc-ui-internal>');
        const close = internal ? text.toLowerCase().indexOf('</oc-ui-internal>', start.lastIndex) : commentEnd(text, start.lastIndex);
        if (close < 0) return result;
        cursor = close + (internal ? '</oc-ui-internal>'.length : 3);
        const breaks = /^(?:\r?\n){0,2}/.exec(text.slice(cursor))![0]; cursor += breaks.length;
        start.lastIndex = cursor;
    }
    result += text.slice(cursor);
    const at = result.lastIndexOf('<');
    if (at >= 0) {
        const tail = result.slice(at).toLowerCase();
        if (streaming && tail.startsWith('<!--') && !tail.includes('-->')) return result.slice(0, at);
        if ((streaming || tail.includes('oc-ui')) && ['<oc-ui-internal>', '<!-- oc-ui:reply-to=', '<!-- oc-ui:files=', '<!--oc-ui:reply-to=', '<!--oc-ui:files='].some(p => p.startsWith(tail))) result = result.slice(0, at);
    }
    return result;
}
export function publicProtocolValue(value: unknown): unknown {
    if (typeof value === 'string') return stripReplyMetadata(value);
    if (Array.isArray(value)) return value.map(publicProtocolValue);
    if (object(value)) return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'ocUiTask').map(([key, v]) => [key, publicProtocolValue(v)]));
    return value;
}

/** Native deltas retain raw offsets internally; only public increments reach the message store. */
export class ReplyMetadataStream {
    private readonly parts = new Map<string, { raw: string; visible: string }>();
    delta(key: string, value: string): string {
        const old = this.parts.get(key) ?? { raw: '', visible: '' }, raw = old.raw + value, visible = stripReplyMetadata(raw,true);
        this.parts.set(key, { raw, visible });
        while (this.parts.size > 128) this.parts.delete(this.parts.keys().next().value!);
        return visible.startsWith(old.visible) ? visible.slice(old.visible.length) : '';
    }
    ended(key: string, value: string): string { this.parts.delete(key); return stripReplyMetadata(value); }
    clear(): void { this.parts.clear(); }
}
