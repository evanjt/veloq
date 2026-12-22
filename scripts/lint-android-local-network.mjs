#!/usr/bin/env node
// An Android app that targets API 37 or later needs `ACCESS_LOCAL_NETWORK` to
// receive or send datagrams on the local network, and one that targets an
// earlier level is told not to declare it.
//
// The target is the one the build resolves: `targetSdkVersion` from
// expo-build-properties when app.json sets one, else React Native's own
// `targetSdk`, since a routine upgrade of that file moves the target with
// nobody choosing it. The permission is read from `android.permissions` in
// app.json.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { guardRoot } from './lib/guardArgs.mjs';

const PERMISSION = 'ACCESS_LOCAL_NETWORK';
const ENFORCED_FROM = 37;

const root = guardRoot(import.meta.url);

const app = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')).expo ?? {};
const declared = (app.android?.permissions ?? []).some(
  (name) => name === PERMISSION || name === `android.permission.${PERMISSION}`
);
const target = resolvedTarget();

if (target === undefined) {
  console.error('the Android target SDK could not be read from app.json or react-native');
  process.exit(1);
}
if (target >= ENFORCED_FROM && !declared) {
  console.error(`the Android target is ${target} and ${PERMISSION} is not declared in app.json`);
  process.exit(1);
}
if (target < ENFORCED_FROM && declared) {
  console.error(`${PERMISSION} is declared while the Android target is ${target}; declare it`);
  console.error(`only at ${ENFORCED_FROM} or later`);
  process.exit(1);
}

function resolvedTarget() {
  for (const plugin of app.plugins ?? []) {
    if (Array.isArray(plugin) && plugin[0] === 'expo-build-properties') {
      const set = plugin[1]?.android?.targetSdkVersion;
      if (typeof set === 'number') return set;
    }
  }
  const versions = join(root, 'node_modules/react-native/gradle/libs.versions.toml');
  if (!existsSync(versions)) return undefined;
  const match = /^targetSdk\s*=\s*"(\d+)"/m.exec(readFileSync(versions, 'utf8'));
  return match ? Number(match[1]) : undefined;
}
