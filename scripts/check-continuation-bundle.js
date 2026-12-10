/* eslint-disable no-console */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const file = path.resolve(__dirname, '..', 'media', 'continuation.bundle.js');
if (!fs.existsSync(file)) throw new Error('Build media/continuation.bundle.js first');
const text = fs.readFileSync(file, 'utf8');
const minifiedBytes = Buffer.byteLength(text);
const gzipBytes = zlib.gzipSync(text).length;
// Includes background receipts, root-scoped append and atomic pre-final handoff validation.
// Handoff and formal-answer receipt validation each add 1 KiB; keep the gzip ceiling.
const limits = { minified: 72_704, gzip: 20_480 };
if (!text.includes('__ocContinuation')) throw new Error('Versioned continuation facade is missing');
if (minifiedBytes > limits.minified || gzipBytes > limits.gzip) {
  throw new Error(`Continuation bundle exceeds size limit: ${JSON.stringify({ minifiedBytes, gzipBytes, limits })}`);
}
console.log(JSON.stringify({ minifiedBytes, gzipBytes, limits }));
