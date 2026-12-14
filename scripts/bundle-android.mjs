#!/usr/bin/env node
// Embed the JavaScript bundle the Android build packages.
//
// The bundle is built from this checkout or not at all. A tree whose
// `node_modules` links into another checkout is refused before Metro starts,
// naming the setup command that gives it an installation of its own
// (`scripts/check-native-tree.mjs`). Metro's cache is kept: `metro.config.js`
// keys it per checkout, so a rebuild reuses this checkout's transforms and
// never another's.
//
// `scripts/lint-android-bundle.mjs` is the other half: it refuses a bundle
// that carries none of the app, whichever tree wrote it, and runs here once the
// export has written one.
//
// Once the lint has passed, the bundle is recorded with the hash of the build
// inputs it was made from (`scripts/lib/build-record.js`), which the APK build
// record reads. A bundle whose inputs moved during the export is refused.

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { requireNativeTree } from './check-native-tree.mjs';

const require = createRequire(import.meta.url);
const { sourceIdentity } = require('./lib/build-stamp.js');
const { recordBundle } = require('./lib/build-record.js');

const BUNDLE = 'android/app/src/main/assets/index.android.bundle';

// `VELOQ_BUNDLE_DEV=1` embeds a development bundle, the only one in which the
// gallery route is reachable without Metro serving the build.
export function bundleArgs(env = process.env) {
  return [
    'expo',
    'export:embed',
    '--platform',
    'android',
    '--dev',
    env.VELOQ_BUNDLE_DEV === '1' ? 'true' : 'false',
    '--bundle-output',
    BUNDLE,
    '--assets-dest',
    'android/app/src/main/res',
  ];
}

const args = bundleArgs();

if (process.env.NODE_ENV && process.env.NODE_ENV !== 'production') {
  console.error('bundle-android: release bundles require NODE_ENV=production');
  process.exit(1);
}

if (process.argv.includes('--print-args')) {
  console.log(args.join(' '));
} else {
  requireNativeTree(process.cwd());
  // The inputs before Metro reads them, compared once the export has run, so a
  // bundle built while the tree moved is never recorded as built from either.
  const before = sourceIdentity(process.cwd());
  const runner = 'npx';
  const run = spawnSync(runner, args, { stdio: 'inherit' });
  // A spawn that never starts answers a null status with the reason in
  // `error`, and `stdio: 'inherit'` prints nothing because there was no child
  // to inherit anything. Left unreported it is a bare exit 1 in front of a
  // thirteen-minute wait for the Android lock.
  if (run.error) {
    console.error(`bundle-android: could not run ${runner}: ${run.error.message}`);
    process.exit(1);
  }
  // A child ended by a signal has a null status and no `error`.
  if (run.status !== 0) {
    if (run.signal) console.error(`bundle-android: ${runner} was killed by ${run.signal}`);
    process.exit(run.status ?? 1);
  }

  const linter = 'node';
  const lint = spawnSync(linter, [join(process.cwd(), 'scripts/lint-android-bundle.mjs')], {
    stdio: 'inherit',
  });
  if (lint.error) {
    console.error(`bundle-android: could not run ${linter}: ${lint.error.message}`);
    process.exit(1);
  }
  if (lint.status !== 0) process.exit(lint.status ?? 1);

  try {
    const entry = recordBundle(process.cwd(), before);
    console.log(`bundle-android: recorded the bundle as built from ${entry.stamp}`);
  } catch (error) {
    console.error(`bundle-android: ${error.message}`);
    process.exit(1);
  }
}
