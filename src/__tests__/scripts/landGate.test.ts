import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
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

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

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
  mkdirSync(join(root, 'scripts/lib'));
  cpSync(
    join(ROOT, 'scripts/lib/generated-files.txt'),
    join(root, 'scripts/lib/generated-files.txt')
  );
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

const REGENERATE_MEASURED_WORST_SECONDS = 433;

function fixtureLandGateInstall(provisionBody: string): string {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-install-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  cpSync(join(ROOT, 'scripts/land-gate.sh'), join(root, 'scripts/land-gate.sh'));
  cpSync(join(ROOT, 'scripts/bounded-step.sh'), join(root, 'scripts/bounded-step.sh'));
  write(root, 'scripts/provision-job-tree.sh', `#!/bin/sh\n${provisionBody}\n`);
  chmodSync(join(root, 'scripts/provision-job-tree.sh'), 0o755);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  return root;
}

function gate(root: string): { status: number | null; output: string } {
  const run = spawnSync('sh', ['scripts/land-gate.sh'], {
    cwd: root,
    env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
    encoding: 'utf8',
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('landGateBound', () => {
  /**
   * Scenario: the land gate provisions a tree that has no install, and the provisioning step hangs
   * on a child that never returns. The gate waits on it with no bound, holding every landing behind
   * it.
   * Expected behaviour: a provisioning step that does not return is killed within its bound, with
   * every child it started, and the gate refuses with its provisioning-failed message.
   */

  afterEach(() => {
    for (const pid of children.splice(0)) {
      if (survives(pid)) process.kill(pid, 'SIGKILL');
    }
  });

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** True while the process exists and is not a zombie. */

  /**
   * A repository holding the real gate and a provisioning stub that starts a long-lived child. The
   * stub answers the `--stale` check at once, as a tree whose links are current does, so only the
   * provisioning it is asked for can hang.
   */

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
      cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
      write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
      write(root, 'scripts/lib/generated-files.txt', 'web/connect/methods.json\n');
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

  /**
   * Scenario: the link-file regeneration needs more time than the gate gave it on a loaded host, so a
   * landing that touched the engine was refused although no check failed.
   * Expected behaviour: with no override set, the gate's bound for the regeneration is at least the
   * longest measured run, and `--list-bounds` prints it.
   */

  describe('land gate bounds the link-file regeneration above its measured worst case', () => {
    it('gives the regeneration a default bound with headroom over the measured run', () => {
      const { root } = fixture();
      const result = spawnSync('sh', ['scripts/land-gate.sh', '--list-bounds'], {
        cwd: root,
        env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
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
});

describe('landGateInstall', () => {
  /**
   * Scenario: a job tree that has no install runs the gate, which reached the bindings step and
   * failed there with a message about a missing tool, naming nothing of the provisioning that
   * should have made the install.
   * Scenario: a job tree that has an install, provisioned before the main checkout's install gained a
   * package, runs the gate. Its links lack the package, so the type check fails on the import.
   * Expected behaviour: the gate provisions a tree with no install before any lane runs. It also
   * provisions a tree whose links lack a package the main checkout's install holds. When provisioning
   * fails, or finishes without leaving an install, the gate refuses at once and names the
   * provisioning step; a tree whose links are current is not provisioned again.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A repository holding the real gate and a provisioning script made from `provisionBody`. */

  describe('land gate install check', () => {
    it('refuses a job tree whose provisioning fails, naming the step', () => {
      const root = fixtureLandGateInstall('echo "npm ci failed" >&2\nexit 1');
      const { status, output } = gate(root);
      expect(status).not.toBe(0);
      expect(output).toContain('gate: provisioning the tree failed');
    });

    it('refuses a job tree whose provisioning finishes with no install', () => {
      const root = fixtureLandGateInstall('exit 0');
      const { status, output } = gate(root);
      expect(status).not.toBe(0);
      expect(output).toContain('gate: provisioning left no install');
    });

    it('provisions a tree with no install before any lane runs', () => {
      const root = fixtureLandGateInstall('touch "$(dirname "$0")/../provisioned"\nexit 1');
      gate(root);
      expect(existsSync(join(root, 'provisioned'))).toBe(true);
    });

    it('does not provision a tree that has an install', () => {
      const root = fixtureLandGateInstall(
        'if [ "$1" = --stale ]; then exit 0; fi\ntouch "$(dirname "$0")/../provisioned"\nexit 1'
      );
      write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
      gate(root);
      expect(existsSync(join(root, 'provisioned'))).toBe(false);
    });

    it('provisions a tree whose links lack a package the install gained since it was provisioned', () => {
      const root = fixtureLandGateInstall(
        'if [ "$1" = --stale ]; then exit 1; fi\ntouch "$(dirname "$0")/../provisioned"\nexit 1'
      );
      write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
      const { status, output } = gate(root);
      expect(existsSync(join(root, 'provisioned'))).toBe(true);
      expect(status).not.toBe(0);
      expect(output).toContain('gate: provisioning the tree failed');
    });
  });
});

/**
 * Scenario: the canary runs its lanes side by side and records nothing of how long each took.
 * Expected behaviour: a lane's wrapper writes its wall and CPU seconds and keeps the lane's exit
 * status; the summary judges the table against the budget only when the run started under the
 * load ceiling, and a lane with no record is named.
 */

describe('land gate lane times', () => {
  const dir = (): string => {
    const made = mkdtempSync(join(tmpdir(), 'lane-time-'));
    roots.push(made);
    return made;
  };

  it('times a lane that is a shell function and passes its exit status through', () => {
    const logs = dir();
    const file = join(logs, 'busy.time');
    const script = `. "${join(ROOT, 'scripts/gate-lane-time.sh')}"
busy() { i=0; while [ $i -lt 200000 ]; do i=$((i+1)); done; return 3; }
(lane_time "${file}" busy)`;
    const run = spawnSync('sh', ['-c', script], { encoding: 'utf8', env: gitFreeEnv() });
    expect(run.stderr).not.toContain('not found');
    expect(run.status).toBe(3);
    const figures = readFileSync(file, 'utf8').trim().split(' ');
    expect(figures).toHaveLength(2);
    for (const figure of figures) {
      expect(figure).toMatch(/^\d+(\.\d+)?$/);
    }
  });

  function summary(
    times: Record<string, string>,
    load: string,
    lanes: string[]
  ): { status: number | null; output: string } {
    const logs = dir();
    for (const [name, text] of Object.entries(times))
      writeFileSync(join(logs, `${name}.time`), text);
    const run = spawnSync(
      'node',
      [join(ROOT, 'scripts/gate-lane-summary.mjs'), logs, load, ...lanes],
      {
        encoding: 'utf8',
        env: gitFreeEnv(),
      }
    );
    return { status: run.status, output: `${run.stdout}${run.stderr}` };
  }

  it('reports a run over the budget at a low starting load', () => {
    const run = summary({ types: '100 100\n', 'jest-UTC': '700 2700\n' }, '10', [
      'types',
      'jest-UTC',
    ]);
    expect(run.status).toBe(0);
    expect(run.output).toContain('jest-UTC');
    expect(run.output).toContain('suite budget: over');
  });

  it('prints the table and judges nothing at a starting load over the ceiling', () => {
    const run = summary({ types: '900 9000\n' }, '40', ['types']);
    expect(run.output).toContain('types');
    expect(run.output).toContain('suite budget: unjudged');
  });

  it('passes a run under the budget', () => {
    const run = summary({ types: '100 200\n' }, '5', ['types']);
    expect(run.output).toContain('suite budget: within');
  });

  it('names a lane with no time record', () => {
    const run = summary({ types: '100 200\n' }, '5', ['types', 'rust-tests']);
    expect(run.output).toContain('suite budget: missing: no time recorded for rust-tests');
  });
});

/**
 * Scenario: the canary ran no commit guard and no rustfmt, so a head failing either reached the
 * remote CI as its first judge.
 * Expected behaviour: the canary and the plain gate both list a `guards` lane, and a failing
 * commit guard fails the canary with `--- gate: guards failed`.
 */

describe('landing gate lanes', () => {
  function lanes(root: string, paths: string, args: string[] = []): string[] {
    return spawnSync('sh', ['scripts/land-gate.sh', ...args, '--list-lanes'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_LAND_PATHS: paths },
      encoding: 'utf8',
      timeout: 60_000,
    }).stdout.split('\n');
  }

  it.each(['src/a.ts', 'src/b.tsx', 'scripts/c.mjs'])(
    'plans no vault lane when the landing changes only %s',
    (path) => {
      const { root } = fixture();
      expect(lanes(root, path)).not.toContain('vault');
    }
  );

  it('plans no vault lane beside a Rust path either', () => {
    const { root } = fixture();
    expect(lanes(root, 'src/a.ts\nmodules/veloqrs/rust/veloqrs/src/lib.rs')).not.toContain('vault');
  });
});

describe('canary guards lane', () => {
  function run(root: string, args: string[]) {
    return spawnSync('sh', ['scripts/land-gate.sh', ...args], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 60_000,
    });
  }

  it('lists the lane in the canary and in the plain gate, beside types', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    expect(run(root, ['--canary', '--list-lanes']).stdout.split('\n')).toContain('guards');
    const plain = run(root, ['--list-lanes']).stdout.split('\n');
    expect(plain).toContain('types');
    expect(plain).toContain('guards');
  });

  it('fails the canary and names the lane when a commit guard fails', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(
      root,
      'scripts/run-guards.mjs',
      "console.log('guard: forbidden thing'); process.exit(process.argv.join(' ').includes('--set canary') ? 1 : 0);\n"
    );
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    const result = run(root, ['--canary']);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: guards failed');
  });

  it('runs no style guard in the canary, so a style failure leaves the guards lane passing', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(
      root,
      'scripts/run-guards.mjs',
      "console.log('guard: style slip'); process.exit(process.argv.join(' ').includes('--set all') ? 1 : 0);\n"
    );
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    const result = run(root, ['--canary']);
    expect(`${result.stdout}${result.stderr}`).not.toContain('--- gate: guards failed');
  });

  it('fails the plain gate and names the lane when a commit guard fails', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(
      root,
      'scripts/run-guards.mjs',
      "console.log('guard: forbidden thing'); process.exit(process.argv.join(' ').includes('--set commit') ? 1 : 0);\n"
    );
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    const result = run(root, []);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: guards failed');
  });

  /**
   * Scenario: a build's change is not committed when its gate runs, and a guard that reads the
   * index judges callers without it while reading other facts from disk.
   * Expected behaviour: the guards of a build's gate see the change in the index, and the tree's
   * own index is left as it was.
   */
  it('shows a build its uncommitted files in the index the guards read, and no other', () => {
    const { root } = fixture();
    const reader = 'scripts/lib/indexedSources.mjs';
    cpSync(join(ROOT, reader), join(root, reader));
    write(
      root,
      'scripts/run-guards.mjs',
      `import { indexedSources } from './lib/indexedSources.mjs';
process.exit(indexedSources(process.cwd(), ['src']).has('src/added.ts') ? 0 : 1);
`
    );
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    runGit(['add', 'scripts'], root);
    write(root, 'src/added.ts', 'export const added = 1;\n');

    const build = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_JOB_GATE: '1' },
      encoding: 'utf8',
      timeout: 60_000,
    });

    expect(`${build.stdout}${build.stderr}`).not.toContain('--- gate: guards failed');
    const tracked = spawnSync('git', ['ls-files', 'src/added.ts'], {
      cwd: root,
      env: gitFreeEnv(),
      encoding: 'utf8',
    });
    expect(tracked.stdout).toBe('');
    expect(run(root, []).stdout).toContain('--- gate: guards failed');
  });
});

