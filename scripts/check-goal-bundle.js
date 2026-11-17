const fs = require('fs'), zlib = require('zlib');
const source = fs.readFileSync(require('path').join(__dirname, '../media/goal.bundle.js'), 'utf8');
const bytes = Buffer.byteLength(source), gzipBytes = zlib.gzipSync(source).length;
// Includes bounded live observations, the post-final view and explicit resume presentation links.
if (bytes > 20480 || gzipBytes > 7168 || !source.includes('goal-enable') || source.includes('serviceAuthorization') || source.includes('Bearer ')) throw new Error('Goal bundle size or boundary failed');
console.log(JSON.stringify({ goal: { bytes, gzipBytes, limits: { bytes: 20480, gzipBytes: 7168 } } }));
