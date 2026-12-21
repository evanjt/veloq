#!/usr/bin/env node
// Encodes the Rust-first invalidation rule. Engine-derived React Query / useMemo
// data is stale unless something wakes it: an engine subscription or a
// GlobalDataSync queryClient.invalidateQueries on sync complete. The strength
// and wellness stale-data bugs were exactly this: a hook read engine data but
// nothing invalidated its query key after a sync.
//
// Checks:
//   1. Hooks that read engine data (getEngine() or any engine.* member)
//      inside a useQuery queryFn or a useMemo must EITHER subscribe via
//      useEngineSubscription / createEngineHook OR have every queryKey group they
//      use invalidated in GlobalDataSync. Orphans are flagged.
//   2. Every initialise* store hydrator imported into backup.ts must be called in
//      the storeInitialisers table, so a restored preference
//      key isn't silently left un-hydrated.

import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeView } from './lib/indexedSources.mjs';

// `--root` points the audit at another tree, so the rule itself can be tested.
const rootFlag = process.argv.indexOf('--root');
const ROOT =
  rootFlag === -1
    ? join(dirname(fileURLToPath(import.meta.url)), '..')
    : resolve(process.argv[rootFlag + 1]);
const SHARED_APP_DIR = join(ROOT, 'src/shared/app');
const FEATURES_DIR = join(ROOT, 'src/features');
const QUERY_KEYS_FILE = join(ROOT, 'src/shared/query/queryKeys.ts');
const GLOBAL_SYNC_FILE = join(ROOT, 'src/composition/GlobalDataSync.tsx');
const BACKUP_FILE = join(ROOT, 'src/features/settings/lib/backup/backup.ts');

const rel = (p) => relative(ROOT, p);

const tree = treeView(ROOT, ['src/shared', 'src/features']);

function walk(dir) {
  return tree.files(dir, (name) => /\.tsx?$/.test(name));
}

// Top-level query key groups: queryKeys.<group> = { ... }.
function parseQueryKeyGroups(src) {
  const groups = new Set();
  // Match `  groupName: {` at the first indent level inside `export const queryKeys = {`.
  const body = src.slice(src.indexOf('queryKeys'));
  const re = /^ {2}([a-zA-Z]\w*):\s*\{/gm;
  let m;
  while ((m = re.exec(body))) groups.add(m[1]);
  return groups;
}

// The root of each member's key tuple, as `group.member` -> first element.
// TanStack matches a key by prefix, so invalidating ['activities'] reaches only
// keys that start with 'activities': a member whose tuple starts with another
// string is not covered by its group's `all`.
function parseMemberRoots(src) {
  const roots = new Map();
  const body = src.slice(src.indexOf('queryKeys'));
  const groupRe = /^ {2}([a-zA-Z]\w*):\s*\{/gm;
  const starts = [...body.matchAll(groupRe)];
  starts.forEach((g, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index : body.length;
    const groupBody = body.slice(g.index, end);
    const memberRe = /^ {4}(\w+):\s*(?:\([^)]*\)\s*=>\s*)?\[\s*'([^']+)'/gm;
    let m;
    while ((m = memberRe.exec(groupBody))) roots.set(`${g[1]}.${m[1]}`, m[2]);
  });
  return roots;
}

// Roots GlobalDataSync invalidates: the root of every queryKeys.<group>.<member>
// it names.
function parseInvalidatedRoots(src, memberRoots) {
  const invalidated = new Set();
  const re = /queryKeys\.(\w+)\.(\w+)/g;
  let m;
  while ((m = re.exec(src))) {
    const root = memberRoots.get(`${m[1]}.${m[2]}`);
    if (root) invalidated.add(root);
  }
  return invalidated;
}

// Query key groups GlobalDataSync invalidates (any queryKeys.<group>.* reference
// inside an invalidateQueries/resetQueries call).
function parseInvalidatedGroups(src, knownGroups) {
  const invalidated = new Set();
  const re = /queryKeys\.(\w+)\./g;
  let m;
  while ((m = re.exec(src))) {
    if (knownGroups.has(m[1])) invalidated.add(m[1]);
  }
  return invalidated;
}

const ENGINE_READ = /\bgetEngine\s*\(|\bengine\.\w/;

// Anything that wakes engine-derived React Query data when the engine changes:
// the subscription helpers, a raw engine.subscribe(...), or a call into one of
// the useEngine*/useSection*/useGroup*/useRoute* hooks that subscribe internally.
// useMemo recomputes from its own inputs, not on sync, so a useMemo-only hook is
// query-on-demand, not the data-sync shape these bugs lived in - out of scope.
const SUBSCRIBES =
  /\buseEngineSubscription\b|\bcreateEngineHook\b|\.subscribe\s*\(|\buse(?:Engine|Section|Group|Route)[A-Z]\w*\s*\(/;

// Hooks whose queryFn fetches from intervalsApi are API-sourced - the engine
// read is a write-through cache fallback. They refresh on their own staleTime,
// not on activity sync, so they aren't the sync-derived shape these bugs had.
const API_BACKED = /\bintervalsApi\./;

// Verified-acceptable engine-derived hooks that intentionally don't invalidate
// on sync-complete: custom sections are user-created (not activity-sync-mutated)
// and refresh via their own refresh() on create/delete.
const EXEMPT = new Set(['src/features/routes/hooks/useCustomSections.ts']);

// The strength + wellness stale-data bugs were a useQuery whose queryFn read
// engine data, keyed on a centralized queryKeys.<group>, with that group missing
// from GlobalDataSync's invalidation set. We scope the audit to exactly that
// shape: useQuery + centralized query key. Derive-from-input useMemo hooks and
// action hooks are excluded - they have no sync-driven refresh expectation.
// A file's top-level declarations, so each hook is judged on its own source: a
// subscription in one hook does not wake the query of another in the same file.
function topLevelChunks(src) {
  const starts = [
    ...src.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\b|const\s+\w+\s*=)/gm),
  ];
  if (starts.length === 0) return [src];
  const chunks = starts.map((m, i) =>
    src.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : src.length)
  );
  return [src.slice(0, starts[0].index), ...chunks];
}

