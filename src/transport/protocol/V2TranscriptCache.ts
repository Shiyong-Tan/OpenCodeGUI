import { BackendOperationError, type BackendMessage } from './BackendContract';
import type { V2SessionAdapter } from './V2SessionAdapter';

interface Prefix { records: BackendMessage[]; bytes: number }
/** Connection-local read cache; never a writer of visible history or lifecycle state. */
export class V2TranscriptCache {
    private readonly prefixes = new Map<string, Prefix>();
    private readonly jobs = new Map<string, Promise<BackendMessage[]>>();
    private readonly epochs = new Map<string, number>();
    constructor(private readonly full: (session: string) => Promise<BackendMessage[]>,
        private readonly page: V2SessionAdapter['messages']) {}

    invalidate(session: string): void {
        this.prefixes.delete(session);
        if (this.jobs.has(session)) this.epochs.set(session, (this.epochs.get(session) || 0) + 1);
    }
    read(session: string): Promise<BackendMessage[]> {
        const epoch = this.epochs.get(session) || 0;
        const job = (this.jobs.get(session) || Promise.resolve()).catch(() => undefined).then(async () => {
            this.check(session, epoch);
            const old = this.prefixes.get(session);
            const result = old ? await this.suffix(session, old) : { records: await this.full(session) };
            this.check(session, epoch);
            this.remember(session, result.records, result.prefix);
            return result.records;
        });
        this.jobs.set(session, job);
        void job.finally(() => { if (this.jobs.get(session) === job) { this.jobs.delete(session); this.epochs.delete(session); } }).catch(() => undefined);
        return job;
    }
    private check(session: string, epoch: number): void {
        if ((this.epochs.get(session) || 0) !== epoch) throw new BackendOperationError('superseded', 'V2 transcript cache invalidated');
    }
    private async suffix(session: string, old: Prefix): Promise<{ records: BackendMessage[]; prefix?: Prefix }> {
        const boundary = old.records.at(-1)!;
        const incoming: BackendMessage[] = [], ids = new Set<string>(), cursors = new Set<string>();
        let cursor: string | undefined, limit = 8, smallPages = 0;
        for (let pages = 0; pages < 25600; pages++) {
            let page;
            try { page = await this.page(session, { order: 'desc', limit, cursor }); }
            catch (error) {
                if (!(error instanceof BackendOperationError) || error.operation !== 'V2 response bound' || limit === 1) throw error;
                limit = Math.max(1, Math.floor(limit / 2));
                continue;
            }
            for (const record of page.items) {
                if (record.sessionId !== session || ids.has(record.id)) throw new BackendOperationError('invalid_response', 'V2 duplicate or foreign transcript identity');
                ids.add(record.id); incoming.push(record);
                if (incoming.length > 25600) throw new BackendOperationError('invalid_response', 'V2 transcript message bound');
                if (record.id === boundary.id) {
                    if (JSON.stringify(record.native) !== JSON.stringify(boundary.native)) return { records: await this.full(session) };
                    const earlier = new Set(old.records.slice(0, -1).map(item => item.id));
                    if (incoming.some(item => earlier.has(item.id))) throw new BackendOperationError('invalid_response', 'V2 transcript suffix overlaps prefix');
                    return { records: [...old.records.slice(0, -1), ...incoming.reverse()], prefix: old };
                }
            }
            // Missing boundary: this complete fresh transcript replaces the cache;
            // never retain an old prefix across a deleted/reverted native suffix.
            if (!page.next) return { records: incoming.reverse() };
            if (cursors.has(page.next)) throw new BackendOperationError('invalid_response', 'V2 transcript pagination bound');
            cursors.add(page.next); cursor = page.next;
            const bytes = Buffer.byteLength(JSON.stringify(page.items.map(record => record.native)));
            if (bytes > 4 * 1024 * 1024) { limit = Math.max(1, Math.floor(page.items.length * 4 * 1024 * 1024 / bytes)); smallPages = 0; }
            else if (++smallPages >= 16) { limit = Math.min(200, limit * 2); smallPages = 0; }
        }
        throw new BackendOperationError('invalid_response', 'V2 transcript pagination bound');
    }
    private remember(session: string, records: BackendMessage[], old?: Prefix): void {
        let end = -1;
        for (let index = 0; index < records.length; index++) {
            const record = records[index];
            const time = record.native?.time as Record<string, unknown> | undefined;
            if (record.kind === 'assistant' && (typeof time?.completed !== 'number' ||
                record.tools.some(tool => tool.status === 'running' || tool.status === 'streaming'))) break;
            if (record.kind === 'idle' && record.outcome) end = index;
        }
        this.prefixes.delete(session);
        if (end < 0) return;
        const prefix = records.slice(0, end + 1);
        const bytes = (old?.bytes || 0) + prefix.slice(old?.records.length || 0)
            .reduce((size, record) => size + Buffer.byteLength(JSON.stringify(record.native)), 0);
        const maxBytes = 32 * 1024 * 1024;
        if (bytes > maxBytes) return;
        this.prefixes.set(session, { records: prefix, bytes });
        while (this.prefixes.size > 4 || [...this.prefixes.values()].reduce((size, entry) => size + entry.bytes, 0) > maxBytes)
            this.prefixes.delete(this.prefixes.keys().next().value!);
    }
}
