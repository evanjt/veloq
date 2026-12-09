#!/usr/bin/env node
// The auth worker keeps no records of who connected and when, and reports
// faults through one module.
//
// Requests carry peer addresses, OAuth states, athlete ids and push tokens.
// Workers Logs would keep every request, so `wrangler.toml` holds observability
// off, and the worker's source makes no console call outside `faults.ts`, which
// takes a kind and a code and no free text. This reads both as the index holds
// them.
//
// Usage: node scripts/check-auth-worker-unlogged.mjs [--root <repo>]

import { resolve } from 'node:path';

import { indexedSources } from './lib/indexedSources.mjs';

const WORKER = 'oauth-proxy';
const SOURCES = `${WORKER}/src/`;
const FAULTS = `${WORKER}/src/faults.ts`;

/** The section a TOML line opens, or undefined for a line that opens none. */
function sectionOf(line) {
  const match = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*$/.exec(line);
  return match ? match[1] : undefined;
}

/** What breaks the auth worker's no-records rule, one line each; empty when it holds. */
function loggingProblems(sources) {
  const problems = [];
  const config = sources.get(`${WORKER}/wrangler.toml`);
  if (config === undefined) {
    problems.push(`${WORKER}/wrangler.toml is not tracked`);
  } else {
    let section = '';
    let disabled = false;
    for (const raw of config.toString('utf8').split('\n')) {
      const line = raw.replace(/#.*/, '').trim();
      section = sectionOf(line) ?? section;
      const enabled = /^enabled\s*=\s*(true|false)$/.exec(line);
      if (!enabled || !section.startsWith('observability')) continue;
      if (enabled[1] === 'true') problems.push(`[${section}] enables logging`);
      else if (section === 'observability') disabled = true;
    }
    if (!disabled) problems.push('[observability] does not say enabled = false');
  }
  for (const [path, bytes] of sources) {
    if (!path.startsWith(SOURCES) || path === FAULTS) continue;
    bytes
      .toString('utf8')
      .split('\n')
      .forEach((line, index) => {
        if (/\bconsole\s*\./.test(line)) problems.push(`${path}:${index + 1} logs: ${line.trim()}`);
      });
  }
  return problems;
}

{
  const argv = process.argv.slice(2);
  const root = resolve(argv.includes('--root') ? argv[argv.indexOf('--root') + 1] : process.cwd());
  const problems = loggingProblems(indexedSources(root, [WORKER]));
  if (problems.length > 0) {
    console.error(
      `check-auth-worker-unlogged: the auth worker would keep records:\n  ${problems.join('\n  ')}`
    );
    process.exit(1);
  }
}
