import { Worker } from 'worker_threads';
import * as path from 'path';
import type { SemanticEncoder } from './StagedMessageMatcher';
export class LocalSemanticEncoder implements SemanticEncoder {
    private worker?:Worker;
    private next=0;
    private unavailableUntil=0;
    private readonly pending=new Map<number,{resolve:(value:number[][])=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();
    encode(text:string,query:boolean):Promise<number[][]>{
        if(Date.now()<this.unavailableUntil||text.length>250000||this.pending.size>=64)return Promise.reject(Error('Local association unavailable or request bound'));
        if(!this.worker){
            const worker=this.worker=new Worker(path.join(__dirname,'semantic-worker.js'),{workerData:{assets:path.resolve(__dirname,'../../assets/message-association')}});
            worker.unref();
            worker.on('message',(message:{id:number;vectors?:number[][];error?:string})=>{
                const item=this.pending.get(message.id);if(!item)return;clearTimeout(item.timer);this.pending.delete(message.id);
                if(message.error||!Array.isArray(message.vectors)){this.unavailableUntil=Date.now()+30000;item.reject(Error(message.error||'Invalid local encoder output'));}else item.resolve(message.vectors);
            });
            worker.on('error',()=>this.fail(worker,'Local association worker failed'));
            worker.on('exit',()=>this.fail(worker,'Local association worker exited'));
        }
        return new Promise((resolve,reject)=>{
            const worker=this.worker!;
            const id=++this.next;
            const timer=setTimeout(()=>this.fail(worker,'Local association deadline exceeded'),15000);timer.unref();
            this.pending.set(id,{resolve,reject,timer});worker.postMessage({id,text,query});
        });
    }
    private fail(worker:Worker,message:string){
        if(this.worker!==worker)return;this.worker=undefined;void worker.terminate();
        this.unavailableUntil=Date.now()+30000;
        for(const item of this.pending.values()){clearTimeout(item.timer);item.reject(Error(message));}this.pending.clear();
    }
    dispose(){if(this.worker)this.fail(this.worker,'Local association disposed');}
}
