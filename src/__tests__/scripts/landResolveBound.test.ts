/**
 * Scenario: a landing's merge conflicts, so `scripts/land-resolve.sh` provisions the landing tree
 * first. The provisioning step hangs on a child that never returns, and the resolver waits on it
 * with no bound, holding every landing behind it. A resolver that aborts after its own tools
 * start leaves those tools running in the gate tree.
 * Expected behaviour: a provisioning step that does not return is killed within its bound, with
 * every child it started, and the resolver exits non-zero so the conflict goes to the lead. A
 * resolver that exits abnormally kills the tools it started before it exits.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];
const children: number[] = [];

afterEach(() => {
  for (const pid of children.splice(0)) {
    if (survives(pid)) process.kill(pid, 'SIGKILL');
  }
});

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** True while the process exists and is not a zombie. `ps` works on Linux and macOS alike. */
function survives(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const state = ps.stdout.trim();
  return state !== '' && !state.startsWith('Z');
}

function write(root: string, path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text, { mode });
}

/**
 * A repository holding the real resolver, a provisioning stub and a `claude` stub on the path.
 * The stubs record the pid of the child they start, so a test can check that child afterwards.
 */
function fixture(provisionBody: string, claudeBody: string): { root: string; pidFile: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-resolve-bound-'));
  roots.push(root);
  const pidFile = join(root, 'child.pid');
  write(
    root,
    'scripts/land-resolve.sh',
    readFileSync(join(ROOT, 'scripts/land-resolve.sh'), 'utf8'),
    0o755
  );
  write(
    root,
    'scripts/bounded-step.sh',
    readFileSync(join(ROOT, 'scripts/bounded-step.sh'), 'utf8'),
    0o755
  );
  write(
    root,
    'scripts/provision-job-tree.sh',
    `#!/bin/sh\n${provisionBody.replace(/PIDFILE/g, pidFile)}\n`,
    0o755
  );
  write(root, 'bin/claude', `#!/bin/sh\n${claudeBody.replace(/PIDFILE/g, pidFile)}\n`, 0o755);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  return { root, pidFile };
}

// The merge variables the landing tool sets, named as the script reads them.
function landVars(root: string): Record<string, string> {
  const text = readFileSync(join(root, 'scripts/land-resolve.sh'), 'utf8');
  const values: Record<string, string> = {
    ITEM: 'B0',
    BRANCH: 'job',
    FILES: 'src/feature.ts',
    BASE: 'main',
  };
  const vars: Record<string, string> = {};
  for (const [, name, part] of text.matchAll(/\$([A-Z]+_LAND_(ITEM|BRANCH|FILES|BASE))\b/g)) {
    vars[name] = values[part];
  }
  return vars;
}

function resolver(root: string): { status: number | null; signal: string | null; output: string } {
  const run = spawnSync('sh', ['scripts/land-resolve.sh'], {
    cwd: root,
    env: {
      ...gitFreeEnv(),
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      VELOQ_PROVISION_TIMEOUT: '2',
      ...landVars(root),
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { status: run.status, signal: run.signal, output: `${run.stdout}${run.stderr}` };
}

function recordedChild(pidFile: string): number {
  expect(existsSync(pidFile)).toBe(true);
  const pid = Number(readFileSync(pidFile, 'utf8').trim());
  children.push(pid);
  return pid;
}

describe('land resolver bounds provisioning', () => {
  it('kills a hung provisioning step and its children, and exits non-zero', () => {
    const { root, pidFile } = fixture('sleep 600 &\necho $! > PIDFILE\nwait', 'exit 0');
    const { status, signal, output } = resolver(root);
    const child = recordedChild(pidFile);
    expect(signal).toBeNull();
    expect(status).not.toBe(0);
    expect(output).toContain('provisioning the tree timed out');
    expect(survives(child)).toBe(false);
  });

  it('kills the resolver tools when the resolver aborts after starting them', () => {
    const { root, pidFile } = fixture('exit 0', 'sleep 600 &\necho $! > PIDFILE\nkill -ABRT $$');
    const { status, signal } = resolver(root);
    const child = recordedChild(pidFile);
    expect(signal).toBeNull();
    expect(status).not.toBe(0);
    expect(survives(child)).toBe(false);
  });
});
