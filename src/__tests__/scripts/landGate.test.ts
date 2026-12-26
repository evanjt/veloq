import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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

function fixture(extra: Record<string, string> = {}): { root: string; pidFile: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-bound-'));
  roots.push(root);
  const pidFile = join(root, 'child.pid');
  mkdirSync(join(root, 'scripts'));
  for (const name of [
    'land-gate.sh',
    'bounded-step.sh',
    'gate-tracematch.sh',
    'gate-lane-env.sh',
    'gate-lane-time.sh',
    'gate-oom.sh',
    // The gate reads the Jest zones from these for a landing that touches the app and in the canary.
    'ci-required.mjs',
    'ci-areas.mjs',
    'judge-against-main.mjs',
  ]) {
    cpSync(join(ROOT, 'scripts', name), join(root, 'scripts', name));
  }
  mkdirSync(join(root, 'scripts/lib'));
  for (const name of [
    'judge-against-main.js',
    'generated-files.txt',
    'generator-inputs.mjs',
    'indexedSources.mjs',
    'contract-paths.regex',
  ]) {
    cpSync(join(ROOT, 'scripts/lib', name), join(root, 'scripts/lib', name));
  }
  write(
    root,
    'scripts/provision-job-tree.sh',
    `#!/bin/sh\nif [ "$1" = --stale ]; then exit 0; fi\nsleep 600 &\necho $! > ${pidFile}\nwait\n`
  );
  chmodSync(join(root, 'scripts/provision-job-tree.sh'), 0o755);
  write(root, 'scripts/typecheck.sh', '#!/bin/sh\nexit 0\n');
  chmodSync(join(root, 'scripts/typecheck.sh'), 0o755);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  for (const [path, text] of Object.entries(extra)) write(root, path, text);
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
  mkdirSync(join(root, 'scripts/lib'));
  for (const name of ['generator-inputs.mjs', 'indexedSources.mjs', 'contract-paths.regex']) {
    cpSync(join(ROOT, 'scripts/lib', name), join(root, 'scripts/lib', name));
  }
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
      write(root, 'scripts/gate-lane-summary.mjs', '');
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
      mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
      write(root, 'bin/cargo', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'bin/cargo'), 0o755);
      const started = Date.now();
      const run = spawnSync('sh', ['scripts/land-gate.sh'], {
        cwd: root,
        env: {
          ...gitFreeEnv(),
          PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
          VELOQ_STEP_TIMEOUT: '2',
        },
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

  /**
   * Scenario: two builds each add a migration and each rewrite the fresh-install schema golden from
   * its own base, so the one landing second replays a golden stamped one migration short.
   * Expected behaviour: a landing whose paths include a migration file plans the regeneration step,
   * which rewrites the golden over the batch; a landing of an unrelated app file plans none.
   */
  describe('land gate regenerates the fresh schema golden when a migration is added', () => {
    function steps(paths: string): string {
      const { root } = fixture();
      const result = spawnSync('sh', ['scripts/land-gate.sh', '--list-steps'], {
        cwd: root,
        env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_LAND_PATHS: paths },
        encoding: 'utf8',
        timeout: 30_000,
      });
      expect(result.status).toBe(0);
      return result.stdout;
    }

    it('plans the regeneration for a new migration file', () => {
      expect(
        steps('modules/veloqrs/rust/veloqrs/src/migrations/m20261230_010203_add_notes.sql')
      ).toContain('regenerate-link-files');
    });

    it('plans none for an unrelated file', () => {
      expect(steps('site/readme.txt')).toBe('');
    });

    it('lists the golden among the generated files and marks it regenerated', () => {
      const listed = readFileSync(join(ROOT, 'scripts/lib/generated-files.txt'), 'utf8');
      const golden = 'modules/veloqrs/rust/veloqrs/tests/fixtures/schema/fresh.txt';
      expect(listed.split('\n')).toContain(golden);
      expect(readFileSync(join(ROOT, '.gitattributes'), 'utf8')).toContain(
        `${golden} merge=regenerated`
      );
    });
  });
});

interface Lockfile {
  packages: Record<string, { version: string }>;
}

const LOCKFILE: Lockfile = {
  packages: {
    'node_modules/left-pad': { version: '1.3.0' },
    'node_modules/prettier': { version: '3.5.0' },
    'node_modules/uniffi-bindgen-react-native': { version: '0.31.0-6' },
  },
};

function lockfileText(edit: (lock: Lockfile) => void): string {
  const lock = JSON.parse(JSON.stringify(LOCKFILE)) as Lockfile;
  edit(lock);
  return `${JSON.stringify(lock, null, 2)}\n`;
}

