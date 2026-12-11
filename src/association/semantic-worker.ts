import { parentPort, workerData } from 'worker_threads';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { Tokenizer } from '@huggingface/tokenizers';
import type * as Ort from 'onnxruntime-web';
const assets=(workerData as {assets:string}).assets;
const ort:typeof Ort=require(path.join(assets,'runtime/ort.wasm.min.js'));
ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;
ort.env.wasm.wasmPaths=pathToFileURL(path.join(assets,'runtime')+path.sep).href;
ort.env.logLevel='error';
let session:Promise<Ort.InferenceSession>|undefined;
let tokenizer:Tokenizer|undefined;
let tail=Promise.resolve();
async function encode(text:string,query:boolean):Promise<number[][]>{
    tokenizer??=new Tokenizer(JSON.parse(fs.readFileSync(path.join(assets,'tokenizer.json'),'utf8')),{pad_token:'<pad>',unk_token:'<unk>'});
    session??=ort.InferenceSession.create(fs.readFileSync(path.join(assets,'onnx/model_quantized.onnx')),{executionProviders:['wasm']});
    const runner=await session;
    const prefix=tokenizer.encode(query?'query: ':'passage: ',{add_special_tokens:false}).ids;
    const body=tokenizer.encode(text,{add_special_tokens:false}).ids;
    const capacity=510-prefix.length,step=capacity-32;
    if(body.length>step*64)throw Error('Association text exceeds token-chunk budget');
    const vectors:number[][]=[];
    for(let offset=0;offset<body.length||!vectors.length;offset+=step){
        const ids=[0,...prefix,...body.slice(offset,offset+capacity),2];
        const feed:Record<string,Ort.Tensor>={};
        for(const name of runner.inputNames){
            const values=name==='input_ids'?ids:ids.map(()=>name==='attention_mask'?1:0);
            feed[name]=new ort.Tensor('int64',BigInt64Array.from(values,BigInt),[1,ids.length]);
        }
        const result=await runner.run(feed),hidden=result[runner.outputNames[0]],width=hidden.dims[2];
        if(width!==384)throw Error('Unexpected E5 output dimension');
        const values=hidden.data as Float32Array,vector=Array<number>(width).fill(0);
        for(let t=0;t<ids.length;t++)for(let d=0;d<width;d++)vector[d]+=values[t*width+d]/ids.length;
        const norm=Math.sqrt(vector.reduce((sum,n)=>sum+n*n,0));if(!Number.isFinite(norm)||!norm)throw Error('Invalid E5 norm');
        vectors.push(vector.map(n=>n/norm));
        if(offset+capacity>=body.length)break;
    }
    return vectors;
}
parentPort!.on('message',(message:{id:number;text:string;query:boolean})=>{
    tail=tail.catch(()=>undefined).then(async()=>{
        try{parentPort!.postMessage({id:message.id,vectors:await encode(message.text,message.query)});}
        catch{parentPort!.postMessage({id:message.id,error:'Local semantic encoding unavailable'});}
    });
});
