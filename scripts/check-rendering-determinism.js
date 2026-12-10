/* eslint-disable no-console */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const bundle = path.join(root, 'media', 'rendering.bundle.js');
function buildAndHash() {
  const result = spawnSync(process.execPath, ['scripts/build-rendering.js'], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return crypto.createHash('sha256').update(fs.readFileSync(bundle)).update(fs.readFileSync(path.join(root, 'media', 'supervisor.bundle.js'))).update(fs.readFileSync(path.join(root, 'media', 'continuation.bundle.js'))).update(fs.readFileSync(path.join(root, 'media', 'goal.bundle.js'))).update(fs.readFileSync(path.join(root, 'media', 'side-question.bundle.js'))).update(fs.readFileSync(path.join(root, 'media', 'preferences.bundle.js'))).update(fs.readFileSync(path.join(root, 'media', 'features.bundle.js'))).update(fs.readFileSync(path.join(root, 'media', 'task-tags.bundle.js'))).digest('hex');
}

const first = buildAndHash();
const second = buildAndHash();
if (first !== second) throw new Error(`Non-deterministic bundle hashes: ${first} != ${second}`);
console.log(`Deterministic production bundle SHA-256: ${first}`);
