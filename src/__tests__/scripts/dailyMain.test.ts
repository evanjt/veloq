/**
 * Scenario: the daily run on main is the only place the checks a hand landing no longer runs still
 * run. It must provision its tree first, run every lane whatever the others did, and name the failed
 * lanes last rather than stopping at the first one.
 * Expected behaviour: a tree with no install is provisioned before any lane, and a provisioning
 * failure exits 75 with no lane run. A failed lane does not stop the others, the exit is 1, the last
 * block printed is the failed lane's tail, and the same block is written to the file VELOQ_LAND_SUMMARY
 * names. A lane whose tool is absent fails naming the tool. A command that outlives its step bound is
 * reported as its lane's failure.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * One stub serves every command the script reaches. It records its own invocation as
 * `<basename> <arguments>`, fails when that line holds FAIL_MATCH, sleeps when it holds SLOW_MATCH,
 * and answers `cargo ndk` as a cargo without the subcommand when NDK_ABSENT is set.
 */
const STUB = [
  '#!/bin/sh',
  'line="$(basename "$0") $*"',
  'printf "%s\\n" "$line" >>"$RECORD"',
  'matches() { [ -n "$1" ] && case "$line" in *"$1"*) true ;; *) false ;; esac; }',
  'if matches "${FAIL_MATCH:-}"; then echo "failing: $line"; exit 1; fi',
  'if matches "${SLOW_MATCH:-}"; then sleep 30; fi',
  'if [ -n "${NDK_ABSENT:-}" ] && [ "$1" = ndk ]; then',
  '  echo "error: no such command: \\`ndk\\`" >&2',
  '  exit 101',
  'fi',
  'exit 0',
  '',
].join('\n');

/** The command lines a full run records, one per lane, in the script's own spelling. */
const LANE_COMMANDS = [
  'node scripts/run-guards.mjs --set all',
  'npm run lint',
  'npm run format:check',
  'npx tsx scripts/docs-facts.ts --changed',
  'cargo fmt -p veloqrs -p veloq-link -p veloq-import -p veloq-link-client -p veloq-cli -p veloq-python -p veloq-unseal -- --check',
  'cargo check --tests -p veloqrs --features synthetic',
  'cargo check --tests -p tracematch --features synthetic',
  'cargo ndk -t arm64-v8a check -p veloqrs',
  'cargo ndk -t arm64-v8a check --tests -p veloqrs --features synthetic',
  'cargo clippy -p veloqrs --all-targets --all-features -- -D warnings',
  'cargo clippy -p tracematch -- -D clippy::iter_over_hash_type',
];

const ANDROID_COMMANDS = LANE_COMMANDS.filter((line) => line.startsWith('cargo ndk'));

interface Options {
  /** Commands whose recorded line holds this text exit 1. */
  failMatch?: string;
  /** Commands whose recorded line holds this text sleep past any bound. */
  slowMatch?: string;
  /** The cargo ndk subcommand is not installed. */
  ndkAbsent?: boolean;
  /** Whether the tree already has an install, so no provisioning is needed. */
  installed?: boolean;
  /** Environment for the script beyond the stubs, such as a step bound. */
  extraEnv?: Record<string, string>;
}

interface Run {
  status: number | null;
  output: string;
  records: string[];
  summary: string;
}

function write(root: string, path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  chmodSync(join(root, path), mode);
}