describe('land gate plans the regeneration for every generator input', () => {
  /**
   * Scenario: a landing changes an input the link-file generators read, and no file the gate
   * already watched moves: the Rust lockfile, the bindings' own settings, or the generator's entry
   * in the npm lockfile. The head then carries bindings from the old generator or settings.
   * Expected behaviour: each of those changes plans the regeneration. An npm lockfile change that
   * moves no generator entry, such as an unrelated package, plans none.
   */
  function steps(paths: string, edits: Record<string, string> = {}): string {
    const { root } = fixture({ 'package-lock.json': lockfileText(() => {}) });
    for (const [path, text] of Object.entries(edits)) write(root, path, text);
    const result = spawnSync('sh', ['scripts/land-gate.sh', '--list-steps'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_LAND_PATHS: paths },
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status).toBe(0);
    return result.stdout;
  }

  it.each([
    ['the Rust lockfile', 'modules/veloqrs/rust/Cargo.lock'],
    ['the bindings settings', 'modules/veloqrs/rust/veloqrs/uniffi.toml'],
  ])('plans the regeneration for a change to %s alone', (_label, path) => {
    expect(steps(path)).toContain('regenerate-link-files');
  });

  it.each([
    ['the bindings generator entry', 'uniffi-bindgen-react-native', '0.31.0-7'],
    ['the formatter entry', 'prettier', '3.5.1'],
  ])('plans the regeneration for a change to %s alone', (_label, name, version) => {
    const edits = {
      'package-lock.json': lockfileText((lock) => {
        lock.packages[`node_modules/${name}`].version = version;
      }),
    };
    expect(steps('package-lock.json', edits)).toContain('regenerate-link-files');
  });

  it('plans none for an npm lockfile change that moves no generator entry', () => {
    const edits = {
      'package-lock.json': lockfileText((lock) => {
        lock.packages['node_modules/left-pad'].version = '1.3.1';
      }),
    };
    expect(steps('package-lock.json', edits)).toBe('');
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
 * status; the summary prints each lane's seconds and the loads, judges no wall time, and names a
 * lane with no record.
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
    lanes: string[],
    peakLoad?: string
  ): { status: number | null; output: string } {
    const logs = dir();
    for (const [name, text] of Object.entries(times))
      writeFileSync(join(logs, `${name}.time`), text);
    const peak = peakLoad === undefined ? [] : ['--peak-load', peakLoad];
    const script = join(ROOT, 'scripts/gate-lane-summary.mjs');
    const run = spawnSync('node', [script, ...peak, logs, load, ...lanes], {
      encoding: 'utf8',
      env: gitFreeEnv(),
    });
    return { status: run.status, output: `${run.stdout}${run.stderr}` };
  }

  it('passes a canary whose lanes run longer than any former wall ceiling', () => {
    const run = summary({ types: '900 100\n', 'jest-UTC': '1200 100\n' }, '10', [
      'types',
      'jest-UTC',
    ]);
    expect(run.status).toBe(0);
    expect(run.output).toContain('jest-UTC');
    expect(run.output).toContain('wall 1200.0s  cpu 100.0s');
    expect(run.output).not.toMatch(/over|budget/);
  });

  it('passes a lane longer than the former gate ceiling, with no verdict printed', () => {
    const run = summary({ types: '600 100\n' }, '10', ['types']);
    expect(run.status).toBe(0);
    expect(run.output).toContain('wall 600.0s  cpu 100.0s');
    expect(run.output).not.toMatch(/over|unjudged|missing/);
  });

  it('prints the table at a starting load and a peak load of any height', () => {
    const run = summary({ types: '9000 9000\n' }, '40', ['types'], '160');
    expect(run.status).toBe(0);
    expect(run.output).toContain('types');
    expect(run.output).toContain('start load 40.0, peak load 160.0');
  });

  it('prints each lane seconds and the total', () => {
    const run = summary({ types: '100 200\n', 'jest-UTC': '50 60\n' }, '5', ['types', 'jest-UTC']);
    expect(run.status).toBe(0);
    expect(run.output).toContain('wall 100.0s  cpu 200.0s');
    expect(run.output).toContain('total wall 100.0s, cpu 260.0s');
  });

  it('names a lane with no time record and still passes', () => {
    const run = summary({ types: '100 200\n' }, '5', ['types', 'rust-tests']);
    expect(run.status).toBe(0);
    expect(run.output).toContain('rust-tests: no time recorded');
  });
});

/**
 * Scenario: the canary ran no commit guard and no rustfmt, so a head failing either reached the
 * remote CI as its first judge.
 * Expected behaviour: the canary and the plain gate both list a `guards` lane, and a failing
 * commit guard fails the canary with `--- gate: guards failed`.
 */

describe('landing gate lanes', () => {
  function lanes(
    root: string,
    paths: string,
    args: string[] = [],
    extraEnv: Record<string, string> = {}
  ): string[] {
    return spawnSync('sh', ['scripts/land-gate.sh', ...args, '--list-lanes'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_LAND_PATHS: paths, ...extraEnv },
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

  it.each([
    'modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchLink.kt',
    'modules/veloq-usb-watch/android/build.gradle',
  ])('plans the USB watch JVM tests when a landing changes %s', (path) => {
    const { root } = fixture();
    expect(lanes(root, path)).toContain('usb-watch-jvm');
  });

  it.each([
    'modules/veloq-watch/android/src/main/java/com/veloq/watch/Link.kt',
    'modules/veloq-usb-watch-extras/index.ts',
    'src/a.ts',
    'modules/veloqrs/rust/veloqrs/src/lib.rs',
  ])('plans no USB watch JVM tests for a landing that changes only %s', (path) => {
    const { root } = fixture();
    expect(lanes(root, path)).not.toContain('usb-watch-jvm');
  });

  it('plans no USB watch JVM tests in the canary, which waits on no Gradle build', () => {
    const { root } = fixture();
    expect(lanes(root, 'modules/veloq-usb-watch/index.ts', ['--canary'])).not.toContain(
      'usb-watch-jvm'
    );
  });

  it('plans the locale suites lane when a landing changes a locale bundle', () => {
    const { root } = fixture();
    expect(lanes(root, 'src/i18n/locales/fr.json')).toContain('locale-suites');
  });

  it('plans one Jest lane, in the first zone, when a landing changes app source', () => {
    const { root } = fixture();
    write(
      root,
      'scripts/ci-required.mjs',
      "export const ZONES = ['Pacific/Kiritimati', 'America/Los_Angeles'];\n"
    );
    const planned = lanes(root, 'src/a.ts');
    expect(planned).toContain('jest-Pacific/Kiritimati');
    expect(planned).not.toContain('jest-America/Los_Angeles');
    expect(planned).not.toContain('locale-suites');
  });

  it.each(['src/__tests__/a.test.ts', 'config/jest.config.js', 'package.json'])(
    'plans the Jest lane when a landing changes %s',
    (path) => {
      const { root } = fixture();
      write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
      expect(lanes(root, path)).toContain('jest-UTC');
    }
  );

  it('plans no Jest lane for a landing that changes only Rust', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    const planned = lanes(root, 'modules/veloqrs/rust/veloqrs/src/lib.rs');
    expect(planned.filter((lane) => lane.startsWith('jest-'))).toEqual([]);
    expect(planned).not.toContain('locale-suites');
  });

  it.each([
    'modules/veloqrs/rust/veloqrs/src/settings.rs',
    'web/connect/methods.json',
    'widget/ios/Widget.swift',
    'push/ios/Service.swift',
    'watch/garmin/source/App.mc',
    'modules/veloq-recording-notification/android/src/main/java/VeloqRecordingNotificationModule.kt',
    'modules/veloq-widget/ios/VeloqImportTask.swift',
    'oauth-proxy/src/webhook.ts',
    'app.config.js',
  ])('plans the contract suites lane when a landing changes only %s', (path) => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    const planned = lanes(root, path);
    expect(planned).toContain('contract-suites');
    expect(planned.filter((lane) => lane.startsWith('jest-'))).toEqual([]);
  });

  it('plans no contract suites lane for app source alone, nor in the canary', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    expect(lanes(root, 'src/a.ts')).not.toContain('contract-suites');
    expect(lanes(root, 'web/connect/a.json', ['--canary'])).not.toContain('contract-suites');
  });

  it.each(['modules/veloqrs/rust/Cargo.lock', 'modules/veloqrs/rust/veloqrs/Cargo.toml'])(
    'plans the Apple crypto check when a landing changes %s',
    (path) => {
      const { root } = fixture();
      expect(lanes(root, path)).toContain('apple-crypto');
      expect(lanes(root, 'modules/veloqrs/rust/veloqrs/src/lib.rs')).not.toContain('apple-crypto');
    }
  );

  it('plans no locale suites lane when the landing changes no locale', () => {
    const { root } = fixture();
    expect(lanes(root, 'src/a.ts')).not.toContain('locale-suites');
  });

  it('plans no locale suites lane in the canary, which runs every core suite', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    const canary = lanes(root, 'src/i18n/locales/fr.json', ['--canary']);
    expect(canary).toContain('jest-UTC');
    expect(canary).not.toContain('locale-suites');
  });

  it.each([
    'modules/veloqrs/rust/veloqrs/src/lib.rs',
    'modules/veloqrs/rust/veloq-unseal/src/lib.rs',
    'Cargo.lock',
    'web/connect/methods.json',
  ])('plans the crates lane in the canary when a landing changes %s', (path) => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    expect(lanes(root, path, ['--canary'])).toContain('rust-crates');
    expect(lanes(root, path)).not.toContain('rust-crates');
  });

  it('plans no crates lane in the canary for app source alone', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    expect(lanes(root, 'src/a.ts', ['--canary'])).not.toContain('rust-crates');
  });

  it('plans the tracematch tests in the canary only when its pin moves', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    expect(lanes(root, 'modules/veloqrs/rust/tracematch', ['--canary'])).toContain(
      'tracematch-tests'
    );
    expect(lanes(root, 'modules/veloqrs/rust/veloqrs/src/lib.rs', ['--canary'])).not.toContain(
      'tracematch-tests'
    );
  });

  describe('with VELOQ_GATE_LANES=fast', () => {
    const fast = { VELOQ_GATE_LANES: 'fast' };
    const rustPath = 'modules/veloqrs/rust/veloqrs/src/lib.rs';

    it('plans types, guards, the cargo build and the migration lane for a Rust landing, and no Jest lane', () => {
      const { root } = fixture();
      write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
      const planned = lanes(root, `src/a.ts\n${rustPath}`, [], fast).filter(Boolean);
      expect(planned).toEqual(['types', 'guards', 'rust-check', 'rust-migration-tests']);
    });

    it('plans types and guards only for an app-only landing', () => {
      const { root } = fixture();
      write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
      expect(lanes(root, 'src/a.ts', [], fast).filter(Boolean)).toEqual(['types', 'guards']);
    });

    it('plans no locale suites lane for a locale-only landing', () => {
      const { root } = fixture();
      expect(lanes(root, 'src/i18n/locales/fr.json', [], fast).filter(Boolean)).toEqual([
        'types',
        'guards',
      ]);
    });

    it('leaves the canary unchanged', () => {
      const { root } = fixture();
      write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
      const canary = lanes(root, rustPath, ['--canary'], fast);
      expect(canary).toContain('jest-UTC');
      expect(canary).toContain('rust-tests');
      expect(canary).not.toContain('rust-migration-tests');
    });

    it('leaves the gate unchanged for any other value', () => {
      const { root } = fixture();
      write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
      const planned = lanes(root, `src/a.ts\n${rustPath}`, [], { VELOQ_GATE_LANES: 'all' });
      expect(planned).toContain('jest-UTC');
      expect(planned).toContain('rust-core-tests');
    });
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

  it('runs the guards eight at once in the canary', () => {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(
      root,
      'scripts/run-guards.mjs',
      "import { writeFileSync } from 'node:fs';\nwriteFileSync('guard-width.txt', process.env.GUARD_WORKERS ?? '');\n"
    );
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    run(root, ['--canary']);
    expect(readFileSync(join(root, 'guard-width.txt'), 'utf8')).toBe('8');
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
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(root, 'scripts/land-jest.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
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

  /**
   * Scenario: a batch gate judges a landing that stales a link file. The regeneration rewrites that
   * file in the tree, and a batch gate has staged nothing, so a guard that reads the index before
   * the commit sees the stale copy.
   * Expected behaviour: the guards judge the regenerated file, and the index is left as it was.
   */
  it('shows the guards the regenerated link files in a batch gate', () => {
    const { root } = fixture();
    const reader = 'scripts/lib/indexedSources.mjs';
    cpSync(join(ROOT, reader), join(root, reader));
    for (const path of readFileSync(join(ROOT, 'scripts/lib/generated-files.txt'), 'utf8')
      .split('\n')
      .filter(Boolean)) {
      write(root, path, 'stale\n');
    }
    runGit(['add', 'web'], root);
    runGit(['commit', '-q', '-m', 'Change the method table'], root);
    write(
      root,
      'scripts/regenerate-link-files.mjs',
      [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync('web/connect/schema.d.ts', 'fresh\\n');",
        '',
      ].join('\n')
    );
    write(
      root,
      'scripts/run-guards.mjs',
      `import { trackedText } from './lib/indexedSources.mjs';
process.exit(trackedText(process.cwd(), 'web/connect/schema.d.ts') === 'fresh\\n' ? 0 : 1);
`
    );
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'scripts/land-jest.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);

    const batch = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: process.env.PATH ?? '',
        VELOQ_LAND_PATHS: 'web/connect/methods.json',
      },
      encoding: 'utf8',
      timeout: 60_000,
    });

    expect(`${batch.stdout}${batch.stderr}`).not.toContain('--- gate: guards failed');
    expect(batch.status).toBe(0);
    const staged = spawnSync('git', ['diff', '--cached', '--name-only'], {
      cwd: root,
      env: gitFreeEnv(),
      encoding: 'utf8',
    });
    expect(staged.stdout).toBe('');
  });
});

