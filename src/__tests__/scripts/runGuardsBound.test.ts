/**
 * Scenario: a guard's process freezes before its script starts, with no CPU and no output, and
 * the runner waits on it with no time limit, so every landing behind the gate waits with it.
 * Expected behaviour: a guard that passes its bound is killed with every child it started, and is
 * retried once. A guard that freezes on both runs is reported as a timeout naming the guard and
 * its bound, and is not a rule failure. A guard that freezes once and then passes leaves the
 * runner green. A guard that fails its rule is not retried.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const RUNNER = join(ROOT, 'scripts/run-guards.mjs');
// The bound a guard without its own `bound` runs under, `DEFAULT_BOUND` in the runner.
const RUNNER_DEFAULT_BOUND_SECONDS = 120;
const dirs: string[] = [];
const children: number[] = [];

afterEach(() => {
  for (const pid of children.splice(0)) {
    if (survives(pid)) process.kill(pid, 'SIGKILL');
  }
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** True while the process exists and is not a zombie. */
function survives(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const state = ps.stdout.trim();
  return state !== '' && !state.startsWith('Z');
}

type Stub = { name: string; body: string; bound: number };

/** Writes each stub as a shell script and returns the guard list the runner reads with --guards. */
function stubGuards(stubs: Stub[]): { dir: string; guards: object[] } {
  const dir = mkdtempSync(join(tmpdir(), 'run-guards-bound-'));
  dirs.push(dir);
  const guards = stubs.map((stub) => {
    const script = join(dir, `${stub.name}.sh`);
    writeFileSync(script, `#!/bin/sh\n${stub.body}\n`);
    return {
      name: stub.name,
      kind: 'correctness',
      cmd: ['sh', script],
      catches: 'a stub guard whose process freezes before it starts, for the runner bound',
      bound: stub.bound,
    };
  });
  return { dir, guards };
}

function runStubs(stubs: Stub[]): { status: number | null; output: string; dir: string } {
  const { dir, guards } = stubGuards(stubs);
  const file = join(dir, 'guards.json');
  writeFileSync(file, JSON.stringify(guards));
  const run = spawnSync('node', [RUNNER, '--set', 'commit', '--guards', file], {
    cwd: dir,
    encoding: 'utf8',
    env: gitFreeEnv(),
    timeout: 60_000,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}`, dir };
}

function linesOf(path: string): string[] {
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
}

describe('guard runner bounds each guard', () => {
  it('kills a frozen guard with its children, retries it once, and reports a timeout', () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-guards-freeze-'));
    dirs.push(dir);
    const log = join(dir, 'runs.log');
    const pidFile = join(dir, 'child.pid');
    const { status, output } = runStubs([
      {
        name: 'freeze-forever',
        bound: 2,
        body: `echo run >> ${log}\nsleep 600 &\necho $! > ${pidFile}\nwait`,
      },
    ]);
    expect(status).not.toBeNull();
    expect(status).not.toBe(0);
    expect(output).toContain('freeze-forever');
    expect(output).toContain('2 s');
    expect(output).toMatch(/timed out twice/);
    expect(output).not.toMatch(/--- freeze-forever failed/);
    expect(linesOf(log)).toHaveLength(2);
    const child = Number(readFileSync(pidFile, 'utf8').trim());
    children.push(child);
    expect(survives(child)).toBe(false);
  }, 120_000);

  it('leaves the runner green when a guard freezes once and then passes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-guards-retry-'));
    dirs.push(dir);
    const log = join(dir, 'runs.log');
    const marker = join(dir, 'second-run');
    const { status, output } = runStubs([
      {
        name: 'freeze-then-pass',
        bound: 2,
        body: `echo run >> ${log}\nif [ -f ${marker} ]; then exit 0; fi\ntouch ${marker}\nsleep 600`,
      },
    ]);
    expect(status).toBe(0);
    expect(output).toContain('guards passed');
    expect(output).not.toMatch(/timed out/);
    expect(linesOf(log)).toHaveLength(2);
  }, 120_000);

  it('gives the unchecked-index guard a bound above the runner default', () => {
    const run = spawnSync('node', [RUNNER, '--set', 'all', '--json'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: gitFreeEnv(),
    });
    expect(run.status).toBe(0);
    const guards: { name: string; bound?: number }[] = JSON.parse(run.stdout);
    const guard = guards.find((g) => g.name === 'lint:unchecked-index');
    expect(guard).toBeDefined();
    expect(guard?.bound).toBeGreaterThan(RUNNER_DEFAULT_BOUND_SECONDS);
  });

  it('does not retry a guard that fails its rule, and reports it as a failure', () => {
    const dir = mkdtempSync(join(tmpdir(), 'run-guards-rule-'));
    dirs.push(dir);
    const log = join(dir, 'runs.log');
    const { status, output } = runStubs([
      {
        name: 'rule-broken',
        bound: 2,
        body: `echo run >> ${log}\necho 'the rule is broken'\nexit 1`,
      },
    ]);
    expect(status).toBe(1);
    expect(output).toContain('--- rule-broken failed');
    expect(output).not.toMatch(/timed out/);
    expect(linesOf(log)).toHaveLength(1);
  });
});
