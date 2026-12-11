'use strict';
// Local CPU inference only. Captures never leave this process.
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {LocalSemanticEncoder}=require('../../out/association/LocalSemanticEncoder');
const {StagedMessageMatcher}=require('../../out/association/StagedMessageMatcher');
const {NativeMessageAssociations}=require('../../out/association/NativeMessageAssociations');
const encoder=new LocalSemanticEncoder(),matcher=new StagedMessageMatcher(encoder),owner=new NativeMessageAssociations(matcher);
(async()=>{
 const start=performance.now(),capture=process.argv[2];
 if(capture){
  const file=path.resolve(capture),root=path.resolve(__dirname,'../..');
  if(!file.startsWith(root+path.sep))throw Error('Replay capture must be inside the GUI repository');
  const records=JSON.parse(fs.readFileSync(file,'utf8'));
  const result=await owner.resolve(records[0].sessionId,records);
  console.log(JSON.stringify({elapsedMs:performance.now()-start,records:records.length,decisions:[...result.decisions],unresolved:[...result.unresolved]},null,2));
 }else{
  const decision=await matcher.match('The PDF font renderer was rebuilt with Times New Roman text and matching equations.',[
   {rootId:'pilot',task:'Pilot feasibility',assistant:'Test whether bubble interaction distance can be identified from trajectory data.'},
   {rootId:'fonts',task:'PDF typography',assistant:'Rebuild the tutorial PDF using Times New Roman fonts and improve equation typography.'},
  ]);
  assert.equal(decision?.rootId,'fonts');
  const chunks=await encoder.encode('The trajectory observations estimate uncertainty. '.repeat(160),false);
  assert(chunks.length>1,'Long text must be chunked rather than truncated');
  assert(chunks.every(vector=>vector.length===384&&Math.abs(Math.hypot(...vector)-1)<1e-5));
  console.log(JSON.stringify({smoke:'passed',elapsedMs:performance.now()-start,chunks:chunks.length,decision}));
 }
})().catch(error=>{console.error(String(error));process.exitCode=1;}).finally(()=>owner.dispose());
