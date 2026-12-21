// The core Jest suites whose result can depend on the process time zone: a suite that uses a
// local-date API itself, or imports, at any depth, a source that does. The set is read from the
// import graph, so nothing is listed by hand and it cannot drift from the code.
//
// `node scripts/lib/local-time-suites.mjs [root]` prints one suite path per line.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { readGraph, resolveSpecifier } from './importGraph/resolve.mjs';

const CODE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const SUITE = /\.test\.tsx?$/;
const VAULT = /\.vault\.test\.tsx?$/;

const LOCAL_ACCESSORS =
  '(?:getDay|getDate|getMonth|getFullYear|getHours|getMinutes|getSeconds|getMilliseconds|' +
  'getTimezoneOffset|setDate|setMonth|setFullYear|setHours|setMinutes|setSeconds|setMilliseconds)';

// A local getter or setter, a locale formatter, a date-fns import (its calendar functions read
// local fields), and the multi-argument `new Date(y, m, ...)`, which builds a local instant.
const LOCAL_CALL = new RegExp(
  `\\.${LOCAL_ACCESSORS}\\(|\\.toLocale\\w*\\(|from\\s+['"]date-fns(?:/[^'"]*)?['"]|new Date\\([^()]*,`
);
const INTL_FORMAT = /Intl\.DateTimeFormat\s*\(/g;
const SPECIFIER = [
  /\bfrom\s+['"]([^'"]+)['"]/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
  /\b(?:require|import|jest\.(?:mock|requireActual|requireMock|doMock))\s*\(\s*['"]([^'"]+)['"]/g,
];

/** Whether a source reads or writes local time itself. */
export function usesLocalTime(text) {
  if (LOCAL_CALL.test(text)) return true;
  for (const match of text.matchAll(INTL_FORMAT)) {
    // The options object follows the call; one that names a zone is not local.
    if (!/timeZone/.test(text.slice(match.index, match.index + 300))) return true;
  }
  return false;
}

/** Repository paths of the core suites that reach local time, sorted. */
export function localTimeSuites(root) {
  const sources = readGraph(root);
  const code = new Map();
  for (const [rel, buffer] of sources) {
    if (CODE.test(rel)) code.set(rel, buffer.toString('utf8'));
  }
  const has = (path) => code.has(path);
  const edges = new Map();
  for (const [rel, text] of code) {
    const targets = new Set();
    for (const pattern of SPECIFIER) {
      for (const match of text.matchAll(pattern)) {
        const target = resolveSpecifier(match[1], rel, has);
        if (target) targets.add(target);
      }
    }
    edges.set(rel, [...targets]);
  }
  const local = new Map();
  const reaches = (start) => {
    if (local.has(start)) return local.get(start);
    // A depth-first walk with its own visited set, so a cycle ends, and the answer is cached
    // for the start only.
    const seen = new Set([start]);
    const stack = [start];
    let found = false;
    while (stack.length > 0 && !found) {
      const file = stack.pop();
      if (usesLocalTime(code.get(file))) found = true;
      for (const next of edges.get(file) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    local.set(start, found);
    return found;
  };
  return [...code.keys()]
    .filter((rel) => SUITE.test(rel) && !VAULT.test(rel) && reaches(rel))
    .sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  for (const suite of localTimeSuites(resolve(process.argv[2] ?? '.'))) console.log(suite);
}
