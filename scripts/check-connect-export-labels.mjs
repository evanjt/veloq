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

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const root = resolve(rootFlag === -1 ? '.' : process.argv[rootFlag + 1]);
const SOURCE = join(root, 'web/connect');
const LOCALES = join(root, 'src/i18n/locales');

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

function sourcesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

for (const file of sourcesUnder(SOURCE)) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      if (RETIRED.test(line)) {
        failures.push(`${file}:${index + 1} uses a retired export label key`);
      }
    });
}

const REGIONAL_BASE = { 'en-AU': 'en-GB', 'en-US': 'en-GB', 'es-419': 'es', 'es-ES': 'es' };
const readLocale = (name) => JSON.parse(readFileSync(join(LOCALES, name), 'utf8'));

for (const name of readdirSync(LOCALES).filter((file) => file.endsWith('.json'))) {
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
  for (const key of REQUIRED) {
    if (typeof (page.export?.[key] ?? baseExport?.[key]) !== 'string') {
      failures.push(`${name}: connectPage.export.${key} is missing`);
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log('connect export labels: one key set in every locale');
