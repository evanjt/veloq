#!/usr/bin/env node
// An athlete-facing date is formatted with the app language, never the device locale.
//
// With the device on en-US and the app on ja, `toLocaleDateString()`,
// `Intl.DateTimeFormat()` and a call that passes `undefined` or a fixed 'en-US' render English
// month names. The debug screens are exempt, since their readers are developers, and so is the
// host's clock read, which formats nothing and asks the device for its own hour cycle.

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);

const EXEMPT = new Set([
  'src/features/settings/components/DebugScreen.tsx',
  'src/features/routes/components/SyncDebugSection.tsx',
  // Reads the device's own clock setting, which is the one place the device locale is the point.
  'src/shared/format/hostEnv.ts',
]);
const DEVICE_LOCALE_CALL =
  /\b(?:toLocale(?:Date|Time)?String|Intl\.DateTimeFormat)\(\s*(?:\)|undefined\b|'en-US')/g;

const sources = treeSources(ROOT, ['src']);
refuseEmptyListing(sources, 'device locale date guard');

const failures = [];
for (const [rel, bytes] of sources) {
  if (!/\.tsx?$/.test(rel) || rel.startsWith('src/__tests__/') || EXEMPT.has(rel)) continue;
  const text = bytes.toString('utf8');
  for (const m of text.matchAll(DEVICE_LOCALE_CALL)) {
    failures.push(`${rel}:${text.slice(0, m.index).split('\n').length}`);
  }
}

if (failures.length > 0) {
  console.error(
    `A date is formatted with the device locale. Pass the app locale. ${failures.length} sites:\n`
  );
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log('Device locale date guard: every date call passes the app locale.');