/**
 * Scenario: the canary's engine lane ran the library tests and then the migration tests inside one
 * timed function with errexit off, so only the migration run's status counted, and the other test
 * binaries never ran at all.
 * Expected behaviour: a failing engine test fails the canary with `--- gate: rust-tests failed`
 * however the migration run ends, and the lane runs every test binary, not the library alone.
 */
describe('canary engine test lane', () => {
  function fixtureWithCargo(): { root: string; calls: string } {
    const { root } = fixture();
    const calls = join(root, 'cargo-calls.txt');
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'scripts/run-guards.mjs', '');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
    // A cargo whose migration run passes and whose every other test run fails, as a head with one
    // failing engine test and a sound migration set does.
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$*" >> ${calls}\ncase " $* " in *" --test migration "*) exit 0 ;; *" nextest "*) exit 1 ;; esac\nexit 0\n`
    );
    chmodSync(join(root, 'bin/cargo'), 0o755);
    return { root, calls };
  }

  function canary(root: string) {
    return spawnSync('sh', ['scripts/land-gate.sh', '--canary'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
      timeout: 60_000,
    });
  }

  it('fails the canary when an engine test fails and the migration tests pass', () => {
    const { root } = fixtureWithCargo();
    const result = canary(root);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-tests failed');
  });

  it('keeps what a failing engine test printed, past the output of the runs beside it', () => {
    const { root, calls } = fixtureWithCargo();
    // nextest repeats a failure's output at its end only when asked to, and the gate keeps the
    // last lines of the lane.
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$*" >> ${calls}\ncase " $* " in *" --doc "*) seq 1 60 ;; *" --test migration "*) ;; *" nextest "*) echo "panicked: the heron never landed"; seq 1 60; case " $* " in *" immediate-final "*) echo "panicked: the heron never landed" ;; esac; exit 1 ;; esac\nexit 0\n`
    );
    const result = canary(root);
    expect(`${result.stdout}${result.stderr}`).toContain('panicked: the heron never landed');
  });

  vaultIt.each([
    ['the doctests', 'error: the heron doctest failed', 'exit 0'],
    ['the empty target check', 'exit 0', 'the plover target executes nothing'],
  ])('repeats what %s printed after a passing test run', (_step, doctest, emptyCheck) => {
    const { root } = fixtureWithCargo();
    const doc = doctest === 'exit 0' ? 'exit 0' : `echo "${doctest}"; exit 1`;
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\ncase " $* " in *" --doc "*) ${doc} ;; *" nextest "*) seq 1 60 ;; esac\nexit 0\n`
    );
    write(
      root,
      'scripts/lint-empty-test-binaries.js',
      emptyCheck === 'exit 0' ? '' : `console.log('${emptyCheck}');\nprocess.exit(1);\n`
    );
    const result = canary(root);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-tests failed');
    expect(`${result.stdout}${result.stderr}`).toContain(
      doctest === 'exit 0' ? emptyCheck : doctest
    );
  });

  it('runs every engine test binary, not the library alone', () => {
    const { root, calls } = fixtureWithCargo();
    canary(root);
    const runs = readFileSync(calls, 'utf8')
      .trim()
      .split('\n')
      .filter((line) => line.startsWith('nextest run -p veloqrs'));
    expect(runs.some((line) => !/ --lib\b| --test /.test(line))).toBe(true);
  });
});

/**
 * Scenario: a tracematch pin move that lands through the lander is judged by neither bitwise golden,
 * since only the hand landing runs them.
 * Expected behaviour: the canary lists a `goldens` lane that runs both goldens when the pin differs
 * from the last pin it judged, records the pin on its first run without judging it, and moves its
 * stamp only after both goldens ran and passed.
 */

describe('canary golden lane', () => {
  const SUBMODULE = 'modules/veloqrs/rust/tracematch';
  const PIN_A = 'a'.repeat(40);
  const PIN_B = 'b'.repeat(40);

  function setPin(root: string, pin: string): void {
    runGit(['update-index', '--add', '--cacheinfo', `160000,${pin},${SUBMODULE}`], root);
    runGit(['commit', '-q', '--allow-empty', '-m', `Pin ${pin.slice(0, 1)}`], root);
  }

  function goldenFixture(): { root: string; stamp: string; calls: string; corpus: string } {
    const root = mkdtempSync(join(tmpdir(), 'canary-goldens-'));
    roots.push(root);
    for (const name of ['canary-goldens.sh', 'plan-goldens.ts', 'lib/mergeTestTargets.ts']) {
      mkdirSync(dirname(join(root, 'scripts', name)), { recursive: true });
      cpSync(join(ROOT, 'scripts', name), join(root, 'scripts', name));
    }
    symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
    const calls = join(root, 'cargo.calls');
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$@" >> ${calls}\ncase "$*" in *full_corpus_bitwise*) [ -z "$GOLDEN_FAIL" ] || exit 1 ;; esac\nexit 0\n`
    );
    chmodSync(join(root, 'bin/cargo'), 0o755);
    const corpus = join(root, 'corpus');
    mkdirSync(corpus);
    write(root, 'README.md', 'fixture\n');
    runGit(['init', '-q', '-b', 'main'], root);
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '-m', 'Base'], root);
    return { root, stamp: join(root, '.git/canary-goldens-pin'), calls, corpus };
  }

  function lane(
    root: string,
    corpus: string,
    extra: Record<string, string> = {}
  ): { status: number | null; output: string } {
    const run = spawnSync('sh', ['scripts/canary-goldens.sh'], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
        TRACEMATCH_CORPUS: corpus,
        LAB_GEOLIFE_DIR: corpus,
        ...extra,
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    return { status: run.status, output: `${run.stdout}${run.stderr}` };
  }

  const called = (calls: string): string => (existsSync(calls) ? readFileSync(calls, 'utf8') : '');

  it('lists the lane in the canary and not in the plain gate', () => {
    const { root } = fixture();
    const list = (args: string[]) =>
      spawnSync('sh', ['scripts/land-gate.sh', ...args], {
        cwd: root,
        env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
        encoding: 'utf8',
      }).stdout.split('\n');
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    expect(list(['--canary', '--list-lanes'])).toContain('goldens');
    expect(list(['--list-lanes'])).not.toContain('goldens');
  });

  it('runs both goldens when the pin moved, and moves the stamp', () => {
    const { root, stamp, calls, corpus } = goldenFixture();
    setPin(root, PIN_A);
    writeFileSync(stamp, `${PIN_A}\n`);
    setPin(root, PIN_B);
    const run = lane(root, corpus);
    expect(run.status).toBe(0);
    expect(called(calls)).toContain('--test geolife_bitwise');
    expect(called(calls)).toContain('--test full_corpus_bitwise');
    expect(run.output).toContain(corpus);
    expect(readFileSync(stamp, 'utf8').trim()).toBe(PIN_B);
  });

  it('runs neither golden when the pin is the stamp', () => {
    const { root, stamp, calls, corpus } = goldenFixture();
    setPin(root, PIN_A);
    writeFileSync(stamp, `${PIN_A}\n`);
    expect(lane(root, corpus).status).toBe(0);
    expect(called(calls)).toBe('');
  });

  it('records the pin on a first run and judges nothing', () => {
    const { root, stamp, calls, corpus } = goldenFixture();
    setPin(root, PIN_A);
    const run = lane(root, corpus);
    expect(run.status).toBe(0);
    expect(run.output).toContain('goldens: first run');
    expect(called(calls)).toBe('');
    expect(readFileSync(stamp, 'utf8').trim()).toBe(PIN_A);
  });

  it('fails when a golden fails and leaves the stamp at the earlier pin', () => {
    const { root, stamp, corpus } = goldenFixture();
    setPin(root, PIN_A);
    writeFileSync(stamp, `${PIN_A}\n`);
    setPin(root, PIN_B);
    const run = lane(root, corpus, { GOLDEN_FAIL: '1' });
    expect(run.status).not.toBe(0);
    expect(readFileSync(stamp, 'utf8').trim()).toBe(PIN_A);
  });

  it('names a skipped golden and leaves the stamp when its data is missing', () => {
    const { root, stamp, corpus } = goldenFixture();
    setPin(root, PIN_A);
    writeFileSync(stamp, `${PIN_A}\n`);
    setPin(root, PIN_B);
    const run = lane(root, corpus, { LAB_GEOLIFE_DIR: join(root, 'absent') });
    expect(run.output).toContain('skipped geolife_bitwise: LAB_GEOLIFE_DIR is unset or missing');
    expect(readFileSync(stamp, 'utf8').trim()).toBe(PIN_A);
  });
});

