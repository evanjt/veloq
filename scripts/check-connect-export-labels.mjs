#!/usr/bin/env node
// The connect page names each export from one key set.
//
// An export action labelled from two key sets drifts apart between locales, and a
// bulk archive labelled as a single file says nothing about the zip it saves. Every
// label of a GPX or FIT export lives under `connectPage.export`, and each locale that
// carries the connect page holds the seven of them. The retired per-page keys,
// `connectPage.activity.exportGpx|exportFit` and `connectPage.routes.exportGpx|exportFit`,
// are refused in the page's source and in every locale file. A regional locale holds only
// what differs from its base, as `scripts/lint-locale-overrides.mjs` requires, so its labels
// are read through that base, the way the runtime falls back.
//
// Usage: node scripts/check-connect-export-labels.mjs [--root <repo>]

import { resolve } from 'node:path';

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = resolve(rootFlag === -1 ? '.' : process.argv[rootFlag + 1]);
const LOCALES = 'src/i18n/locales/';

const RETIRED = /connectPage\.(activity|routes)\.export(Gpx|Fit)\b/;
const RETIRED_PATHS = [
  ['activity', 'exportGpx'],
  ['activity', 'exportFit'],
  ['routes', 'exportGpx'],
  ['routes', 'exportFit'],
];
const REQUIRED = [
  'gpxTrack',
  'fitActivity',
  'fitCourse',
  'bulkGpx',
  'bulkGpxCount',
  'bulkFit',
  'bulkFitCount',
];

const failures = [];

const sources = treeSources(root, ['web/connect']);
refuseEmptyListing(sources, 'check-connect-export-labels: web/connect');

for (const [file, bytes] of sources) {
  if (!/\.(ts|tsx)$/.test(file)) continue;
  bytes
    .toString('utf8')
    .split('\n')
    .forEach((line, index) => {
      if (RETIRED.test(line)) {
        failures.push(`${file}:${index + 1} uses a retired export label key`);
      }
    });
}

const locales = treeSources(root, ['src/i18n/locales']);
refuseEmptyListing(locales, 'check-connect-export-labels: src/i18n/locales');

const REGIONAL_BASE = { 'en-AU': 'en-GB', 'en-US': 'en-GB', 'es-419': 'es', 'es-ES': 'es' };
const readLocale = (name) => {
  const bytes = locales.get(`${LOCALES}${name}`);
  if (!bytes) throw new Error(`${name} is not in the tree`);
  return JSON.parse(bytes.toString('utf8'));
};
const localeNames = [...locales.keys()]
  .filter((file) => file.startsWith(LOCALES) && file.endsWith('.json'))
  .map((file) => file.slice(LOCALES.length));

for (const name of localeNames) {
  const locale = readLocale(name);
  const page = locale.connectPage;
  const base = REGIONAL_BASE[name.replace(/\.json$/, '')];
  const baseExport = base ? readLocale(`${base}.json`).connectPage?.export : undefined;
  if (!page) continue;
  for (const [section, key] of RETIRED_PATHS) {
    if (page[section]?.[key] !== undefined) {
      failures.push(`${name}: connectPage.${section}.${key} is retired`);
    }
  }
  // A count label may be held as plural forms, which every plural locale ends in `_other`.
  const held = (key) => page.export?.[key] ?? page.export?.[`${key}_other`];
  const heldInBase = (key) => baseExport?.[key] ?? baseExport?.[`${key}_other`];
  for (const key of REQUIRED) {
    if (typeof (held(key) ?? heldInBase(key)) !== 'string') {
      failures.push(`${name}: connectPage.export.${key} is missing`);
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log('connect export labels: one key set in every locale');
