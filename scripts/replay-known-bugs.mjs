#!/usr/bin/env node
// Reintroduce each fixed bug into the current tree and record whether a core test catches it.
//
// Each patch under the patches directory (default config/replay) is a unified diff that puts one
// fixed bug back. Its header, the comment lines before the first `diff --git`, carries:
//
//   # bug: one line naming the behaviour that breaks
//   # catches: the core command that should fail, a nextest filter or a Jest path
//
// A patch is applied in the run's one scratch worktree at HEAD beside the root, the command runs
// there, and the patch is reverted before the next one. The outcome is one of:
//
//   caught  the command passed on the unpatched tree and, with the bug in place, failed on a test
//           its catches line names
//   missed  the command passed with the bug in place: no core test covers it
//   unproven the command already fails on the unpatched tree, or fails with the bug in place
//           without a failing test the catches line names (a build fault, a setup fault, or only
//           the migration checksum test)
//   stale   the patch no longer applies to HEAD: refresh it, never drop it
//   error   the patch has no catches line, or the command could not be started
//
// The report is printed and written to --report. The exit status is non-zero on anything but caught.
//
// Usage: node scripts/replay-known-bugs.mjs [--root DIR] [--patches DIR] [--report FILE]
//          [--link PATH]... [--only NAME]...
//
// --link symlinks a path from the root into the scratch worktree (default node_modules and the
// tracematch submodule, which a fresh worktree holds empty), so the command finds installed
// packages and builds. The scratch tree shares the root's CARGO_TARGET_DIR when set.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => {
  const values = [];
  for (let i = 0; i < args.length; i++) if (args[i] === name) values.push(args[++i]);
  return values;
};

const root = path.resolve(flag('--root')[0] ?? process.cwd());
const patchDir = path.resolve(root, flag('--patches')[0] ?? 'config/replay');
const reportFile = flag('--report')[0];
const only = flag('--only');
const links =
  flag('--link').length > 0 ? flag('--link') : ['node_modules', 'modules/veloqrs/rust/tracematch'];

const GIT_POINTERS = ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_PREFIX'];
const env = { ...process.env };
for (const key of GIT_POINTERS) delete env[key];

function git(cwd, ...gitArgs) {
  return spawnSync('git', gitArgs, { cwd, env, encoding: 'utf8' });
}

/** The migration checksum test fails for any patch that touches migration SQL, so it proves nothing. */
const NEVER_A_CATCH = ['released_migrations_are_immutable'];

/**
 * The ids of the tests a runner reported failing: nextest `FAIL [time] id` lines and Jest `FAIL
 * path` lines. A Jest suite that failed to run is a setup fault and names no test.
 */
export function failedTests(output) {
  if (/Test suite failed to run/.test(output)) return [];
  const ids = [];
  for (const line of output.split('\n')) {
    const match = /^\s*(?:FAIL\s+\[[^\]]*\]|FAIL)\s+(\S.*?)\s*$/.exec(line);
    if (match) ids.push(match[1]);
  }
  return ids;
}

/** Whether a failure is one the catches line names: its last word is the test filter or path. */
export function namesCatch(command, output) {
  const filter = command.trim().split(/\s+/).pop();
  return failedTests(output).some(
    (id) => id.includes(filter) && !NEVER_A_CATCH.some((never) => id.includes(never))
  );
}

/** The `# key: value` lines before the first diff. */
export function parseHeader(text) {
  const header = {};
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git') || line.startsWith('--- ')) break;
    const match = /^#\s*(bug|catches):\s*(.+?)\s*$/.exec(line);
    if (match) header[match[1]] = match[2];
  }
  return header;
}

/**
 * The scratch worktree at HEAD, with the links in place, that every patch of the run shares. Each
 * patch is reverted from it after its run, so the next starts from HEAD and the build stays warm.
 * A failure to create it is returned, so each patch reports it, rather than thrown.
 */
