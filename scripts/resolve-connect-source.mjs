#!/usr/bin/env node
// Prints the commit the Connect page is built from, as `ref=<ref>` and `kind=<kind>` lines for
// $GITHUB_OUTPUT. Run in a checkout with every tag.
//
// Usage: node scripts/resolve-connect-source.mjs <fallback-sha> [override-commit]

import { execFileSync } from 'node:child_process';

import { CONNECT_ENTRY, pickConnectSource } from './lib/connectRelease.mjs';

const [fallback, override] = process.argv.slice(2);
if (!fallback) {
  console.error('usage: resolve-connect-source.mjs <fallback-sha> [override-commit]');
  process.exit(2);
}
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const tags = git('tag', '--list').split('\n').filter(Boolean);
const hasConnect = (tag) => {
  try {
    git('cat-file', '-e', `${tag}:${CONNECT_ENTRY}`);
    return true;
  } catch {
    return false;
  }
};
const { ref, kind } = pickConnectSource({
  tags,
  hasConnect,
  override: override || undefined,
  fallback,
});
console.log(`ref=${ref}\nkind=${kind}`);
