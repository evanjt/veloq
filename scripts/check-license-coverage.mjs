#!/usr/bin/env node
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';

import {
  COUNTRY_SOURCE_MODULE,
  renderCountrySource,
  snapshotLicence,
} from './lib/countrySource.mjs';
import { trackedText, treeSources } from './lib/indexedSources.mjs';

const root = resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? '.');
const require = createRequire(join(root, 'package.json'));
const ts = require('typescript');
const read = (file) => {
  const text = trackedText(root, file);
  if (text === undefined) throw new Error(`check-license-coverage: ${file} is not in the tree`);
  return text;
};

const aliases = {
  react: 'React',
  'react-native': 'React Native',
  expo: 'Expo',
  '@shopify/react-native-skia': 'React Native Skia',
  'react-native-svg': 'React Native SVG',
  '@tanstack/react-query': 'TanStack Query',
  '@react-native-async-storage/async-storage': 'AsyncStorage',
  zustand: 'Zustand',
  zod: 'Zod',
  'react-native-paper': 'React Native Paper',
  'react-native-gesture-handler': 'React Native Gesture Handler',
  'react-native-reanimated': 'React Native Reanimated',
  'react-native-screens': 'React Native Screens',
  'react-native-webview': 'React Native WebView',
  'react-native-safe-area-context': 'React Native Safe Area Context',
  'react-native-body-highlighter': 'React Native Body Highlighter',
  'react-native-worklets': 'React Native Worklets',
  uniffi: 'UniFFI',
};
const firstParty = new Set(['veloqrs', 'tracematch', 'veloq-link', 'veloq-import']);

function licenceEntries() {
  const file = read('src/app/licenses.tsx');
  const ast = ts.createSourceFile(
    'licenses.tsx',
    file,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const entries = new Map();
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const fields = Object.fromEntries(
        node.properties
          .filter(ts.isPropertyAssignment)
          .filter(
            (property) => ts.isIdentifier(property.name) && ts.isStringLiteral(property.initializer)
          )
          .map((property) => [property.name.text, property.initializer.text])
      );
      if (fields.name) entries.set(fields.name, fields);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return entries;
}

function rustDependencies() {
  const lines = read('modules/veloqrs/rust/veloqrs/Cargo.toml').split('\n');
  const names = [];
  let inDependencies = false;
  for (const line of lines) {
    const table = line.match(/^\[([^\]]+)\]/);
    if (table) {
      inDependencies = table[1] === 'dependencies' || /^target\..*\.dependencies$/.test(table[1]);
      continue;
    }
    if (!inDependencies) continue;
    const dependency = line.match(/^([\w-]+)\s*=/);
    if (dependency) names.push(dependency[1]);
  }
  return names;
}

const packages = Object.keys(JSON.parse(read('package.json')).dependencies);
const rust = rustDependencies();
const entries = licenceEntries();
const notice = read('THIRD_PARTY_LICENSES.md');
if (process.argv.includes('--print-register')) {
  for (const [title, names] of [
    ['JavaScript', packages],
    ['Rust', rust],
  ]) {
    console.log(`### ${title} direct dependencies\n`);
    console.log('| Package | Licence | Repository |');
    console.log('|---------|---------|------------|');
    for (const name of names) {
      if (firstParty.has(name)) continue;
      const entry = entries.get(aliases[name] ?? name);
      if (!entry?.license || !entry?.repository)
        throw new Error(`Missing licence entry for ${name}`);
      console.log(`| ${name} | ${entry.license} | ${entry.repository} |`);
    }
    console.log();
  }
  process.exit(0);
}
const missing = [];
for (const name of [...packages, ...rust]) {
  if (firstParty.has(name)) continue;
  const entry = entries.get(aliases[name] ?? name);
  if (!entry?.license || !entry?.repository) missing.push(`${name}: screen licence or repository`);
  if (!notice.includes(`| ${name} |`)) missing.push(`${name}: notice`);
}

// A data file the engine embeds is not a dependency, so the loop above never sees it. Each data
// directory holds a SNAPSHOT naming the source it was taken from, and that source has to be an
// entry on the licences screen and a link in the notice. The licence line the SNAPSHOT states is
// the one the screen shows, through the generated module, and the notice has to state it too.
const dataDir = 'modules/veloqrs/rust/veloqrs/data';
const countryDir = `${dataDir}/country`;
const screenRepositories = new Set([...entries.values()].map((entry) => entry.repository));
const dataDirectories = new Set(
  [...treeSources(root, [dataDir]).keys()].map((file) => file.slice(0, file.lastIndexOf('/')))
);
for (const directory of dataDirectories) {
  const snapshot = trackedText(root, `${directory}/SNAPSHOT`);
  if (snapshot === undefined) {
    missing.push(`${directory}: no SNAPSHOT naming its source`);
    continue;
  }
  const sources = [...snapshot.matchAll(/https:\/\/[^\s)]+/g)].map((match) => match[0]);
  if (sources.length === 0) missing.push(`${directory}/SNAPSHOT: names no source URL`);
  if (!sources.some((source) => screenRepositories.has(source)))
    missing.push(`${directory}: no licences screen entry for its source`);
  for (const source of sources) {
    if (!notice.includes(source)) missing.push(`${directory}: notice lacks ${source}`);
  }
  const licence = snapshotLicence(snapshot);
  if (licence === undefined) {
    missing.push(`${directory}/SNAPSHOT: names no licence line`);
    continue;
  }
  if (!notice.includes(licence)) missing.push(`${directory}: notice lacks the licence line`);
  if (
    directory === countryDir &&
    trackedText(root, COUNTRY_SOURCE_MODULE) !== renderCountrySource(licence)
  ) {
    missing.push(
      `${COUNTRY_SOURCE_MODULE}: licence line is not the one ${directory}/SNAPSHOT states`
    );
  }
}
if (missing.length) {
  console.error(`check-license-coverage: ${missing.join(', ')}`);
  process.exit(1);
}
console.log('check-license-coverage: complete');
