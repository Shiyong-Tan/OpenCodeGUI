import * as fs from 'fs';
import * as path from 'path';

export class SnapshotStore {
    private readonly writes = new Map<string, Promise<unknown>>();
    constructor(private readonly options: {
        getDirectory(): string;
        ensureDir(directory: string): Promise<void>;
        preserveBeforeWrite?(previous: unknown, next: unknown): unknown;
    }) {}

    getFile(sessionId: string): string {
        return path.join(this.options.getDirectory(), `${sessionId}.json`);
    }

    async writeAtomic(sessionId: string, payload: unknown): Promise<number> {
        return this.serialize(sessionId, async () => {
            const current = this.options.preserveBeforeWrite ? await this.read(sessionId) : null;
            const next = this.options.preserveBeforeWrite ? this.options.preserveBeforeWrite(current?.obj, payload) : payload;
            return this.writeDirect(sessionId, next);
        });
    }

    async updateAtomic(sessionId: string, update: (current: unknown) => unknown): Promise<number> {
        return this.serialize(sessionId, async () => {
            const current = await this.read(sessionId), next = update(current?.obj);
            if (!next || next === current?.obj) return 0;
            return this.writeDirect(sessionId, next);
        });
    }

    private serialize<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
        const job = (this.writes.get(sessionId) || Promise.resolve()).catch(() => undefined).then(work);
        this.writes.set(sessionId, job);
        void job.finally(() => { if (this.writes.get(sessionId) === job) this.writes.delete(sessionId); }).catch(() => undefined);
        return job;
    }

    private async writeDirect(sessionId: string, payload: unknown): Promise<number> {
        const directory = this.options.getDirectory();
        await this.options.ensureDir(directory);
        const filePath = this.getFile(sessionId);
        const temporaryPath = `${filePath}.tmp`;
        const text = JSON.stringify(payload, null, 2);
        await fs.promises.writeFile(temporaryPath, text, 'utf-8');
        await fs.promises.rename(temporaryPath, filePath);
        return Buffer.byteLength(text, 'utf-8');
    }

    async read(sessionId: string): Promise<{ obj: any; bytes: number } | null> {
        const filePath = this.getFile(sessionId);
        if (!fs.existsSync(filePath)) return null;
        const text = await fs.promises.readFile(filePath, 'utf-8');
        return { obj: JSON.parse(text), bytes: Buffer.byteLength(text, 'utf-8') };
    }
}
