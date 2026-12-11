'use strict';
// Downloads public model assets only. No prompts or session data leave the machine.
const fs=require('fs'),path=require('path'),{Readable}=require('stream'),{pipeline}=require('stream/promises');
const root=path.resolve(__dirname,'../..');
const output=path.resolve(process.argv[2]||path.join(root,'.lab/association-benchmark/models'));
if(!output.startsWith(root+path.sep))throw Error('Model directory must remain inside the GUI repository');
const models=[
 ['minilm','Xenova/paraphrase-multilingual-MiniLM-L12-v2','2c4055b12046f11709e9df2c122e59ffbdc2f900'],
 ['e5','Xenova/multilingual-e5-small','761b726dd34fb83930e26aab4e9ac3899aa1fa78'],
 ['reranker','Xenova/bge-reranker-base','280bcc27a84e0b898c251e06fddb25171bd9b101'],
];
(async()=>{for(const [name,repo,revision]of models){
 const dir=path.join(output,name),manifest=path.join(dir,'provenance.json');
 fs.mkdirSync(path.join(dir,'onnx'),{recursive:true});
 const files=['tokenizer.json','config.json','onnx/model_quantized.onnx'];
 const old=fs.existsSync(manifest)?JSON.parse(fs.readFileSync(manifest,'utf8')):undefined;
 if(old?.repo===repo&&old?.revision===revision&&files.every(f=>fs.existsSync(path.join(dir,f))&&fs.statSync(path.join(dir,f)).size>0)){console.log('Cached',name);continue;}
 for(const file of files){
  const response=await fetch(`https://huggingface.co/${repo}/resolve/${revision}/${file}`,{signal:AbortSignal.timeout(240000)});
  if(!response.ok)throw Error(`${repo}/${file}: ${response.status}`);
  await pipeline(Readable.fromWeb(response.body),fs.createWriteStream(path.join(dir,file)));
 }
 fs.writeFileSync(manifest,JSON.stringify({repo,revision}));console.log('Downloaded',name);
}})().catch(error=>{console.error(String(error));process.exitCode=1});
