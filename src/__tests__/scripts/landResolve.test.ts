import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');

const roots: string[] = [];

const children: number[] = [];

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
    'scripts/lib/generated-files.txt',
    readFileSync(join(ROOT, 'scripts/lib/generated-files.txt'), 'utf8')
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

const LAND_VARS = {
  VELOQ_LAND_ITEM: 'W1',
  VELOQ_LAND_BRANCH: 'job',
  VELOQ_LAND_FILES: 'src/feature.ts',
  VELOQ_LAND_BASE: 'main',
};

function resolver(root: string): { status: number | null; signal: string | null; output: string } {
  const run = spawnSync('sh', ['scripts/land-resolve.sh'], {
    cwd: root,
    env: {
      ...gitFreeEnv(),
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      VELOQ_PROVISION_TIMEOUT: '2',
      ...LAND_VARS,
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

function fixtureLandResolveBrief(): { root: string; briefFile: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-resolve-brief-'));
  roots.push(root);
  const briefFile = join(root, 'brief.txt');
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
    'scripts/lib/generated-files.txt',
    readFileSync(join(ROOT, 'scripts/lib/generated-files.txt'), 'utf8')
  );
  write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n', 0o755);
  write(root, 'bin/claude', `#!/bin/sh\nprintf '%s' "$2" > ${briefFile}\nexit 0\n`, 0o755);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  return { root, briefFile };
}

function resolveWithStub(root: string): { status: number | null; output: string } {
  const run = spawnSync('sh', ['scripts/land-resolve.sh'], {
    cwd: root,
    env: {
      ...gitFreeEnv(),
      PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
      VELOQ_PROVISION_TIMEOUT: '2',
      VELOQ_LAND_ITEM: 'W1',
      VELOQ_LAND_BRANCH: 'job',
      VELOQ_LAND_FILES: 'src/feature.ts',
      VELOQ_LAND_BASE: 'main',
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('landResolveBound', () => {
  /**
   * Scenario: a landing's merge conflicts, so `scripts/land-resolve.sh` provisions the landing tree
   * first. The provisioning step hangs on a child that never returns, and the resolver waits on it
   * with no bound, holding every landing behind it. A resolver that aborts after its own tools
   * start leaves those tools running in the gate tree.
   * Expected behaviour: a provisioning step that does not return is killed within its bound, with
   * every child it started, and the resolver exits non-zero so the conflict goes to the lead. A
   * resolver that exits abnormally kills the tools it started before it exits.
   */

  afterEach(() => {
    for (const pid of children.splice(0)) {
      if (survives(pid)) process.kill(pid, 'SIGKILL');
    }
  });

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** True while the process exists and is not a zombie. `ps` works on Linux and macOS alike. */

  /**
   * A repository holding the real resolver, a provisioning stub and a `claude` stub on the path.
   * The stubs record the pid of the child they start, so a test can check that child afterwards.
   */

  // The merge variables the landing sets.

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

    it('kills a resolver tool that ignores the termination signal before the resolver exits', () => {
      const { root, pidFile } = fixture(
        'exit 0',
        `sh -c 'trap "" TERM; exec sleep 600' &\necho $! > PIDFILE\nkill -ABRT $$`
      );
      const { signal } = resolver(root);
      const child = recordedChild(pidFile);
      expect(signal).toBeNull();
      expect(survives(child)).toBe(false);
    });
  });
});

vaultDescribe('landResolveBrief', () => {
  /**
   * Scenario: a landing's merge conflicts, so `scripts/land-resolve.sh` hands a brief to the
   * resolver model. The land gate type-checks and tests the merged batch afterwards, so a resolver
   * that also runs those checks pays for each conflict twice.
   * Expected behaviour: the brief names the conflicted file, the work item, the branch and the base
   * from the `VELOQ_LAND_*` variables alone, and sends the resolver no type-check, build or test
   * command.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /**
   * A repository holding the real resolver, a provisioning stub that succeeds, and a `claude` stub
   * that records the brief it was given (its second argument, after `-p`) and exits 0.
   */

  describe('land resolver brief', () => {
    it('names the conflicted file and sends no type-check, build or test command', () => {
      const { root, briefFile } = fixtureLandResolveBrief();
      const { status, output } = resolveWithStub(root);
      expect(output).not.toContain('timed out');
      expect(status).toBe(0);
      const brief = readFileSync(briefFile, 'utf8');
      expect(brief).toContain('src/feature.ts');
      expect(brief).toContain('work item W1, on branch job');
      expect(brief).toContain('merged onto main at main');
      expect(brief).not.toMatch(/\b(tsc|cargo|jest|npx|npm)\b/);
      expect(brief).not.toMatch(/\btest/i);
    });
  });
});
