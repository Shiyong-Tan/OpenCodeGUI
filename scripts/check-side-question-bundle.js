const fs=require('fs'),path=require('path'),zlib=require('zlib');
const source=fs.readFileSync(path.join(__dirname,'../media/side-question.bundle.js'),'utf8');
const bytes=Buffer.byteLength(source),gzipBytes=zlib.gzipSync(source).length;
if(bytes>24576||gzipBytes>8192||!source.includes('side-question-toggle')||source.includes('Bearer ')||source.includes('serviceAuthorization'))throw Error('Side question bundle size or boundary failed');
console.log(JSON.stringify({sideQuestion:{bytes,gzipBytes,limits:{bytes:24576,gzipBytes:8192}}}));
const preferences=fs.readFileSync(path.join(__dirname,'../media/preferences.bundle.js'),'utf8');
const preferenceBytes=Buffer.byteLength(preferences),preferenceGzip=zlib.gzipSync(preferences).length;
if(preferenceBytes>16384||preferenceGzip>6144||!preferences.includes('ui-settings-toggle'))throw Error('Preferences bundle size or boundary failed');
console.log(JSON.stringify({preferences:{bytes:preferenceBytes,gzipBytes:preferenceGzip,limits:{bytes:16384,gzipBytes:6144}}}));
