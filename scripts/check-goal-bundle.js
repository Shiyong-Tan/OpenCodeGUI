const fs = require('fs'), zlib = require('zlib');
const source = fs.readFileSync(require('path').join(__dirname, '../media/goal.bundle.js'), 'utf8');
const bytes = Buffer.byteLength(source), gzipBytes = zlib.gzipSync(source).length;
// Includes bounded live observations, the post-final view and explicit resume links and validated child-detail projections.
if (bytes > 22528 || gzipBytes > 8192 || !source.includes('goal-enable') || source.includes('serviceAuthorization') || source.includes('Bearer ')) throw new Error('Goal bundle size or boundary failed');
console.log(JSON.stringify({ goal: { bytes, gzipBytes, limits: { bytes: 22528, gzipBytes: 8192 } } }));
