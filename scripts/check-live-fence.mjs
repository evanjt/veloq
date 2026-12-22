#!/usr/bin/env node
// The sandbox fence is on the site: every page but the connect page answers with the policy of
// scripts/lib/sandboxFence.mjs, and the connect page answers without it. The header is set by a
// Cloudflare rule outside this repository, so a removed or mistyped rule shows only here.
//
// `/connect-x/` is asked as well: it is fenced, though it starts with the connect page's name.
//
// Usage: node scripts/check-live-fence.mjs [--origin https://veloq.fit]

import { fenceProblem } from './lib/sandboxFence.mjs';

const PATHS = ['/', '/docs/', '/privacy/', '/terms/', '/connect-x/', '/connect/'];

const at = process.argv.indexOf('--origin');
const origin = (at === -1 ? 'https://veloq.fit' : (process.argv[at + 1] ?? '')).replace(/\/$/, '');

const problems = [];
for (const path of PATHS) {
  try {
    const response = await fetch(origin + path, { redirect: 'manual' });
    const problem = fenceProblem(path, response.headers.get('content-security-policy'));
    if (problem) problems.push(problem);
  } catch (error) {
    problems.push(`${path} could not be read: ${error instanceof Error ? error.message : error}`);
  }
}
if (problems.length > 0) {
  console.error(
    `check-live-fence: the fence is not as it should be at ${origin}:\n  ${problems.join('\n  ')}`
  );
  process.exit(1);
}
console.log(`check-live-fence: ${PATHS.length} paths at ${origin} are as they should be`);