/**
 * Scenario: core CI ran steps the landing gate and the canary never ran (the synthetic engine
 * binaries, the whole guard set), so a head passed every landing and failed on push.
 * Expected behaviour: every `run:` step of the core Test workflow is either run by
 * scripts/land-gate.sh or named below with the reason it only runs in CI. A new CI step with no
 * entry, an entry whose local counterpart is gone from the gate, and an entry for a step CI no
 * longer has all fail.
 */
describe('canary covers the core CI steps', () => {
  const yaml = require('js-yaml') as { load: (text: string) => unknown };

  interface Counterpart {
    ci: RegExp;
    local: RegExp | null;
    why: string;
  }

  const COUNTERPARTS: Counterpart[] = [
    {
      ci: /^cargo nextest run -p veloqrs --features synthetic /,
      local: /nextest run -p veloqrs --features synthetic --no-fail-fast/,
      why: 'engine tests including the synthetic binaries',
    },
    {
      ci: /^cargo test -p veloqrs --features synthetic --doc/,
      local: /cargo test -p veloqrs --features synthetic --doc/,
      why: 'engine doctests',
    },
    {
      ci: /^node scripts\/lint-empty-test-binaries\.js/,
      local: /lint-empty-test-binaries\.js -p veloqrs --features synthetic/,
      why: 'no empty test target',
    },
    {
      ci: /^node scripts\/run-guards\.mjs --set all/,
      local: /run-guards\.mjs --set canary/,
      why: 'every correctness, data and build guard; the style guards run in the sweep',
    },
    { ci: /^cargo fmt /, local: null, why: 'style: runs in the sweep' },
    { ci: /^npm run typecheck/, local: /typecheck\.sh/, why: 'type check' },
    { ci: /^npm test /, local: /land-jest\.sh/, why: 'app Jest suites' },
    { ci: /^npm run test:tooling/, local: /--tooling/, why: 'tooling Jest project' },
    {
      ci: /^bash scripts\/check-no-private-data\.sh/,
      local: null,
      why: 'runs over the pushed history; the lander checks private names at collect',
    },
    {
      ci: /^node scripts\/ci-required\.mjs/,
      local: null,
      why: 'plans and judges the CI jobs themselves',
    },
    {
      ci: /^cargo clippy /,
      local: null,
      why: 'style: runs in the sweep through the guards and lint',
    },
    { ci: /^npm run lint/, local: null, why: 'style: runs in the sweep' },
    {
      ci: /^npm run format:check/,
      local: null,
      why: 'style: the landing formats the batch itself',
    },
    { ci: /^npm run test:map-pages/, local: null, why: 'needs a headless Chromium' },
    { ci: /^cargo test -p veloq-link /, local: null, why: 'link crates, not the app engine' },
    {
      ci: /^node scripts\/check-cli-package\.mjs/,
      local: null,
      why: 'installs the packed command crate, not the app engine',
    },
    { ci: /^if cargo tree -p veloq-import/, local: null, why: 'import crate, not the app engine' },
    {
      ci: /^cargo build --manifest-path .*link_test_engine/,
      local: null,
      why: 'Python package against a maturin venv',
    },
    { ci: /^sudo apt-get /, local: null, why: 'runner setup' },
    { ci: /^npm ci/, local: null, why: 'runner setup' },
    { ci: /^git fetch /, local: null, why: 'tripwire over the remote refs' },
  ];

  function ciCommands(): string[] {
    const workflow = yaml.load(readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8')) as {
      jobs: Record<string, { steps?: { run?: string }[] }>;
    };
    return Object.values(workflow.jobs)
      .flatMap((job) => job.steps ?? [])
      .flatMap((step) => (step.run === undefined ? [] : [step.run.trim().split('\n')[0]]));
  }

  const gate = readFileSync(join(ROOT, 'scripts/land-gate.sh'), 'utf8');

  it('names a counterpart or a reason for every CI step', () => {
    const unnamed = ciCommands().filter((cmd) => !COUNTERPARTS.some((c) => c.ci.test(cmd)));
    expect(unnamed).toEqual([]);
  });

  it('has no entry for a step CI no longer runs', () => {
    const commands = ciCommands();
    const stale = COUNTERPARTS.filter((c) => !commands.some((cmd) => c.ci.test(cmd))).map(
      (c) => c.why
    );
    expect(stale).toEqual([]);
  });

  it('finds each local counterpart in the gate', () => {
    const missing = COUNTERPARTS.filter((c) => c.local && !c.local.test(gate)).map((c) => c.why);
    expect(missing).toEqual([]);
  });
});

