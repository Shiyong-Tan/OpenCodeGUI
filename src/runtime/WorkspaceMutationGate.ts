import { KeyedSerialQueue } from './KeyedSerialQueue';

/** Read-only preparation stays outside this gate. Admission invalidates old file proofs. */
export class WorkspaceMutationGate {
    private readonly queue=new KeyedSerialQueue();
    private generation=0;
    get revision():number { return this.generation; }
    admit<T>(work:()=>Promise<T>):Promise<T> {
        this.generation++;
        return this.queue.run('workspace',work);
    }
    /** Immutable reported paths need no stale ancestry proof; serialize only the Git write. */
    checkpoint<T>(work:()=>Promise<T>):Promise<T> { return this.queue.run('workspace',work); }
    commit<T>(revision:number,work:()=>Promise<T>):Promise<T|undefined> {
        return this.queue.run('workspace',()=>revision===this.generation?work():Promise.resolve(undefined));
    }
}
