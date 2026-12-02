const fs=require('fs'),path=require('path'),zlib=require('zlib');
const source=fs.readFileSync(path.join(__dirname,'../media/side-question.bundle.js'),'utf8');
const bytes=Buffer.byteLength(source),gzipBytes=zlib.gzipSync(source).length;
if(bytes>24576||gzipBytes>8192||!source.includes('side-question-toggle')||source.includes('Bearer ')||source.includes('serviceAuthorization'))throw Error('Side question bundle size or boundary failed');
console.log(JSON.stringify({sideQuestion:{bytes,gzipBytes,limits:{bytes:24576,gzipBytes:8192}}}));