/**
 * Scenario: the landing gate's Rust lane checked the engine library alone, so a test that no longer
 * compiled (a renamed variant, a new record field a test initialiser lacks) reached main.
 * Expected behaviour: with a Rust path in the batch the lane compiles the engine's test targets
 * with the synthetic feature, and a test target that fails to compile fails the gate with
 * `--- gate: rust-check failed`.
 */
describe('landing gate Rust lane', () => {
  function gateFixture(): { root: string; calls: string } {
    const { root } = fixture();
    const calls = join(root, 'cargo-calls.txt');
    write(root, 'scripts/run-guards.mjs', '');
    write(root, 'scripts/regenerate-link-files.mjs', '');
    write(root, 'scripts/typecheck.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'scripts/typecheck.sh'), 0o755);
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
    // A cargo whose library check passes and whose test-target compile fails.
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$*" >> ${calls}\ncase " $* " in *" --tests "*) exit 1 ;; esac\nexit 0\n`
    );
    chmodSync(join(root, 'bin/cargo'), 0o755);
    return { root, calls };
  }

  function gate(root: string) {
    return spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
        VELOQ_LAND_PATHS: 'modules/veloqrs/rust/veloqrs/src/lib.rs',
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
  }

  it('compiles the engine test targets with the synthetic feature', () => {
    const { root, calls } = gateFixture();
    gate(root);
    const runs = readFileSync(calls, 'utf8').trim().split('\n');
    expect(
      runs.some(
        (l) => /^check\b/.test(l) && l.includes('--tests') && l.includes('--features synthetic')
      )
    ).toBe(true);
  });

  it('fails the gate when a test target does not compile', () => {
    const { root } = gateFixture();
    const result = gate(root);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-check failed');
  });
});

