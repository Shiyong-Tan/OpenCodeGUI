'use strict';
const fs=require('fs'),zlib=require('zlib');
const bytes=fs.readFileSync(require('path').join(__dirname,'../media/task-tags.bundle.js'));
if(bytes.length>16384||zlib.gzipSync(bytes).length>6144)throw Error('Task tag bundle exceeds budget');
if(!bytes.includes('prompt-task-tags')||bytes.includes('serviceAuthorization'))throw Error('Invalid task tag bundle boundary');
console.log(JSON.stringify({taskTags:{bytes:bytes.length,gzip:zlib.gzipSync(bytes).length}}));
