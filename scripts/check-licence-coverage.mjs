#!/usr/bin/env node
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { posix, resolve, join } from 'node:path';

import {
  COUNTRY_SOURCE_MODULE,
  renderCountrySource,
  snapshotLicence,
} from './lib/countrySource.mjs';
import { trackedText, treeSources } from './lib/indexedSources.mjs';
import { displayNames, parseLicenceEntries } from './lib/licenceSources.mjs';

const GENERATED_MODULE = 'src/features/settings/lib/licenceTexts.generated.ts';

const root = resolve(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? '.');
const require = createRequire(join(root, 'package.json'));
const ts = require('typescript');
const read = (file) => {
  const text = trackedText(root, file);
  if (text === undefined) throw new Error(`check-licence-coverage: ${file} is not in the tree`);
  return text;
};

const aliases = displayNames;
const firstParty = new Set([
  'veloqrs',
  'tracematch',
  'veloq-link',
  'veloq-import',
  'veloq-link-client',
]);

// The manifests of the released binaries and the Python wheel, with the link client they build
// on. Their direct dependencies ship in the release artefacts but not on the licences screen, so
// they are checked against their own section of the notice and nothing else.
const releasedBinaries = [
  'modules/veloqrs/rust/veloq-cli/Cargo.toml',
  'modules/veloqrs/rust/veloq-unseal/Cargo.toml',
  'modules/veloqrs/rust/veloq-python/Cargo.toml',
  'modules/veloqrs/rust/veloq-link/Cargo.toml',
  'modules/veloqrs/rust/veloq-import/Cargo.toml',
  'modules/veloqrs/rust/veloq-link-client/Cargo.toml',
];
const BINARY_SECTION = '### Released binary direct dependencies';

function licenceEntries() {
  return parseLicenceEntries(ts, read('src/features/settings/lib/licences.ts'));
}

// The generated module, evaluated: the full texts and each entry's notice.
function generatedNotices() {
  const source = read(GENERATED_MODULE);
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', js)(module, module.exports);
  return module.exports;
}

// The dependencies of a manifest, its own and its target tables, each with what its line says,
// and the entries of its [features] table.
function manifestDependencies(text) {
  const dependencies = [];
  const featureTable = new Map();
  let table = '';
  for (const line of text.split('\n')) {
    const header = line.match(/^\[([^\]]+)\]/);
    if (header) {
      table = header[1];
      continue;
    }
    const entry = line.match(/^([\w-]+)\s*=\s*(.*)$/);
    if (!entry) continue;
    const [, key, value] = entry;
    if (table === 'features') {
      featureTable.set(key, quotedStrings(value));
    } else if (table === 'dependencies' || /^target\..*\.dependencies$/.test(table)) {
      dependencies.push({
        name: key,
        optional: /\boptional\s*=\s*true\b/.test(value),
        path: value.match(/\bpath\s*=\s*"([^"]+)"/)?.[1],
        features: quotedStrings(value.match(/\bfeatures\s*=\s*(\[[^\]]*\])/)?.[1] ?? ''),
        defaultFeatures: !/\bdefault-features\s*=\s*false\b/.test(value),
      });
    }
  }
  return { dependencies, featureTable };
}

