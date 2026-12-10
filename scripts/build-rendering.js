/* eslint-disable no-console */
'use strict';

const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const watch = process.argv.includes('--watch');
const development = watch || process.argv.includes('--development');
const options = {
  entryPoints: [path.join(root, 'webview-src', 'rendering', 'index.ts')],
  outfile: path.join(root, 'media', 'rendering.bundle.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  minify: !development,
  sourcemap: development ? 'linked' : false,
  sourcesContent: development,
  legalComments: 'none',
  charset: 'utf8',
  logLevel: 'info',
};

const featureOptions = {
  ...options,
  entryPoints: [path.join(root, 'webview-src', 'features', 'index.ts')],
  outfile: path.join(root, 'media', 'features.bundle.js'),
};

const undoOptions = {
  ...options,
  entryPoints: [path.join(root, 'webview-src', 'undo', 'index.ts')],
  outfile: path.join(root, 'media', 'undo.bundle.js'),
};

const continuationOptions = {
  ...options,
  entryPoints: [path.join(root, 'webview-src', 'continuation', 'index.ts')],
  outfile: path.join(root, 'media', 'continuation.bundle.js'),
};

const completionOptions = {
  ...options,
  entryPoints: [path.join(root, 'webview-src', 'completion', 'index.ts')],
  outfile: path.join(root, 'media', 'word-completion.bundle.js'),
};

const supervisorOptions = {
  ...options,
  entryPoints: [path.join(root, 'webview-src', 'supervisor', 'index.ts')],
  outfile: path.join(root, 'media', 'supervisor.bundle.js'),
};

const goalOptions = { ...options, entryPoints: [path.join(root, 'webview-src', 'goal', 'index.ts')], outfile: path.join(root, 'media', 'goal.bundle.js') };
const sideOptions = { ...options, entryPoints: [path.join(root, 'webview-src', 'side-question', 'index.ts')], outfile: path.join(root, 'media', 'side-question.bundle.js') };
const preferenceOptions = { ...options, entryPoints: [path.join(root, 'webview-src', 'preferences', 'index.ts')], outfile: path.join(root, 'media', 'preferences.bundle.js') };

const taskTagOptions = { ...options, entryPoints: [path.join(root, 'webview-src', 'task-tags', 'index.ts')], outfile: path.join(root, 'media', 'task-tags.bundle.js') };

async function run() {
  if (watch) {
    const [renderingContext, featureContext, undoContext, continuationContext, completionContext, supervisorContext, goalContext, sideContext, preferenceContext, taskTagContext] = await Promise.all([
      esbuild.context(options),
      esbuild.context(featureOptions),
      esbuild.context(undoOptions),
      esbuild.context(continuationOptions),
      esbuild.context(completionOptions),
      esbuild.context(supervisorOptions),
      esbuild.context(goalOptions),
      esbuild.context(sideOptions),
      esbuild.context(preferenceOptions),
      esbuild.context(taskTagOptions),
    ]);
    await Promise.all([
      renderingContext.watch(),
      featureContext.watch(),
      undoContext.watch(),
      continuationContext.watch(),
      completionContext.watch(),
      supervisorContext.watch(),
      goalContext.watch(),
      sideContext.watch(),
      preferenceContext.watch(),
      taskTagContext.watch(),
    ]);
    console.log('Watching webview rendering, feature, word-completion, undo, and continuation seams...');
    return;
  }
  if (!development) {
    fs.rmSync(`${options.outfile}.map`, { force: true });
    fs.rmSync(`${featureOptions.outfile}.map`, { force: true });
    fs.rmSync(`${undoOptions.outfile}.map`, { force: true });
    fs.rmSync(`${continuationOptions.outfile}.map`, { force: true });
    fs.rmSync(`${completionOptions.outfile}.map`, { force: true });
    fs.rmSync(`${supervisorOptions.outfile}.map`, { force: true });
    fs.rmSync(`${goalOptions.outfile}.map`, { force: true });
    fs.rmSync(`${sideOptions.outfile}.map`, { force: true });
    fs.rmSync(`${preferenceOptions.outfile}.map`, { force: true });
    fs.rmSync(`${taskTagOptions.outfile}.map`, { force: true });
  }
  await Promise.all([
    esbuild.build(options),
    esbuild.build(featureOptions),
    esbuild.build(undoOptions),
    esbuild.build(continuationOptions),
    esbuild.build(completionOptions),
    esbuild.build(supervisorOptions),
    esbuild.build(goalOptions),
    esbuild.build(sideOptions),
    esbuild.build(preferenceOptions),
    esbuild.build(taskTagOptions),
  ]);
  if (!development) require('./compact-webview').compactProductionBundles(root);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