/** A tree holding the real script beside stubs for every command it reaches. */
function fixture(options: Options): { root: string; record: string; summary: string } {
  const root = mkdtempSync(join(tmpdir(), 'daily-main-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
  copyFileSync(join(ROOT, 'scripts/daily-main.sh'), join(root, 'scripts/daily-main.sh'));
  chmodSync(join(root, 'scripts/daily-main.sh'), 0o755);
  copyFileSync(join(ROOT, 'scripts/bounded-step.sh'), join(root, 'scripts/bounded-step.sh'));
  write(root, 'scripts/provision-job-tree.sh', STUB, 0o755);
  write(root, 'scripts/gate-tracematch.sh', STUB, 0o755);
  for (const tool of ['npm', 'npx', 'node', 'cargo']) write(root, `bin/${tool}`, STUB, 0o755);
  if (options.installed !== false) write(root, 'node_modules/.bin/tsc', STUB, 0o755);
  return {
    root,
    record: join(root, 'record.log'),
    summary: join(root, 'summary.txt'),
  };
}

function runDaily(options: Options = {}): Run {
  const { root, record, summary } = fixture(options);
  const run = spawnSync('sh', ['scripts/daily-main.sh'], {
    cwd: root,
    env: {
      ...gitFreeEnv(),
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      RECORD: record,
      VELOQ_LAND_SUMMARY: summary,
      ...(options.failMatch ? { FAIL_MATCH: options.failMatch } : {}),
      ...(options.slowMatch ? { SLOW_MATCH: options.slowMatch } : {}),
      ...(options.ndkAbsent ? { NDK_ABSENT: '1' } : {}),
      ...options.extraEnv,
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  const records = existsSync(record) ? readFileSync(record, 'utf8').trim().split('\n') : [];
  return {
    status: run.status,
    output: `${run.stdout}${run.stderr}`,
    records,
    summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '',
  };
}

function laneLines(records: string[]): string[] {
  return records.filter((line) => LANE_COMMANDS.includes(line));
}

vaultDescribe('daily main', () => {
  it('provisions a tree with no install before any lane, and exits 75 with no lane when that fails', () => {
    const run = runDaily({ installed: false, failMatch: 'provision-job-tree' });

    expect(run.records[0]).toMatch(/^provision-job-tree\.sh/);
    expect(laneLines(run.records)).toEqual([]);
    expect(run.status).toBe(75);
    expect(run.output).toContain('provisioning the tree failed');
    expect(run.output).toContain('no lane ran');
  });

  it('exits 75 with no lane when the engine submodule cannot be put at its pin', () => {
    const run = runDaily({ failMatch: 'gate-tracematch' });

    expect(laneLines(run.records)).toEqual([]);
    expect(run.status).toBe(75);
    expect(run.output).toContain('tracematch submodule');
  });

  it('runs every lane when one fails, names the failed lane last, and writes that block to the summary file', () => {
    const run = runDaily({ failMatch: 'run lint' });

    for (const command of LANE_COMMANDS) expect(run.records).toContain(command);
    expect(run.status).toBe(1);

    const blocks = run.output.split('\n').filter((line) => line.startsWith('--- daily:'));
    expect(blocks).toEqual(['--- daily: lint failed']);
    expect(run.output.trimEnd().endsWith('failing: npm run lint')).toBe(true);
    expect(run.summary).toMatch(/^--- daily: lint failed\n/);
    expect(run.summary).toContain('failing: npm run lint');
  });

  it('fails the docs lane when a page cites a file changed since the page, which lists the page', () => {
    const run = runDaily({ failMatch: 'docs-facts.ts --changed' });

    expect(run.status).toBe(1);
    expect(run.summary).toMatch(/^--- daily: docs failed\n/);
    expect(run.summary).toContain('failing: npx tsx scripts/docs-facts.ts --changed');
  });

  it('fails the android lane naming cargo ndk when the subcommand is absent, and runs every other lane', () => {
    const run = runDaily({ ndkAbsent: true });

    expect(run.status).toBe(1);
    expect(run.output).toContain('cargo ndk is not installed');
    expect(run.output).toContain('--- daily: android failed');
    for (const command of ANDROID_COMMANDS) expect(run.records).not.toContain(command);
    for (const command of LANE_COMMANDS.filter((line) => !ANDROID_COMMANDS.includes(line))) {
      expect(run.records).toContain(command);
    }
  });

  it('exits 0 and writes no failing block when every lane passes', () => {
    const run = runDaily();

    expect(run.status).toBe(0);
    expect(run.output).toContain('every lane passed');
    expect(run.output).not.toContain('--- daily:');
    expect(run.summary).toBe('');
  });

  it('reports a command that outlives its step bound as its lane failing, and runs the other lanes', () => {
    const run = runDaily({ slowMatch: 'run lint', extraEnv: { VELOQ_STEP_TIMEOUT: '2' } });

    expect(run.status).toBe(1);
    expect(run.output).toContain('ESLint timed out after 2s');
    expect(run.output.split('\n').filter((line) => line.startsWith('--- daily:'))).toEqual([
      '--- daily: lint failed',
    ]);
    for (const command of LANE_COMMANDS.filter((line) => line !== 'npm run lint')) {
      expect(run.records).toContain(command);
    }
  }, 30_000);
});
