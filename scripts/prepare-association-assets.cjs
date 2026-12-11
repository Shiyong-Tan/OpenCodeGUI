'use strict';
const fs=require('fs'),path=require('path'),{Readable}=require('stream'),{pipeline}=require('stream/promises'),{createHash}=require('crypto');
const root=path.resolve(__dirname,'..'),dir=path.join(root,'assets','message-association');
const revision='761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const hashes={
 'config.json':'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
 'tokenizer.json':'0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
 'onnx/model_quantized.onnx':'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
};
const valid=(file,hash)=>fs.existsSync(file)&&createHash('sha256').update(fs.readFileSync(file)).digest('hex')===hash;
(async()=>{
 fs.mkdirSync(path.join(dir,'onnx'),{recursive:true});fs.mkdirSync(path.join(dir,'runtime'),{recursive:true});
 for(const file of ['tokenizer.json','config.json','onnx/model_quantized.onnx']){
  const dest=path.join(dir,file);if(valid(dest,hashes[file]))continue;
  const staging=dest+'.download';
  const cached=path.join(root,'.lab/association-benchmark/models/e5',file);
  try{
   if(valid(cached,hashes[file]))fs.copyFileSync(cached,staging);
   else{
    const response=await fetch(`https://huggingface.co/Xenova/multilingual-e5-small/resolve/${revision}/${file}`,{signal:AbortSignal.timeout(240000)});
    if(!response.ok)throw Error('Cannot prepare bundled E5 model: '+response.status);
    await pipeline(Readable.fromWeb(response.body),fs.createWriteStream(staging));
   }
   if(!valid(staging,hashes[file]))throw Error('Bundled E5 model digest mismatch: '+file);
   fs.renameSync(staging,dest);
  }finally{if(fs.existsSync(staging))fs.unlinkSync(staging);}
 }
 for(const file of ['ort.wasm.min.js','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'])fs.copyFileSync(path.join(root,'node_modules/onnxruntime-web/dist',file),path.join(dir,'runtime',file));
 fs.writeFileSync(path.join(dir,'provenance.json'),JSON.stringify({model:'Xenova/multilingual-e5-small',revision,hashes,runtime:require('../node_modules/onnxruntime-web/package.json').version}));
 console.log('Prepared local E5 association assets');
})().catch(e=>{console.error(String(e));process.exitCode=1;});
