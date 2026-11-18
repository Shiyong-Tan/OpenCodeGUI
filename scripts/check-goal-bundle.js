const fs = require('fs'), zlib = require('zlib');
const source = fs.readFileSync(require('path').join(__dirname, '../media/goal.bundle.js'), 'utf8');
const bytes = Buffer.byteLength(source), gzipBytes = zlib.gzipSync(source).length;
// Includes validated full native reply ingestion in addition to activity, identity and clock projections.
if (bytes > 29696 || gzipBytes > 10240 || !source.includes('goal-enable') || source.includes('serviceAuthorization') || source.includes('Bearer ')) throw new Error('Goal bundle size or boundary failed');
console.log(JSON.stringify({ goal: { bytes, gzipBytes, limits: { bytes: 29696, gzipBytes: 10240 } } }));
