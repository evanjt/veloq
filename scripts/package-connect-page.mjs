#!/usr/bin/env node
// Package the connect page as a zip to serve from any HTTPS host or from localhost.
//
// The page is built alone, as `build-connect-page.mjs --plain` builds it, with the icon beside it
// instead of one directory up, so the zip is the whole site and nothing in it names a file
// outside itself. `--relay` builds it against a relay of the host's own, which also has to list
// the host's origin in its `WAKE_ORIGINS`. A page on a new origin starts unpaired, because the
// browser keeps its pairing keys per origin.
//
// `--dir <folder>` writes the same site as a folder instead of a zip, which is what the `veloq`
// command embeds to serve the page on this computer (`modules/veloqrs/rust/veloq-cli/build.rs`).
//
// Usage: node scripts/package-connect-page.mjs (--out <file.zip> | --dir <folder>) [--relay <origin>]

import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildConnectPage } from './build-connect-page.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argument = (name) => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};

const target = argument('--out');
const folder = argument('--dir');
if (!target === !folder) {
  console.error(
    'package-connect-page: exactly one of --out <file.zip> and --dir <folder> is required.'
  );
  process.exit(1);
}
const zip = target ? resolve(target) : undefined;
const scratch = mkdtempSync(join(tmpdir(), 'connect-package-'));
try {
  const site = join(scratch, 'site');
  await buildConnectPage({ root: ROOT, out: site, plain: true, relay: argument('--relay') });
  cpSync(join(ROOT, 'site/static/icon.png'), join(site, 'icon.png'));
  const index = join(site, 'index.html');
  const page = readFileSync(index, 'utf8');
  if (!page.includes('href="../icon.png"')) throw new Error('index.html does not name ../icon.png');
  writeFileSync(index, page.replace('href="../icon.png"', 'href="icon.png"'));
  if (zip) {
    rmSync(zip, { force: true });
    execFileSync('zip', ['-q', '-r', '-X', zip, '.'], { cwd: site });
    console.log(`package-connect-page: ${zip}`);
  } else {
    const out = resolve(folder);
    rmSync(out, { recursive: true, force: true });
    cpSync(site, out, { recursive: true });
    console.log(`package-connect-page: ${out}`);
  }
} catch (error) {
  console.error(`package-connect-page: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
