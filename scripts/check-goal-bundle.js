const fs = require('fs'), zlib = require('zlib');
const source = fs.readFileSync(require('path').join(__dirname, '../media/goal.bundle.js'), 'utf8');
const bytes = Buffer.byteLength(source), gzipBytes = zlib.gzipSync(source).length;
// Includes premeasurement Goal user/assistant/clock projection and native root recovery.
if (bytes > 36864 || gzipBytes > 12288 || !source.includes('goal-enable') || source.includes('serviceAuthorization') || source.includes('Bearer ')) throw new Error('Goal bundle size or boundary failed');
console.log(JSON.stringify({ goal: { bytes, gzipBytes, limits: { bytes: 36864, gzipBytes: 12288 } } }));