/**
 * Scenario: a landing's guards fail at once while the type check is still running, and the gate
 * waited for every lane before it reported.
 * Expected behaviour: the gate stops the lanes still running when one fails, names them as not
 * judged and ends their processes; the canary still waits for every lane; every landing prints each
 * lane's seconds; a lane the OOM killer ended still exits 75.
 */
describe('landing gate stops at its first failing lane', () => {
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function setup(opts: { guards: string; types: string; canary?: boolean }) {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(root, 'scripts/run-guards.mjs', opts.guards);
    write(root, 'scripts/typecheck.sh', `#!/bin/sh\n${opts.types}\n`);
    chmodSync(join(root, 'scripts/typecheck.sh'), 0o755);
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    return root;
  }

  function run(root: string, args: string[]) {
    const result = spawnSync('sh', ['scripts/land-gate.sh', ...args], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  const guardsAfterTypesStart = `import { existsSync } from 'node:fs';
while (!existsSync('types.pid')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
console.log('guard: forbidden thing');
process.exit(1);
`;

  it('ends the lanes still running when one fails, and names them as not judged', () => {
    const root = setup({
      guards: guardsAfterTypesStart,
      types: 'sleep 600 &\necho $! > types.pid\nwait',
    });
    const started = Date.now();
    const result = run(root, []);
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(result.status).toBe(1);
    expect(result.output).toContain('--- gate: guards failed');
    expect(result.output).toMatch(/gate: types not judged/);
    expect(result.output).not.toContain('--- gate: types failed');
    const pid = Number(readFileSync(join(root, 'types.pid'), 'utf8'));
    expect(survives(pid)).toBe(false);
  });

  it('waits for every lane in the canary and prints both verdicts', () => {
    const root = setup({
      guards: "console.log('guard: forbidden thing'); process.exit(1);\n",
      types: 'sleep 1\necho type error\nexit 1',
    });
    const result = run(root, ['--canary']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('--- gate: guards failed');
    expect(result.output).toContain('--- gate: types failed');
    expect(result.output).not.toContain('not judged');
  });

  it('prints each planned lane its wall seconds when the gate passes', () => {
    const root = setup({ guards: '', types: 'exit 0' });
    const result = run(root, []);
    expect(result.status).toBe(0);
    expect(result.output).toMatch(/gate: lane types \d+ s/);
    expect(result.output).toMatch(/gate: lane guards \d+ s/);
  });

  it('prints the seconds ahead of the failing blocks', () => {
    const root = setup({
      guards: "console.log('guard: forbidden thing'); process.exit(1);\n",
      types: 'exit 0',
    });
    const result = run(root, []);
    expect(result.output.indexOf('gate: lane')).toBeGreaterThanOrEqual(0);
    expect(result.output.indexOf('gate: lane')).toBeLessThan(
      result.output.indexOf('--- gate: guards failed')
    );
  });

  it('still exits 75 when a lane reads as an out-of-memory kill', () => {
    const root = setup({
      guards: '',
      types: 'echo "FATAL ERROR: JavaScript heap out of memory"\nexit 1',
    });
    const result = run(root, []);
    expect(result.status).toBe(75);
    expect(result.output).toContain('--- gate: types failed');
  });

  /**
   * A stand-in link-file regeneration that kills the lane it runs in before the lane writes its
   * status. The step runs under `timeout`, which runs this process: the lane's inner shell is two
   * parents up and the lane itself three.
   */
  const LANE_KILLED_BEFORE_STATUS = `import { execFileSync } from 'node:child_process';
// inherits-git-env: deliberate, the gate under test hands this script a git-free environment, and ps reads no git.
const parentOf = (pid) =>
  Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim());
let lane = process.pid;
for (let depth = 0; depth < 3; depth += 1) lane = parentOf(lane);
process.kill(lane, 'SIGKILL');
`;

  /**
   * Scenario: the link-file regeneration lane is killed before it writes its status, as the
   * out-of-memory killer ends a lane. The lanes waiting on the regeneration, and the gate waiting on
   * every lane, poll for status files that never come, so the gate hangs with no step to time out.
   * Expected behaviour: a lane whose process is gone with no status counts as failed, the lanes
   * waiting on it end, and the gate exits non-zero within seconds with a line naming the lane.
   */
  it('fails the gate promptly when a lane is killed before it writes its status', () => {
    const root = setup({ guards: '', types: 'exit 0' });
    write(root, 'scripts/regenerate-link-files.mjs', LANE_KILLED_BEFORE_STATUS);
    const started = performance.now();
    const result = run(root, []);
    expect(performance.now() - started).toBeLessThan(25_000);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain('--- gate: regenerate-link-files failed');
    expect(result.output).toContain('lane regenerate-link-files died without a status');
  });
});

describe('the gate Jest lane', () => {
  function jestFixture(jestBody: string, paths: string) {
    const { root } = fixture();
    write(
      root,
      'scripts/ci-required.mjs',
      "export const ZONES = ['Pacific/Kiritimati', 'America/Los_Angeles'];\n"
    );
    write(root, 'scripts/run-guards.mjs', '');
    write(root, 'scripts/gate-lane-summary.mjs', '');
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/land-jest.sh', `#!/bin/sh\n${jestBody}\n`);
    chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    const result = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_LAND_PATHS: paths },
      encoding: 'utf8',
      timeout: 60_000,
    });
    return { root, status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it('exits 1 and names the lane when the suites fail', () => {
    const { status, output } = jestFixture('echo "FAIL a suite"\nexit 1', 'src/a.ts');
    expect(status).toBe(1);
    expect(output).toContain('--- gate: jest-Pacific/Kiritimati failed');
  });

  it('runs the suites once, in the first zone, with every suite of the projects', () => {
    const { root, status } = jestFixture('echo "$TZ $*" >> jest-calls.txt', 'src/a.ts');
    expect(status).toBe(0);
    expect(readFileSync(join(root, 'jest-calls.txt'), 'utf8').trim()).toBe(
      'Pacific/Kiritimati --all'
    );
  });

  /**
   * Scenario: a landing touches engine source and app source, so the link files regenerate while
   * the Jest lane runs, and the suites read what the regeneration writes.
   * Expected behaviour: the Jest lane starts only after the regeneration has exited 0, and a
   * regeneration that exits non-zero fails the gate under its own name.
   */
  const MIXED_PATHS = 'src/a.ts web/connect/methods.json';

  function regenerateFixture(regenerate: string, stubs: Record<string, string> = {}) {
    const { root } = fixture();
    const stubDir = join(root, 'stub-bin');
    for (const [name, body] of Object.entries(stubs)) {
      write(root, `stub-bin/${name}`, `#!/bin/sh\n${body}\n`);
      chmodSync(join(stubDir, name), 0o755);
    }
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(root, 'scripts/run-guards.mjs', '');
    write(root, 'scripts/gate-lane-summary.mjs', '');
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/typecheck.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'scripts/typecheck.sh'), 0o755);
    write(root, 'scripts/regenerate-link-files.mjs', regenerate);
    write(
      root,
      'scripts/land-jest.sh',
      '#!/bin/sh\nif [ -f regenerated ]; then echo after >> order.txt; else echo before >> order.txt; fi\n'
    );
    chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    const result = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: `${stubDir}:${process.env.PATH ?? ''}`,
        VELOQ_LAND_PATHS: MIXED_PATHS,
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    return { root, status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  /**
   * Scenario: `ps` cannot answer while the machine is loaded (it fails to fork or to read the
   * process table), and the regeneration is still working.
   * Expected behaviour: the waiting lane does not call the regeneration dead on the strength of
   * an empty `ps`; the gate passes once the regeneration exits 0.
   */
  it('does not call a running regeneration dead when ps gives no answer', () => {
    const { root, status, output } = regenerateFixture(
      `import { writeFileSync } from 'node:fs';
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
writeFileSync('regenerated', '');
`,
      { ps: 'exit 1' }
    );
    expect(output).not.toContain('died without a status');
    expect(status).toBe(0);
    const order = readFileSync(join(root, 'order.txt'), 'utf8').trim().split('\n');
    expect(new Set(order)).toEqual(new Set(['after']));
  });

  /**
   * Scenario: the regeneration's lane is ended by SIGTERM (a session ends, the gate is stopped).
   * Expected behaviour: the lane writes a status on the way out, so the gate names a failure and
   * never reports a lane that died without one.
   */
  it('records a status for a lane ended by a signal', () => {
    const { output, status } = regenerateFixture(`import { execFileSync } from 'node:child_process';
// inherits-git-env: deliberate, the gate under test hands this script a git-free environment, and ps reads no git.
const parentOf = (pid) =>
  Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' }).trim());
let lane = process.pid;
for (let depth = 0; depth < 3; depth += 1) lane = parentOf(lane);
process.kill(lane, 'SIGTERM');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
`);
    expect(status).not.toBe(0);
    expect(output).toContain('--- gate: regenerate-link-files failed');
    expect(output).not.toContain('died without a status');
  });

  it('starts the Jest lane only after a slow regeneration has exited', () => {
    const { root, status } = regenerateFixture(
      `import { writeFileSync } from 'node:fs';
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
writeFileSync('regenerated', '');
`
    );
    expect(status).toBe(0);
    const order = readFileSync(join(root, 'order.txt'), 'utf8').trim().split('\n');
    expect(new Set(order)).toEqual(new Set(['after']));
  });

  it('fails the gate under the regeneration name when it exits non-zero, and runs no Jest', () => {
    const { root, status, output } = regenerateFixture('process.exit(3);\n');
    expect(status).toBe(1);
    expect(output).toContain('--- gate: regenerate-link-files failed');
    expect(existsSync(join(root, 'order.txt'))).toBe(false);
  });

  /**
   * Scenario: a batch adds a migration, so the regeneration rewrites the fresh schema golden while
   * the engine lanes build, and the migration tests read that golden when they run.
   * Expected behaviour: no engine test run starts before the regeneration has exited 0, while the
   * doctests and the build still start at once.
   */
  it.each([
    ['the core engine lane', {}],
    ['the fast gate migration lane', { VELOQ_GATE_LANES: 'fast' }],
  ] as [string, Record<string, string>][])(
    'starts no engine test run of %s before the regeneration has exited',
    (_name, extraEnv) => {
      const { root } = fixture();
      write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
      write(root, 'scripts/run-guards.mjs', '');
      write(root, 'scripts/gate-lane-summary.mjs', '');
      cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
      write(root, 'scripts/typecheck.sh', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'scripts/typecheck.sh'), 0o755);
      write(root, 'scripts/land-jest.sh', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
      write(
        root,
        'scripts/regenerate-link-files.mjs',
        `import { writeFileSync } from 'node:fs';
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
writeFileSync('regenerated', '');
`
      );
      write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
      mkdirSync(join(root, 'modules/veloqrs/rust'), { recursive: true });
      // A run is a nextest call that is not a build only. `regenerated` is looked for in the gate's
      // directory, which is where the regeneration writes it.
      write(
        root,
        'bin/cargo',
        `#!/bin/sh\ncase " $* " in *" nextest "*" -p veloqrs "*) case " $* " in *" --no-run "*) echo build >> ${root}/runs.txt ;; *) if [ -f ${root}/regenerated ]; then echo after >> ${root}/runs.txt; else echo before >> ${root}/runs.txt; fi ;; esac ;; esac\nexit 0\n`
      );
      chmodSync(join(root, 'bin/cargo'), 0o755);
      const result = spawnSync('sh', ['scripts/land-gate.sh'], {
        cwd: root,
        env: {
          ...gitFreeEnv(),
          PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
          VELOQ_LAND_PATHS: 'modules/veloqrs/rust/veloqrs/src/lib.rs web/connect/methods.json',
          ...extraEnv,
        },
        encoding: 'utf8',
        timeout: 60_000,
      });
      expect(`${result.stdout}${result.stderr}`).not.toContain('--- gate: regenerate-link-files');
      const runs = readFileSync(join(root, 'runs.txt'), 'utf8').trim().split('\n');
      expect(runs).toContain('after');
      expect(runs).not.toContain('before');
    }
  );

  it('runs no Jest suite for a Rust-only landing', () => {
    const { root } = jestFixture(
      'echo ran >> jest-calls.txt',
      'modules/veloqrs/rust/veloqrs/src/lib.rs'
    );
    expect(existsSync(join(root, 'jest-calls.txt'))).toBe(false);
  });
});

/**
 * Scenario: the canary started every zone's core Jest suites at once, two runs at full width side
 * by side, which the machine's memory could not hold, so the OOM killer ended them.
 * Expected behaviour: each zone starts after the one before it has ended, and the other lanes of
 * the canary still run beside them.
 */
describe('canary Jest zones run one after another', () => {
  function fixtureWithZones(): { root: string; log: string } {
    const { root } = fixture();
    const log = join(root, 'jest-log.txt');
    write(
      root,
      'scripts/ci-required.mjs',
      "export const ZONES = ['Pacific/Kiritimati', 'America/Los_Angeles'];\n"
    );
    cpSync(join(ROOT, 'scripts/gate-lane-time.sh'), join(root, 'scripts/gate-lane-time.sh'));
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'scripts/run-guards.mjs', '');
    write(
      root,
      'scripts/land-jest.sh',
      `#!/bin/sh\necho "start $TZ" >> ${log}\nsleep 1\necho "end $TZ" >> ${log}\n`
    );
    chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    return { root, log };
  }

  it('starts the second zone only after the first zone has ended', () => {
    const { root, log } = fixtureWithZones();
    spawnSync('sh', ['scripts/land-gate.sh', '--canary'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      'start Pacific/Kiritimati',
      'end Pacific/Kiritimati',
      'start America/Los_Angeles',
      'end America/Los_Angeles',
    ]);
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

  it('fails the canary when a test in veloq-unseal fails and the engine tests pass', () => {
    const { root } = fixtureWithCargo();
    write(
      root,
      'bin/cargo',
      '#!/bin/sh\ncase " $* " in *" -p veloq-unseal "*) exit 1 ;; esac\nexit 0\n'
    );
    const result = spawnSync('sh', ['scripts/land-gate.sh', '--canary'], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
        VELOQ_LAND_PATHS: 'modules/veloqrs/rust/veloq-unseal/src/lib.rs',
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-crates failed');
  });

  it('runs the relay tests of veloq-link and the tests of veloq-python in the crates lane', () => {
    const { root, calls } = fixtureWithCargo();
    write(root, 'bin/cargo', `#!/bin/sh\necho "$*" >> ${calls}\nexit 0\n`);
    // The other lanes of a green canary run these scripts, which the fixture does not carry.
    for (const script of ['land-jest.sh', 'gate-cargo-audit.sh', 'canary-goldens.sh']) {
      write(root, `scripts/${script}`, '#!/bin/sh\nexit 0\n');
      chmodSync(join(root, `scripts/${script}`), 0o755);
    }
    write(root, 'scripts/lint-empty-test-binaries.js', '');
    const result = spawnSync('sh', ['scripts/land-gate.sh', '--canary'], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: `${join(root, 'bin')}:${process.env.PATH ?? ''}`,
        VELOQ_LAND_PATHS: 'modules/veloqrs/rust/veloq-unseal/src/lib.rs',
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status).toBe(0);
    const runs = readFileSync(calls, 'utf8').trim().split('\n');
    const link = runs.find((line) => line.includes('-p veloq-link '));
    expect(link).toMatch(/--features [^ ]*\brelay\b/);
    expect(runs.some((line) => line.includes('-p veloq-python'))).toBe(true);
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

  it('judges the pin on a first run when the data is there, and records it', () => {
    const { root, stamp, calls, corpus } = goldenFixture();
    setPin(root, PIN_A);
    const run = lane(root, corpus);
    expect(run.status).toBe(0);
    expect(called(calls)).toContain('--test geolife_bitwise');
    expect(called(calls)).toContain('--test full_corpus_bitwise');
    expect(readFileSync(stamp, 'utf8').trim()).toBe(PIN_A);
  });

  it('reports a first run unjudged when the data is missing, and records nothing', () => {
    const { root, stamp, calls, corpus } = goldenFixture();
    setPin(root, PIN_A);
    const run = lane(root, corpus, { TRACEMATCH_CORPUS: join(root, 'absent') });
    expect(run.status).toBe(0);
    expect(run.output).toContain('unjudged');
    expect(run.output).toContain('full_corpus_bitwise');
    expect(called(calls)).toContain('--test geolife_bitwise');
    expect(existsSync(stamp)).toBe(false);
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

  it('fails, names the golden and leaves the stamp when the pin moved and its data is missing', () => {
    const { root, stamp, corpus } = goldenFixture();
    setPin(root, PIN_A);
    writeFileSync(stamp, `${PIN_A}\n`);
    setPin(root, PIN_B);
    const run = lane(root, corpus, { LAB_GEOLIFE_DIR: join(root, 'absent') });
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('skipped geolife_bitwise: LAB_GEOLIFE_DIR is unset or missing');
    expect(run.output).toContain('not judged: geolife_bitwise');
    expect(readFileSync(stamp, 'utf8').trim()).toBe(PIN_A);
  });

  it('passes a golden named as knowingly unjudged on this host, and still leaves the stamp', () => {
    const { root, stamp, calls, corpus } = goldenFixture();
    setPin(root, PIN_A);
    writeFileSync(stamp, `${PIN_A}\n`);
    setPin(root, PIN_B);
    const run = lane(root, corpus, {
      TRACEMATCH_CORPUS: join(root, 'absent'),
      VELOQ_GOLDEN_UNJUDGED: 'full_corpus_bitwise',
    });
    expect(run.status).toBe(0);
    expect(called(calls)).toContain('--test geolife_bitwise');
    expect(run.output).toContain('not judged: full_corpus_bitwise');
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
    write(root, 'scripts/land-jest.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'scripts/land-jest.sh'), 0o755);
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

  it('compiles the engine test targets and the generator examples with the synthetic feature', () => {
    const { root, calls } = gateFixture();
    gate(root);
    const runs = readFileSync(calls, 'utf8').trim().split('\n');
    expect(
      runs.some(
        (l) =>
          /^build\b/.test(l) &&
          l.includes('--tests') &&
          l.includes('--examples') &&
          l.includes('--features synthetic')
      )
    ).toBe(true);
  });

  /**
   * Scenario: a Rust landing compiled the engine for `cargo check` and again for the generator
   * examples, and the regeneration ran to its end before any lane started.
   * Expected behaviour: the engine is compiled by one `cargo build` that the generator examples
   * reuse, and the regeneration runs while that lane runs.
   */
  it('compiles the engine once and regenerates while the Rust lane runs', () => {
    const { root, calls } = gateFixture();
    const times = join(root, 'times.txt');
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$*" >> ${calls}\necho "cargo-start $(date +%s%3N)" >> ${times}\nsleep 2\necho "cargo-end $(date +%s%3N)" >> ${times}\nexit 0\n`
    );
    chmodSync(join(root, 'bin/cargo'), 0o755);
    write(
      root,
      'scripts/regenerate-link-files.mjs',
      `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(times)}, 'regen-start ' + Date.now() + '\\n');
await new Promise((resolve) => setTimeout(resolve, 1000));
appendFileSync(${JSON.stringify(times)}, 'regen-end ' + Date.now() + '\\n');
`
    );

    const result = gate(root);

    expect(`${result.stdout}${result.stderr}`).not.toContain('failed');
    expect(result.status).toBe(0);
    const stamp = (label: string): number =>
      Number(
        readFileSync(times, 'utf8')
          .split('\n')
          .find((l) => l.startsWith(`${label} `))
          ?.split(' ')[1]
      );
    expect(stamp('regen-end')).toBeGreaterThan(stamp('cargo-start'));
    expect(stamp('regen-start')).toBeLessThan(stamp('cargo-end'));
    const runs = readFileSync(calls, 'utf8').trim().split('\n');
    expect(runs.filter((l) => /^check\b/.test(l))).toEqual([]);
  });

  /**
   * Scenario: a landing that changed stored data passed the gate with an engine test failing, and
   * the failure surfaced only in the canary after main had moved.
   * Expected behaviour: with a Rust path in the batch the gate runs the core engine tests with
   * nextest, a failing test fails the gate with `--- gate: rust-core-tests failed`, and a batch
   * with no Rust path plans no such lane.
   */
  it('runs the core engine tests with nextest on the synthetic feature', () => {
    const { root, calls } = gateFixture();
    write(root, 'bin/cargo', `#!/bin/sh\necho "$*" >> ${calls}\nexit 0\n`);
    gate(root);
    const runs = readFileSync(calls, 'utf8').trim().split('\n');
    const nextest = runs.filter((l) => /^nextest run\b/.test(l) && !l.includes('--no-run'));
    expect(nextest).toHaveLength(1);
    expect(nextest[0]).toContain('--features synthetic');
    expect(nextest[0]).not.toContain('vault');
  });

  it('fails the gate when a core engine test fails', () => {
    const { root, calls } = gateFixture();
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$*" >> ${calls}\ncase " $* " in *" nextest "*) echo "FAIL the heron test"; exit 1 ;; esac\nexit 0\n`
    );
    const result = gate(root);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-core-tests failed');
    expect(`${result.stdout}${result.stderr}`).toContain('FAIL the heron test');
  });

  it('plans no engine test lane when the batch has no Rust path', () => {
    const { root, calls } = gateFixture();
    const result = spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes'], {
      cwd: root,
      env: { ...gitFreeEnv(), VELOQ_LAND_PATHS: 'scripts/b.mjs' },
      encoding: 'utf8',
    });
    expect(result.stdout).not.toContain('rust-core-tests');
    expect(existsSync(calls)).toBe(false);
  });

  it('fails the gate when a test target does not compile', () => {
    const { root } = gateFixture();
    const result = gate(root);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-check failed');
  });

  /**
   * Scenario: the engine's device-only code (the Android and iOS logging setup) was removed from
   * a landing that passed every host lane, so no device target compiled it and main could not
   * build for a handset.
   * Expected behaviour: with a Rust path in the batch the gate checks the library for an Android
   * target through `cargo ndk`, and a device check that fails fails the gate with
   * `--- gate: rust-device-check failed`.
   */
  it('checks the library for an Android target through cargo ndk', () => {
    const { root, calls } = gateFixture();
    write(root, 'bin/cargo', `#!/bin/sh\necho "$*" >> ${calls}\nexit 0\n`);
    gate(root);
    const runs = readFileSync(calls, 'utf8').trim().split('\n');
    expect(runs).toContain('ndk -t x86_64 check -p veloqrs --lib');
  });

  it('fails the gate when the Android-target check does not compile', () => {
    const { root, calls } = gateFixture();
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(
      root,
      'bin/cargo',
      `#!/bin/sh\necho "$*" >> ${calls}\ncase " $* " in *" ndk "*) echo "error[E0425]: cannot find function"; exit 1 ;; esac\nexit 0\n`
    );
    const result = gate(root);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('--- gate: rust-device-check failed');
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
    write(root, 'scripts/add-method-fields.mjs', '');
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

describe('land-again gates a sent-back build alone before queueing it', () => {
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  // Scenario: the stand-in lander records each call. Its `rebase` adds the worktree the script
  // names, holding two commits, with a stand-in gate that records the environment it ran under.
  // Expected behaviour: `land` is called only after a passing gate, and the worktree is removed.
  function again(
    gateExit: number,
    rebaseExit = 0
  ): { status: number | null; calls: string[]; gate: string[]; parent: string; base: string } {
    const top = mkdtempSync(join(tmpdir(), 'land-again-'));
    roots.push(top);
    const repo = join(top, 'repo');
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    cpSync(join(ROOT, 'scripts/land-again.sh'), join(repo, 'scripts/land-again.sh'));
    runGit(['init', '-q', '-b', 'main'], repo);
    const calls = join(top, 'calls.log');
    const gateLog = join(top, 'gate.log');
    const parentFile = join(top, 'parent.txt');
    write(
      top,
      'bin/lander',
      [
        '#!/bin/sh',
        `echo "$*" >> ${calls}`,
        'if [ "$1" = rebase ]; then',
        `  [ ${rebaseExit} -eq 0 ] || exit ${rebaseExit}`,
        '  dir=$4',
        '  mkdir -p "$dir/scripts" && cd "$dir" && git init -q -b main',
        '  git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m head',
        `  git rev-parse HEAD > ${parentFile}`,
        '  git -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m build',
        `  printf '#!/bin/sh\\necho "$VELOQ_JOB_GATE $VELOQ_LAND_BASE" >> ${gateLog}\\nexit ${gateExit}\\n' > scripts/land-gate.sh`,
        '  chmod +x scripts/land-gate.sh',
        'fi',
        '',
      ].join('\n')
    );
    chmodSync(join(top, 'bin/lander'), 0o755);
    const run = spawnSync('sh', ['scripts/land-again.sh', 'X1'], {
      cwd: repo,
      env: {
        ...gitFreeEnv(),
        PATH: process.env.PATH ?? '',
        VELOQ_LANDER: join(top, 'bin/lander'),
      },
      encoding: 'utf8',
    });
    const read = (file: string): string[] =>
      existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
    const leftover = readdirSync(top).filter((name) => name.startsWith('.land-again-'));
    expect(leftover).toEqual([]);
    return {
      status: run.status,
      calls: read(calls).map((line) => line.split(' ')[0]),
      gate: read(gateLog),
      parent: read(parentFile)[0] ?? '',
      base: (read(gateLog)[0] ?? '').split(' ')[1] ?? '',
    };
  }

  it('queues the build once, after a passing gate run on the head it was carried onto', () => {
    const run = again(0);
    expect(run.status).toBe(0);
    expect(run.calls).toEqual(['rebase', 'land']);
    expect(run.gate).toEqual([`1 ${run.parent}`]);
  });

  it('queues nothing when the gate fails', () => {
    const run = again(1);
    expect(run.status).toBe(1);
    expect(run.calls).toEqual(['rebase']);
    expect(run.gate).toHaveLength(1);
  });

  it('passes an out-of-memory gate exit through and queues nothing', () => {
    const run = again(75);
    expect(run.status).toBe(75);
    expect(run.calls).toEqual(['rebase']);
  });

  it('refuses to run without a lander command', () => {
    const top = mkdtempSync(join(tmpdir(), 'land-again-'));
    roots.push(top);
    const run = spawnSync('sh', [join(ROOT, 'scripts/land-again.sh'), 'X1'], {
      cwd: top,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(2);
  });

  it('stops before the gate when the rebase leaves a conflict', () => {
    const run = again(0, 1);
    expect(run.status).toBe(1);
    expect(run.calls).toEqual(['rebase']);
    expect(run.gate).toEqual([]);
  });
});

describe('land gate runs in a systemd scope with a CPU weight', () => {
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function weightedRepo(guardsExit: number): string {
    const { root } = fixture();
    write(root, 'scripts/ci-required.mjs', "export const ZONES = ['UTC'];\n");
    write(root, 'scripts/run-guards.mjs', `process.exit(${guardsExit});\n`);
    write(root, 'scripts/gate-lane-summary.mjs', '');
    write(root, 'scripts/format-landing.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'scripts/format-landing.sh'), 0o755);
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    return root;
  }

  /**
   * A `systemd-run` stand-in on its own PATH entry. It records each call's arguments. In `run` mode
   * it strips the scope options and runs the command, as a scope does; in `fail` mode it exits 1,
   * as a machine with no user manager does.
   */
  function systemdRun(mode: 'run' | 'fail'): { bin: string; log: string } {
    const top = mkdtempSync(join(tmpdir(), 'systemd-run-stand-in-'));
    roots.push(top);
    const log = join(top, 'systemd-run.log');
    const body =
      mode === 'fail'
        ? 'exit 1'
        : [
            'while [ $# -gt 0 ]; do',
            '  case $1 in',
            '    --user | --quiet | --scope) shift ;;',
            '    -p) shift 2 ;;',
            '    *) break ;;',
            '  esac',
            'done',
            'exec "$@"',
          ].join('\n');
    write(top, 'bin/systemd-run', `#!/bin/sh\necho "$*" >> ${log}\n${body}\n`);
    chmodSync(join(top, 'bin/systemd-run'), 0o755);
    return { bin: join(top, 'bin'), log };
  }

  function gateRun(
    root: string,
    stand: { bin: string },
    env: Record<string, string> = {},
    args: string[] = []
  ) {
    return spawnSync('sh', ['scripts/land-gate.sh', ...args], {
      cwd: root,
      env: {
        ...gitFreeEnv(),
        PATH: `${stand.bin}:${process.env.PATH ?? ''}`,
        VELOQ_LAND_BASE: 'main',
        VELOQ_LAND_PATHS: 'notes.txt',
        VELOQ_JOB_GATE: '',
        VELOQ_GATE_CPU_WEIGHT: '',
        VELOQ_GATE_WEIGHTED: '',
        ...env,
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
  }

  function calls(log: string): string[] {
    return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  }

  it('runs a landing gate in one weighted scope, and the scope makes no second call', () => {
    const root = weightedRepo(0);
    const stand = systemdRun('run');
    const run = gateRun(root, stand);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('gate: lane types');
    const weighted = calls(stand.log).filter((line) => line.includes('CPUWeight='));
    expect(weighted).toHaveLength(1);
    expect(weighted[0]).toContain('--scope');
    expect(weighted[0]).toContain('CPUWeight=10000');
  });

  it('takes its weight from VELOQ_GATE_CPU_WEIGHT when it is set', () => {
    const root = weightedRepo(0);
    const stand = systemdRun('run');
    gateRun(root, stand, { VELOQ_GATE_CPU_WEIGHT: '10000' });
    expect(calls(stand.log).some((line) => line.includes('CPUWeight=10000'))).toBe(true);
  });

  it('passes a failing lane status out through the scope', () => {
    const root = weightedRepo(1);
    const run = gateRun(root, systemdRun('run'));
    expect(run.status).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain('--- gate: guards failed');
  });

  it('runs unweighted, with one line saying so, when the probe fails', () => {
    const root = weightedRepo(0);
    const stand = systemdRun('fail');
    const run = gateRun(root, stand);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('gate: lane types');
    expect(`${run.stdout}${run.stderr}`).toContain('runs unweighted');
    expect(calls(stand.log).some((line) => line.includes('CPUWeight='))).toBe(false);
  });

  it('makes no call for a job gate run, so the job keeps its own weight', () => {
    const root = weightedRepo(0);
    const stand = systemdRun('run');
    const run = gateRun(root, stand, { VELOQ_JOB_GATE: '1' });
    expect(run.status).toBe(0);
    expect(calls(stand.log)).toEqual([]);
  });

  it.each([['--list-lanes'], ['--list-bounds'], ['--list-steps'], ['--canary', '--list-lanes']])(
    'makes no call for %s, which prints and exits',
    (...args) => {
      const root = weightedRepo(0);
      const stand = systemdRun('run');
      const run = gateRun(root, stand, {}, args);
      expect(run.status).toBe(0);
      expect(calls(stand.log)).toEqual([]);
    }
  );
});

/**
 * Scenario: a job on a machine with no Connect IQ SDK changes the watch code and lands it with a
 * compile error or a failing test, and nothing says the watch code was never built.
 *
 * Expected behaviour: a landing that touches watch/garmin/ plans a `watch-fields` lane, in the gate
 * and the canary. With no SDK the lane passes and prints that the watch code was not judged. With
 * the SDK it compiles the lift field's release build for fenix7pro, then runs `field.sh test` on
 * it, and fails when either fails. The release build is the one a test build cannot stand in for:
 * a test helper an untagged function calls is only in the test build.
 */
describe('landing gate watch-fields lane', () => {
  function planned(paths: string, args: string[] = []): string[] {
    const { root } = fixture();
    return spawnSync('sh', ['scripts/land-gate.sh', ...args, '--list-lanes'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', VELOQ_LAND_PATHS: paths },
      encoding: 'utf8',
      timeout: 60_000,
    }).stdout.split('\n');
  }

  it('plans the lane when a landing changes the lift field source', () => {
    expect(planned('watch/garmin/source/Lift.mc')).toContain('watch-fields');
  });

  it('plans the lane in the canary too', () => {
    expect(planned('watch/garmin/source/Face.mc', ['--canary'])).toContain('watch-fields');
  });

  it('plans no lane for a landing that leaves the watch code alone', () => {
    expect(planned('src/a.ts')).not.toContain('watch-fields');
  });

  function check(withSdk: boolean, fieldExit: number, args: string[] = [], releaseExit = 0) {
    const root = mkdtempSync(join(tmpdir(), 'watch-fields-'));
    roots.push(root);
    mkdirSync(join(root, 'scripts'));
    cpSync(
      join(ROOT, 'scripts/watch-fields-check.sh'),
      join(root, 'scripts/watch-fields-check.sh')
    );
    mkdirSync(join(root, 'home'));
    // The release compile and the test run exit on their own codes, so a test can fail one only.
    write(
      root,
      'watch/garmin/field.sh',
      `#!/bin/sh\necho "field $*" >> "${root}/calls"\n` +
        `case "$1" in release) exit ${releaseExit} ;; *) exit ${fieldExit} ;; esac\n`
    );
    if (withSdk) {
      write(root, 'home/.Garmin/ConnectIQ/current-sdk.cfg', `${root}/sdk\n`);
      write(root, 'home/.Garmin/developer_key.der', 'key');
      write(root, 'sdk/bin/monkeyc', '#!/bin/sh\n');
      chmodSync(join(root, 'sdk/bin/monkeyc'), 0o755);
    }
    const run = spawnSync('sh', [join(root, 'scripts/watch-fields-check.sh'), ...args], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '', HOME: join(root, 'home') },
      encoding: 'utf8',
    });
    const calls = existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8') : '';
    return { code: run.status, out: `${run.stdout}${run.stderr}`, calls };
  }

  it('passes and says the watch code was not judged when there is no SDK', () => {
    const run = check(false, 1);
    expect(run.code).toBe(0);
    expect(run.out).toContain('the watch code was not judged');
    expect(run.calls).toBe('');
  });

  it('fails with no SDK when the run is required', () => {
    const run = check(false, 0, ['--require']);
    expect(run.code).not.toBe(0);
    expect(run.out).toContain('the watch code was not judged');
  });

  it('compiles the release build, then tests the lift field on fenix7pro, when the SDK is there', () => {
    const run = check(true, 0);
    expect(run.code).toBe(0);
    expect(run.calls).toBe('field release fenix7pro\nfield test fenix7pro\n');
  });

  it('fails when the release build does not compile, though the tests pass', () => {
    const run = check(true, 0, [], 1);
    expect(run.code).not.toBe(0);
    expect(run.out).toContain("the lift field's release build for fenix7pro does not compile");
    expect(run.calls).toContain('field test fenix7pro');
  });

  it('fails when the field test fails', () => {
    const run = check(true, 1);
    expect(run.code).not.toBe(0);
    expect(run.calls.split('\n').filter(Boolean)).toEqual([
      'field release fenix7pro',
      'field test fenix7pro',
    ]);
  });
});

/**
 * Scenario: the gate samples the load in a background loop that inherits the gate's output. A caller
 * reading the gate's output to its end then waits for the loop's last sleep, up to the sampling
 * interval, after the gate itself has exited.
 * Expected behaviour: the sampler holds no output of the gate open, so a run that reaches the lane
 * table returns as soon as the gate exits.
 */

describe('land gate load sampler', () => {
  it('does not hold the gate output open after the gate exits', () => {
    const { root } = fixture();
    cpSync(
      join(ROOT, 'scripts/gate-lane-summary.mjs'),
      join(root, 'scripts/gate-lane-summary.mjs')
    );
    cpSync(join(ROOT, 'scripts/ci-required.mjs'), join(root, 'scripts/ci-required.mjs'));
    write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n');
    write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n');
    chmodSync(join(root, 'node_modules/.bin/tsc'), 0o755);
    const started = Date.now();
    const run = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: { ...gitFreeEnv(), PATH: process.env.PATH ?? '' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    const output = `${run.stdout}${run.stderr}`;
    expect(output).toContain('peak load');
    expect(Date.now() - started).toBeLessThan(4_000);
  });
});
