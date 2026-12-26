#!/usr/bin/env node
// Writes src/features/settings/lib/licenceTexts.generated.ts: the full text of each licence the
// licences screen lists, taken from the licence files of the installed npm packages and crates,
// and the copyright lines of each entry. The text is not typed by hand anywhere.
//
//   node scripts/generate-licence-texts.mjs [--node-modules DIR] [--registry DIR]
import { createRequire } from 'node:module';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  copyrightLines,
  licenceBody,
  lockedVersion,
  packageOverrides,
  parseLicenceEntries,
  pickLicenceFile,
  readFile,
  displayNames,
} from './lib/licenceSources.mjs';

const root = resolve(import.meta.dirname, '..');
const arg = (flag) => {
  const at = process.argv.indexOf(flag);
  return at < 0 ? undefined : process.argv[at + 1];
};
const nodeModules = resolve(arg('--node-modules') ?? join(root, 'node_modules'));
const registryRoot = arg('--registry') ?? join(homedir(), '.cargo', 'registry', 'src');
const registry = existsSync(registryRoot)
  ? readdirSync(registryRoot).map((name) => join(registryRoot, name))
  : [];
const output = join(root, 'src/features/settings/lib/licenceTexts.generated.ts');

const require = createRequire(join(nodeModules, 'x.js'));
const ts = require('typescript');
const entries = parseLicenceEntries(
  ts,
  readFile(join(root, 'src/features/settings/lib/licences.ts'))
);
const lock = readFile(join(root, 'modules/veloqrs/rust/Cargo.lock'));
const inverse = Object.fromEntries(Object.entries(displayNames).map(([pkg, name]) => [name, pkg]));

// What a licence file has to say for it to be that licence, so a package whose only file is a
// different licence is not shown under the wrong name.
const markers = {
  MIT: /Permission is hereby granted, free of charge/i,
  ISC: /Permission to use, copy, modify, and\/or distribute/i,
  'Apache-2.0': /Apache License/i,
  'BSD-2-Clause': /Redistribution and use in source and binary forms/i,
  'BSD-3-Clause': /Redistribution and use in source and binary forms/i,
  Zlib: /as-is|zlib/i,
  'OFL-1.1': /SIL OPEN FONT LICENSE/i,
  'Unicode-3.0': /UNICODE/i,
  'MPL-2.0': /Mozilla Public License/i,
};

function packageDirectories(name, entry) {
  const override = packageOverrides[entry.name];
  const dirs = [];
  const npmName = override?.npm ?? inverse[entry.name] ?? entry.name;
  const crateName = override?.crate ?? inverse[entry.name] ?? entry.name;
  if (override?.file) return [{ file: join(root, override.file) }];
  const npm = join(nodeModules, npmName);
  if (existsSync(join(npm, 'package.json'))) dirs.push({ dir: npm, npm: true });
  const version = lockedVersion(lock, crateName);
  if (version) {
    for (const base of registry) {
      const exact = join(base, `${crateName}-${version}`);
      if (existsSync(exact)) dirs.push({ dir: exact });
      else
        for (const name of readdirSync(base))
          if (name.replace(/-\d[^-]*$/, '') === crateName) dirs.push({ dir: join(base, name) });
    }
  }
  return dirs;
}

function authorLine(dir, npm) {
  const manifest = join(dir, npm ? 'package.json' : 'Cargo.toml');
  if (!existsSync(manifest)) return [];
  if (npm) {
    const author = JSON.parse(readFile(manifest)).author;
    const name = typeof author === 'string' ? author : author?.name;
    return name ? [`Copyright (c) ${name.replace(/\s*[<(].*$/, '')}`] : [];
  }
  const authors = readFile(manifest).match(/^authors\s*=\s*\[([^\]]*)\]/m)?.[1];
  const names = [...(authors ?? '').matchAll(/"([^"]*)"/g)].map((m) => m[1].replace(/\s*<.*$/, ''));
  return names.length ? [`Copyright (c) ${names.join(', ')}`] : [];
}

const texts = new Map(); // key -> body
const keyOfBody = new Map(); // `${id}\n${body}` -> key
const notices = {};
const unresolved = [];

function textKey(id, body) {
  const identity = `${id}\n${body.replace(/\s+/g, ' ').toLowerCase()}`;
  const known = keyOfBody.get(identity);
  if (known) return known;
  let key = id;
  for (let n = 2; texts.has(key); n += 1) key = `${id}#${n}`;
  texts.set(key, body);
  keyOfBody.set(identity, key);
  return key;
}

for (const entry of entries.values()) {
  if (!entry.license || !entry.repository || entry.name === 'Regional internet registry statistics')
    continue;
  const sources = packageDirectories(entry.name, entry);
  const alternatives = entry.license.split(/\s+OR\s+/);
  let found;
  for (const id of alternatives) {
    for (const source of sources) {
      const path = source.file ?? pickLicenceFile(source.dir, id);
      const marker = markers[id.split(/\s+WITH\s+/)[0]];
      if (!path || !existsSync(path)) continue;
      const text = readFile(path);
      if (marker && !marker.test(text)) continue;
      if (!marker) continue;
      found = { id, text, source };
      break;
    }
    if (found) break;
  }
  if (!found) {
    // A package that ships no licence file still states its licence and author in its manifest:
    // it takes the standard text another package carries for that licence, under its own author.
    const standard = alternatives.find(
      (id) => ['MIT', 'ISC', 'Apache-2.0'].includes(id) && texts.has(id)
    );
    const manifest = sources.find(
      (source) => source.dir && authorLine(source.dir, source.npm).length
    );
    if (standard && manifest) {
      notices[entry.name] = { text: standard, copyright: authorLine(manifest.dir, manifest.npm) };
    } else unresolved.push(entry.name);
    continue;
  }
  let copyright = copyrightLines(found.text);
  if (copyright.length === 0 && found.source.dir)
    copyright = authorLine(found.source.dir, found.source.npm);
  // A licence file that names no holder, in a package whose manifest names no author either, is
  // credited to the package's authors in general.
  if (copyright.length === 0 && /^(MIT|ISC|BSD)/.test(found.id))
    copyright = [`Copyright (c) the ${entry.name} authors`];
  notices[entry.name] = {
    text: textKey(found.id, licenceBody(found.text)),
    copyright,
  };
}

const quote = (value) => JSON.stringify(value);
const lines = [
  '// Generated by scripts/generate-licence-texts.mjs from the licence files of the installed',
  '// packages and crates. Do not edit.',
  '',
  'interface LicenceNotice {',
  '  /** The key of the full text in LICENCE_TEXTS. */',
  '  text: string;',
  '  /** The copyright lines the package states. */',
  '  copyright: string[];',
  '}',
  '',
  'export const LICENCE_TEXTS: Record<string, string> = {',
  ...[...texts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, body]) => `  ${quote(key)}: ${quote(body)},`),
  '};',
  '',
  'export const LICENCE_NOTICES: Record<string, LicenceNotice> = {',
  ...Object.keys(notices)
    .sort()
    .map(
      (name) =>
        `  ${quote(name)}: { text: ${quote(notices[name].text)}, copyright: ${JSON.stringify(notices[name].copyright)} },`
    ),
  '};',
  '',
];
writeFileSync(output, lines.join('\n'));
console.log(`generate-licence-texts: ${Object.keys(notices).length} notices, ${texts.size} texts`);
if (unresolved.length) console.log(`no text for: ${unresolved.join(', ')}`);
