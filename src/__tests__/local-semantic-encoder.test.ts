import { Worker } from 'worker_threads';
import { LocalSemanticEncoder } from '../association/LocalSemanticEncoder';
jest.mock('worker_threads',()=>({Worker:jest.fn().mockImplementation(()=>{
    const worker=new (require('events').EventEmitter)();
    worker.unref=jest.fn();worker.terminate=jest.fn(async()=>0);worker.postMessage=jest.fn();return worker;
})}));
const lastWorker=()=> (Worker as unknown as jest.Mock).mock.results.at(-1)!.value;
beforeEach(()=>jest.clearAllMocks());
test('one lazy worker handles correlated requests and disposal rejects remaining work',async()=>{
    const encoder=new LocalSemanticEncoder();expect(Worker).not.toHaveBeenCalled();
    const first=encoder.encode('First input',true),worker=lastWorker(),second=encoder.encode('Second input',false);
    const [a,b]=worker.postMessage.mock.calls.map(([value]:[{id:number}])=>value.id);
    worker.emit('message',{id:b,vectors:[[0,1]]});worker.emit('message',{id:a,vectors:[[1,0]]});
    expect(await first).toEqual([[1,0]]);expect(await second).toEqual([[0,1]]);expect(Worker).toHaveBeenCalledTimes(1);
    const pending=encoder.encode('Pending request',true);encoder.dispose();await expect(pending).rejects.toThrow('disposed');
    expect(worker.terminate).toHaveBeenCalledTimes(1);
});
test('failed worker requests are rejected together and immediate retry uses a backoff',async()=>{
    const encoder=new LocalSemanticEncoder(),pending=encoder.encode('Input',true),worker=lastWorker();
    worker.emit('error',Error('failed'));await expect(pending).rejects.toThrow('failed');
    await expect(encoder.encode('Retry',true)).rejects.toThrow('unavailable');expect(Worker).toHaveBeenCalledTimes(1);
    encoder.dispose();
});