/**
 * Scenario: a batch adds a link method, so the regeneration step rewrites the method table, and
 * the docs facts hold the method count read from that table.
 * Expected behaviour: the facts are rewritten after the method table, so the committed count
 * matches the regenerated table.
 */
describe('link file regeneration refreshes the docs facts', () => {
  it('runs the facts writer after the method table is regenerated', () => {
    const root = mkdtempSync(join(tmpdir(), 'regenerate-facts-'));
    roots.push(root);
    cpSync(
      join(ROOT, 'scripts/regenerate-link-files.mjs'),
      join(root, 'scripts/regenerate-link-files.mjs'),
      { recursive: true }
    );
    cpSync(join(ROOT, 'scripts/lib'), join(root, 'scripts/lib'), { recursive: true });
    for (const dir of [
      'web/connect',
      'python/veloq/src/veloq',
      'site/static/api',
      'modules/veloqrs/rust/veloqrs/examples/link',
    ]) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    const marker = join(root, 'facts-written.txt');
    write(root, 'scripts/generate-link-schema.mjs', '');
    write(root, 'scripts/build-api-reference.mjs', '');
    // cargo prints a table with three methods and npm does nothing. npx accepts only the facts
    // writer, and only once the table holds the three methods.
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\ncase "$*" in *link_methods_json*) echo '{"methods":[1,2,3]}' ;; *) echo '{}' ;; esac\n`
    );
    write(root, 'bin/npm', '#!/bin/sh\nexit 0\n');
    write(
      root,
      'bin/npx',
      `#!/bin/sh\n[ "$*" = "tsx scripts/docs-facts.ts" ] || exit 2\ngrep -q '\\[1,2,3\\]' web/connect/methods.json || exit 3\ntouch ${marker}\n`
    );
    for (const tool of ['cargo', 'npm', 'npx']) chmodSync(join(root, 'bin', tool), 0o755);
    const run = spawnSync('node', ['scripts/regenerate-link-files.mjs'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    expect(existsSync(marker)).toBe(true);
  });
});