function findEngineHookOrphans(knownGroups, invalidatedGroups, memberRoots, invalidatedRoots) {
  const orphans = [];
  for (const file of [...walk(SHARED_APP_DIR), ...walk(FEATURES_DIR)]) {
    const fileSrc = tree.text(file);
    if (!ENGINE_READ.test(fileSrc)) continue;
    if (API_BACKED.test(fileSrc)) continue;
    if (EXEMPT.has(rel(file))) continue;

    const uncovered = [];
    for (const src of topLevelChunks(fileSrc)) {
      if (!ENGINE_READ.test(src)) continue;
      if (!/\buseQuery\b/.test(src)) continue;

      const usedGroups = new Set();
      const re = /queryKeys\.(\w+)\b/g;
      let m;
      while ((m = re.exec(src))) {
        if (knownGroups.has(m[1])) usedGroups.add(m[1]);
      }
      if (usedGroups.size === 0) continue;

      if (SUBSCRIBES.test(src)) continue;

      for (const g of usedGroups) {
        if (!invalidatedGroups.has(g) && !uncovered.includes(g)) uncovered.push(g);
      }
      // A used member with a known root is covered only when that root is
      // invalidated, whatever its group's other members are.
      const memberRe = /queryKeys\.(\w+)\.(\w+)\b/g;
      while ((m = memberRe.exec(src))) {
        const name = `${m[1]}.${m[2]}`;
        const root = memberRoots.get(name);
        if (root && !invalidatedRoots.has(root) && !uncovered.includes(name)) uncovered.push(name);
      }
    }
    if (uncovered.length > 0) {
      orphans.push({
        file: rel(file),
        reason: `query key(s) not invalidated by GlobalDataSync: ${uncovered.join(', ')}`,
      });
    }
  }
  return orphans;
}

// Every initialise* hydrator imported into backup.ts must be invoked in the
// storeInitialisers table. A restored preference whose initialiser is missing
// reads pre-restore in-memory state until the next app launch.
function findReinitGaps(src) {
  const imported = new Set();
  const importRe = /\b(initialise[A-Z]\w*)\b/g;
  let m;
  while ((m = importRe.exec(src))) imported.add(m[1]);

  // Registration is the storeInitialisers table, which reinitialiseAllStores
  // settles over.
  const bodyStart = src.indexOf('storeInitialisers');
  if (bodyStart === -1) {
    return { missing: [...imported], noBody: true };
  }
  const after = src.slice(bodyStart);
  const bodyEnd = after.search(/\n\];/);
  const body = bodyEnd === -1 ? after : after.slice(0, bodyEnd);

  const called = new Set();
  const callRe = /,\s*(initialise[A-Z]\w*)\s*\]/g;
  while ((m = callRe.exec(body))) called.add(m[1]);

  const missing = [...imported].filter((name) => !called.has(name));
  return { missing, noBody: false };
}

function main() {
  const queryKeysSrc = tree.text(QUERY_KEYS_FILE);
  const globalSyncSrc = tree.text(GLOBAL_SYNC_FILE);
  const backupSrc = tree.text(BACKUP_FILE);

  const knownGroups = parseQueryKeyGroups(queryKeysSrc);
  const invalidatedGroups = parseInvalidatedGroups(globalSyncSrc, knownGroups);

  const memberRoots = parseMemberRoots(queryKeysSrc);
  const invalidatedRoots = parseInvalidatedRoots(globalSyncSrc, memberRoots);

  let failed = false;

  const orphans = findEngineHookOrphans(
    knownGroups,
    invalidatedGroups,
    memberRoots,
    invalidatedRoots
  );
  if (orphans.length > 0) {
    failed = true;
    console.error('Engine-event bridge orphans (engine-derived data with no refresh path):');
    for (const o of orphans) console.error(`  ${o.file}\n    ${o.reason}`);
    console.error('');
    console.error('Fix: subscribe via useEngineSubscription/createEngineHook, or add the');
    console.error("     query key group to GlobalDataSync's sync-complete invalidation block.");
    console.error('');
  }

  const { missing, noBody } = findReinitGaps(backupSrc);
  if (noBody) {
    failed = true;
    console.error(
      'Could not locate storeInitialisers in backup.ts - restore reinit check skipped.'
    );
  } else if (missing.length > 0) {
    failed = true;
    console.error('Imported store initialisers missing from storeInitialisers:');
    for (const name of missing) console.error(`  ${name}`);
    console.error('');
    console.error('Fix: add the initialise* function to the storeInitialisers table in backup.ts,');
    console.error('     or drop the unused import.');
    console.error('');
  }

  if (failed) {
    process.exit(1);
  }

  console.log('engine-event-bridge-audit: OK');
  console.log(
    `  query key groups: ${knownGroups.size}, invalidated by GlobalDataSync: ${invalidatedGroups.size}`
  );
}

main();
