/** A failure releases only its own mailbox; independent owners never wait on it. */
export class KeyedSerialQueue {
    private readonly tails = new Map<string, Promise<unknown>>();
    run<T>(key: string, work: () => Promise<T>): Promise<T> {
        const job = (this.tails.get(key) || Promise.resolve()).catch(() => undefined).then(work);
        this.tails.set(key, job);
        void job.finally(() => { if (this.tails.get(key) === job) this.tails.delete(key); }).catch(() => undefined);
        return job;
    }
}
