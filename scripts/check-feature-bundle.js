/* eslint-disable no-console */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const file = path.resolve(__dirname, '..', 'media', 'features.bundle.js');
if (!fs.existsSync(file)) throw new Error('Build media/features.bundle.js first');
const text = fs.readFileSync(file, 'utf8');
const minifiedBytes = Buffer.byteLength(text);
const gzipBytes = zlib.gzipSync(text).length;
// Chat selection clipboard routing adds <2 KiB; see production-bundle-compaction.md.
// Includes the proportional context ring and keyboard-accessible compact state.
// Original-prompt changelists add <512 bytes for shared-file warnings and safe routing.
// Read-only related-file provenance and settlement notices add <1 KiB raw / 512 bytes gzip.
const limits = { minified: 64512, gzip: 21248 };
if (!text.includes('__ocFeatures')) throw new Error('Versioned feature facade is missing');
if (minifiedBytes > limits.minified || gzipBytes > limits.gzip) {
  throw new Error(`Feature bundle exceeds size limit: ${JSON.stringify({ minifiedBytes, gzipBytes, limits })}`);
}
console.log(JSON.stringify({ minifiedBytes, gzipBytes, limits }));
