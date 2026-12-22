#!/usr/bin/env node
// Builds the website into one directory, which the deploy uploads as it stands:
//
//   /docs/      the documentation, built by Starlight from src/content/docs/
//   /connect/   the connect page, built by scripts/build-connect-page.mjs from web/connect/
//   the rest    the hand-written pages in static/, copied unchanged to their own addresses
//   /.well-known/security.txt   written from this build's date, by scripts/lib/securityTxt.mjs
//
// The release a versioned page serves is chosen afterwards, on the output, by
// scripts/build-site-versions.ts.
//
// The deploy replaces docs/ with the releases' own builds (scripts/lib/docsVersions.ts), each run
// from its tag with --docs-only.
//
// The deploy builds the connect page in a job of its own and the rest here with `--no-connect`: the
// two share an origin, so the job that publishes joins them after checking neither crossed the other
// (scripts/join-site.mjs).
//
// Usage: node site/build.mjs [--out DIR] [--docs-only | --no-connect]   DIR defaults to site/dist.
// Run `npm ci --prefix site` once first: the docs have their own package and lockfile.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { writeWellKnown } from '../scripts/lib/securityTxt.mjs';

const SITE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SITE, '..');
const STATIC = join(SITE, 'static');

/** The output folders the builds write, which no hand-written page may take. */
const BUILT = ['docs', 'connect'];

function outFrom(argv) {
  const at = argv.indexOf('--out');
  const out = resolve(at === -1 ? join(SITE, 'dist') : (argv[at + 1] ?? ''));
  // The output is emptied first, so it must not hold the sources.
  const back = relative(out, SITE);
  if (back === '' || (!back.startsWith('..') && !back.startsWith(sep))) {
    throw new Error(`--out ${out} holds the site's own sources`);
  }
  return out;
}

async function buildDocs(out) {
  process.env.ASTRO_TELEMETRY_DISABLED = '1';
  // Astro keeps its cache under the working directory, and moves its files into the output with
  // a rename, which fails across file systems. So it builds inside site/, and the result is copied.
  process.chdir(SITE);
  const staged = join(SITE, '.astro/build');
  const { build } = await import('astro');
  await build({ root: SITE, outDir: staged, logLevel: 'warn' });
  cpSync(staged, join(out, 'docs'), { recursive: true });
  rmSync(staged, { recursive: true, force: true });
  // Starlight links the favicon under its own base.
  cpSync(join(STATIC, 'icon.png'), join(out, 'docs/icon.png'));
}

function copyStatic(out) {
  const taken = readdirSync(STATIC).filter((entry) => BUILT.includes(entry));
  if (taken.length > 0) {
    throw new Error(`static/ holds ${taken.join(', ')}, which a build writes`);
  }
  cpSync(STATIC, out, { recursive: true });
}

function buildConnect(out) {
  const script = join(ROOT, 'scripts/build-connect-page.mjs');
  const run = spawnSync(process.execPath, [script, '--out', join(out, 'connect')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (run.status !== 0) throw new Error(`the connect page's build exited ${run.status}`);
}

const out = outFrom(process.argv.slice(2));
if (!existsSync(join(SITE, 'node_modules/astro'))) {
  throw new Error('site/ has no install of its own: run npm ci --prefix site');
}
rmSync(out, { recursive: true, force: true });
await buildDocs(out);
if (!process.argv.includes('--docs-only')) {
  copyStatic(out);
  // Its Expires date runs from this build, so a rebuild moves it and an idle site lapses.
  writeWellKnown(out, new Date());
  if (!process.argv.includes('--no-connect')) buildConnect(out);
}
console.log(`site: built into ${out}`);
