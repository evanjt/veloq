/**
 * Scenario: the land gate provisions a tree that has no install, and the provisioning step hangs
 * on a child that never returns. The gate waits on it with no bound, holding every landing behind
 * it.
 * Expected behaviour: a provisioning step that does not return is killed within its bound, with
 * every child it started, and the gate refuses with its provisioning-failed message.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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

/** True while the process exists and is not a zombie. */
function survives(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const state = ps.stdout.trim();
  return state !== '' && !state.startsWith('Z');
}

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/**
 * A repository holding the real gate and a provisioning stub that starts a long-lived child. The
 * stub answers the `--stale` check at once, as a tree whose links are current does, so only the
 * provisioning it is asked for can hang.
 */
function fixture(): { root: string; pidFile: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-bound-'));
  roots.push(root);
  const pidFile = join(root, 'child.pid');
  mkdirSync(join(root, 'scripts'));
  for (const name of [
    'land-gate.sh',
    'bounded-step.sh',
    'gate-tracematch.sh',
    'gate-lane-env.sh',
    'gate-oom.sh',
  ]) {
    cpSync(join(ROOT, 'scripts', name), join(root, 'scripts', name));
  }
  write(
    root,
    'scripts/provision-job-tree.sh',
    `#!/bin/sh\nif [ "$1" = --stale ]; then exit 0; fi\nsleep 600 &\necho $! > ${pidFile}\nwait\n`
  );
  chmodSync(join(root, 'scripts/provision-job-tree.sh'), 0o755);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  return { root, pidFile };
}

describe('land gate bounds provisioning', () => {
  it('kills a hung provisioning step and its children, and refuses the gate', () => {
    const { root, pidFile } = fixture();
    const run = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_PROVISION_TIMEOUT: '2' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(existsSync(pidFile)).toBe(true);
    const child = Number(readFileSync(pidFile, 'utf8').trim());
    children.push(child);
    expect(run.signal).toBeNull();
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toContain('gate: provisioning the tree failed');
    expect(survives(child)).toBe(false);
  });
});

/**
 * Scenario: a Node step the gate runs outside the guard runner hangs. The gate has an install, and
 * the landing touches the engine, so it regenerates the link files first.
 * Expected behaviour: a step that does not return is killed within its bound with every child it
 * started, and the gate refuses naming the step.
 */
describe('land gate bounds its other steps', () => {
  it('kills a hung link-file regeneration and its children, and refuses the gate', () => {
    const { root, pidFile } = fixture();
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    write(
      root,
      'scripts/regenerate-link-files.mjs',
      `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
// inherits-git-env: deliberate, the gate under test hands this script a git-free environment.
const child = spawn('sleep', ['600'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
setInterval(() => {}, 1000);
`
    );
    write(root, 'modules/veloqrs/engine.txt', 'changed\n');
    const started = Date.now();
    const run = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_STEP_TIMEOUT: '2' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(existsSync(pidFile)).toBe(true);
    const child = Number(readFileSync(pidFile, 'utf8').trim());
    children.push(child);
    expect(run.signal).toBeNull();
    expect(Date.now() - started).toBeLessThan(25_000);
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toContain('regenerating the link files timed out');
    expect(survives(child)).toBe(false);
  });
});

/**
 * The longest run of the link-file regeneration measured by hand, in seconds, under a load average of
 * 240 to 350: 433 with 287 crates compiled from an empty target, 317 in a fresh tree whose crates
 * came from the compiler cache.
 */
const REGENERATE_MEASURED_WORST_SECONDS = 433;

/**
 * Scenario: the link-file regeneration needs more time than the gate gave it on a loaded host, so a
 * landing that touched the engine was refused although no check failed.
 * Expected behaviour: with no override set, the gate's bound for the regeneration is at least the
 * longest measured run, and `--list-bounds` prints it.
 */
describe('land gate bounds the link-file regeneration above its measured worst case', () => {
  it('gives the regeneration a default bound with headroom over the measured run', () => {
    const { root } = fixture();
    const env: NodeJS.ProcessEnv = { ...gitFreeEnv(), PATH: process.env.PATH ?? '' };
    delete env.VELOQ_STEP_TIMEOUT;
    const result = spawnSync('sh', ['scripts/land-gate.sh', '--list-bounds'], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status).toBe(0);
    const line = result.stdout
      .split('\n')
      .find((entry) => entry.startsWith('regenerate-link-files '));
    expect(line).toBeDefined();
    expect(Number(line?.split(' ')[1])).toBeGreaterThanOrEqual(REGENERATE_MEASURED_WORST_SECONDS);
  });
});
