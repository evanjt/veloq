#!/usr/bin/env node
// Prints the commit to build the Connect page from while the gates are red, as `ref=<ref>` and
// `kind=<kind>` lines for $GITHUB_OUTPUT. It reads the source the newest recent successful deploy
// kept beside its manifest, and falls back to the given commit when none of them kept one.
// Needs `gh` and GH_TOKEN.
//
// Usage: node scripts/keep-connect-source.mjs <fallback-sha>

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { pickKeptSource } from './lib/connectRelease.mjs';

const [fallback] = process.argv.slice(2);
if (!fallback) {
  console.error('usage: keep-connect-source.mjs <fallback-sha>');
  process.exit(2);
}

const gh = (...args) =>
  execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

const runs = JSON.parse(
  gh(
    'run',
    'list',
    '--workflow',
    'deploy-website.yml',
    '--status',
    'success',
    '--limit',
    '20',
    '--json',
    'databaseId'
  )
).map((run) => String(run.databaseId));

const readSource = async (id) => {
  const dir = mkdtempSync(join(tmpdir(), 'connect-source-'));
  try {
    gh('run', 'download', id, '--name', 'connect-manifest', '--dir', dir);
    return readFileSync(join(dir, 'connect-source.txt'), 'utf8');
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const { ref, kind } = await pickKeptSource({ runs, readSource, fallback });
if (kind === 'fallback')
  console.error('::warning::no recent deploy kept a page, building from the commit picked');
console.log(`ref=${ref}\nkind=${kind}`);
