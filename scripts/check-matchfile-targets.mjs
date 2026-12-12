#!/usr/bin/env node
// Every iOS bundle that App Store signing covers must be listed in
// config/fastlane/Matchfile, because `match` provisions only the identifiers it
// is given.
//
// The list is written by hand, while each extension is added by a plugin in
// app.json. A plugin that adds an Xcode target exports `targetBundleId`, the
// function that names the target, and this guard calls it with the app's
// identifier. Every identifier so derived, and the app's own, must appear in the
// Matchfile's app_identifier list, and the list may hold no other. A target
// plugin that exports no `targetBundleId` is refused, because its identifier
// could not be checked.
//
// Usage: node scripts/check-matchfile-targets.mjs [--root DIR]

import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import { requiredTrackedText, trackedText } from './lib/indexedSources.mjs';

const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg < 0 ? '.' : process.argv[rootArg + 1]);

const problems = [];
const fail = (message) => problems.push(message);

const app = JSON.parse(requiredTrackedText(root, 'app.json')).expo;
const appId = app?.ios?.bundleIdentifier;
if (!appId) fail('app.json has no ios.bundleIdentifier');

const matchfile = requiredTrackedText(root, 'config/fastlane/Matchfile');
const listed = matchfile.match(/app_identifier\(\s*\[([^\]]*)\]/);
if (!listed) fail('config/fastlane/Matchfile has no app_identifier list');
const identifiers = new Set(
  [...(listed?.[1] ?? '').matchAll(/["']([^"']+)["']/g)].map((m) => m[1])
);

const expected = appId ? [{ id: appId, source: 'app.json ios.bundleIdentifier' }] : [];

for (const entry of app?.plugins ?? []) {
  const name = Array.isArray(entry) ? entry[0] : entry;
  if (typeof name !== 'string' || !name.startsWith('./')) continue;
  const rel = name.slice(2);
  const tracked = [rel, `${rel}.js`].find(
    (candidate) => trackedText(root, candidate) !== undefined
  );
  if (!tracked) {
    fail(`app.json plugin ${name} has no file`);
    continue;
  }
  if (!/\baddTarget\(/.test(trackedText(root, tracked))) continue;

  // A plugin is code, and Expo loads it from the disk, so `targetBundleId` is
  // called on the disk copy. Its presence and whether it adds a target are read
  // from the index. A working copy that differs from the index can therefore
  // disagree with the text this guard checked.
  const file = join(root, tracked);
  const require = createRequire(file);
  let plugin;
  try {
    plugin = require(file);
  } catch (error) {
    fail(`${name} does not load: ${error.message}`);
    continue;
  }
  if (typeof plugin?.targetBundleId !== 'function') {
    fail(`${name} adds an Xcode target but exports no targetBundleId`);
    continue;
  }
  if (appId) expected.push({ id: plugin.targetBundleId(appId), source: name });
}

for (const { id, source } of expected) {
  if (!identifiers.has(id)) {
    fail(`config/fastlane/Matchfile does not list ${id}, the bundle id of ${source}`);
  }
}

// The list is judged both ways: an identifier no plugin adds has no target to
// sign, and `match` fails on an App ID that was never created for it.
const expectedIds = new Set(expected.map(({ id }) => id));
for (const id of identifiers) {
  if (!expectedIds.has(id)) {
    fail(`config/fastlane/Matchfile lists ${id}, which no target in app.json adds`);
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