function openScratch() {
  // Beside the checkout, never inside it: a worktree under the root is an untracked nested
  // repository, which `git add -A` stages as a gitlink. Beside it, cargo still reads the
  // checkout's ancestor `.cargo/config.toml`, so the scratch keeps the job count the checkout sets.
  const dir = fs.mkdtempSync(path.join(path.dirname(root), '.replay-scratch-'));
  fs.rmSync(dir, { recursive: true });
  const added = git(root, 'worktree', 'add', '--detach', dir, 'HEAD');
  if (added.status !== 0) return { dir, error: added.stderr.trim() };
  try {
    for (const entry of links) {
      const from = path.join(root, entry);
      if (!fs.existsSync(from)) continue;
      const to = path.join(dir, entry);
      // A submodule is an empty directory in a fresh worktree: the link takes its place.
      if (fs.existsSync(to) && fs.readdirSync(to).length === 0) fs.rmdirSync(to);
      fs.symlinkSync(from, to);
    }
  } catch (error) {
    closeScratch(dir);
    throw error;
  }
  return { dir };
}

function closeScratch(dir) {
  git(root, 'worktree', 'remove', '--force', dir);
  fs.rmSync(dir, { recursive: true, force: true });
  git(root, 'worktree', 'prune');
}

/** The paths a patch changes, from its `diff --git` headers, restored after its run. */
function patchedPaths(text) {
  return [...text.matchAll(/^diff --git a\/(\S+) b\//gm)].map((match) => match[1]);
}

function replayOne(file, tree) {
  const name = path.basename(file, '.patch');
  const text = fs.readFileSync(file, 'utf8');
  const header = parseHeader(text);
  if (!header.catches)
    return { name, status: 'error', detail: 'no "# catches:" line in the header' };
  if (tree.error) return { name, status: 'error', detail: `worktree add failed: ${tree.error}` };

  const scratch = tree.dir;
  try {
    const runCatches = () =>
      spawnSync('sh', ['-c', header.catches], {
        cwd: scratch,
        env,
        encoding: 'utf8',
        maxBuffer: 1 << 28,
      });
    const baseline = runCatches();
    if (baseline.status !== 0 && baseline.status !== 126 && baseline.status !== 127) {
      return {
        name,
        status: 'unproven',
        detail: `command fails on the unpatched tree (exit ${baseline.status})`,
        command: header.catches,
      };
    }
    const applied = git(scratch, 'apply', '--whitespace=nowarn', file);
    if (applied.status !== 0)
      return { name, status: 'stale', detail: applied.stderr.trim().split('\n')[0] };
    const run = runCatches();
    if (run.error)
      return { name, status: 'error', detail: run.error.message, command: header.catches };
    if (run.status === 126 || run.status === 127) {
      return {
        name,
        status: 'error',
        detail: `command not runnable (exit ${run.status})`,
        command: header.catches,
      };
    }
    if (run.status === 0) return { name, status: 'missed', command: header.catches };
    if (!namesCatch(header.catches, `${run.stdout}\n${run.stderr}`)) {
      return {
        name,
        status: 'unproven',
        detail: `failed (exit ${run.status}) with no failing test the catches line names`,
        command: header.catches,
      };
    }
    return { name, status: 'caught', command: header.catches };
  } finally {
    const paths = patchedPaths(text);
    if (paths.length > 0) git(scratch, 'checkout', '--', ...paths);
  }
}

const patches = fs.existsSync(patchDir)
  ? fs
      .readdirSync(patchDir)
      .filter((f) => f.endsWith('.patch'))
      .filter((f) => only.length === 0 || only.includes(path.basename(f, '.patch')))
      .sort()
  : [];

const tree = patches.length > 0 ? openScratch() : null;
let results;
try {
  results = patches.map((f) => replayOne(path.join(patchDir, f), tree));
} finally {
  if (tree) closeScratch(tree.dir);
}
const lines = results.map((r) =>
  `${r.status.padEnd(8)} ${r.name}${r.command ? `  [${r.command}]` : ''}${r.status === 'caught' ? '' : `  ${r.detail ?? ''}`}`.trimEnd()
);
const tally = ['caught', 'missed', 'unproven', 'stale', 'error']
  .map((s) => `${results.filter((r) => r.status === s).length} ${s}`)
  .join(', ');
const report = [...lines, '', tally, ''].join('\n');
process.stdout.write(report);
if (reportFile) fs.writeFileSync(reportFile, report);
process.exit(results.every((r) => r.status === 'caught') ? 0 : 1);