function quotedStrings(text) {
  return [...text.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

// The optional dependencies that a consumer's features switch on: the features it names, and
// its default features unless it turns them off, followed through the feature table.
function enabledDependencies(featureTable, consumer) {
  const enabled = new Set();
  const visited = new Set();
  const visit = (item) => {
    if (visited.has(item) || item.includes('?')) return;
    visited.add(item);
    if (item.startsWith('dep:')) {
      enabled.add(item.slice('dep:'.length));
    } else if (item.includes('/')) {
      enabled.add(item.split('/')[0]);
    } else if (featureTable.has(item)) {
      featureTable.get(item).forEach(visit);
    } else {
      enabled.add(item);
    }
  };
  if (consumer.defaultFeatures && featureTable.has('default')) visit('default');
  consumer.features.forEach(visit);
  return enabled;
}

// A path dependency's manifest. A submodule's files are not in this repository's index, so the
// manifest is read off the disk when the index has no blob for it, as lint-rust-manifests reads
// tracematch. A checkout without the submodule has no manifest to read and is judged on the rest.
function pathManifestText(file) {
  const tracked = trackedText(root, file);
  if (tracked !== undefined) return tracked;
  const onDisk = join(root, file);
  return existsSync(onDisk) ? readFileSync(onDisk, 'utf8') : undefined;
}

// The crates a manifest ships. Its own dependencies all ship. A path dependency is first-party,
// so it is not listed, but the crates it brings in are shipped in the same binary: they are
// listed with the optional ones that its consumer's features and default features enable.
function rustDependencies(
  manifest = 'modules/veloqrs/rust/veloqrs/Cargo.toml',
  consumer,
  seen = new Set()
) {
  const key = [manifest, consumer?.features.join(','), consumer?.defaultFeatures].join(' ');
  if (seen.has(key)) return [];
  seen.add(key);
  const text = consumer ? pathManifestText(manifest) : read(manifest);
  if (text === undefined) return [];
  const { dependencies, featureTable } = manifestDependencies(text);
  const enabled = consumer && enabledDependencies(featureTable, consumer);
  const names = [];
  for (const dependency of dependencies) {
    if (enabled && dependency.optional && !enabled.has(dependency.name)) continue;
    names.push(dependency.name);
    if (dependency.path) {
      const path = posix.join(posix.dirname(manifest), dependency.path, 'Cargo.toml');
      names.push(...rustDependencies(path, dependency, seen));
    }
  }
  return names;
}

// The text under a heading, up to the next heading of level three or above.
function sectionOf(text, heading) {
  const start = text.indexOf(`\n${heading}\n`);
  if (start < 0) return undefined;
  const body = text.slice(start + heading.length + 2);
  const end = body.search(/^#{1,3} /m);
  return end < 0 ? body : body.slice(0, end);
}

const packages = Object.keys(JSON.parse(read('package.json')).dependencies);
const rust = [...new Set(rustDependencies())];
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

// An entry that expands has to open on a full text, and a permissive licence on its copyright
// line. A listed crate has to be in the lock file, or the screen names software that is not shipped.
const { LICENCE_TEXTS, LICENCE_NOTICES } = generatedNotices();
const lock = read('modules/veloqrs/rust/Cargo.lock');
const lockedCrates = new Set([...lock.matchAll(/^name = "([^"]+)"/gm)].map((match) => match[1]));
const npmPackages = new Set(packages.map((name) => aliases[name] ?? name));
const notCrates = new Set([
  'Regional internet registry statistics',
  'MapLibre GL JS',
  'Manrope',
  'ICU4X (icu_* crates)',
  'geo / geo-types',
  'UniFFI',
]);
for (const [name, entry] of entries) {
  const notice = LICENCE_NOTICES[name];
  if (notice && !LICENCE_TEXTS[notice.text]) missing.push(`${name}: expands with no licence text`);
  if (notice && /^(MIT|ISC|BSD)/.test(entry.license) && notice.copyright.length === 0)
    missing.push(`${name}: expands with no copyright line`);
  if (!notice && /^(MIT|ISC|BSD)/.test(entry.license) && npmPackages.has(name))
    missing.push(`${name}: no licence text generated`);
  if (
    entry.repository &&
    !notCrates.has(name) &&
    !npmPackages.has(name) &&
    /^[a-z0-9_-]+$/.test(name) &&
    !lockedCrates.has(name)
  )
    missing.push(`${name}: listed crate is not in Cargo.lock`);
}
for (const name of Object.keys(LICENCE_NOTICES))
  if (!entries.has(name)) missing.push(`${name}: generated notice has no entry`);

const binarySection = sectionOf(notice, BINARY_SECTION);
if (binarySection === undefined) missing.push(`THIRD_PARTY_LICENSES.md: no ${BINARY_SECTION}`);
const binaryNames = new Set(releasedBinaries.flatMap((manifest) => rustDependencies(manifest)));
for (const name of binaryNames) {
  if (firstParty.has(name)) continue;
  if (!binarySection?.includes(`| ${name} |`)) missing.push(`${name}: released binaries notice`);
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
  console.error(`check-licence-coverage: ${missing.join(', ')}`);
  process.exit(1);
}
console.log('check-licence-coverage: complete');
