import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';
import { execFileSync, fork, spawnSync as spawnSyncGuardRunTrap } from 'child_process';
import fsGuardRunTrap, * as fs from 'fs';
import osGuardRunTrap, * as os from 'os';
import pathGuardRunTrap, * as path from 'path';

const ROOT = resolve(__dirname, '../../..');

type Guard = { name: string; kind: string; cmd: string[]; catches: string };

const RUNNER = join(ROOT, 'scripts/run-guards.mjs');

function runner(...args: string[]): { status: number; output: string } {
  return runnerIn(ROOT, ...args);
}

function runnerIn(cwd: string, ...args: string[]): { status: number; output: string } {
  const r = spawnSync('node', [RUNNER, ...args], { cwd, encoding: 'utf8', env: gitFreeEnv() });
  return { status: r.status ?? -1, output: `${r.stdout}${r.stderr}` };
}

const GUARDS = JSON.parse(runner('--set', 'all', '--json').output) as Guard[];

const scripts = (
  JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  }
).scripts;

/** Guards that keep an npm script because something outside the registry runs it by name. */
const NAMED_ALIASES = [
  'check:connect-page-local',
  'lint:expo-location-altitude',
  'lint:engine-surface',
];

/** Each guard-shaped script the runner does not run, mapped to the files that call it. */
const NOT_GATES: Record<string, string[]> = {
  'check-native-tree.mjs': [
    'package.json',
    'scripts/android-gradle.sh',
    'scripts/bundle-android.mjs',
    'scripts/serve-tree-js.sh',
    'scripts/setup-native-worktree.mjs',
  ],
  'check-toolchain.mjs': [
    'scripts/android-gradle.sh',
    'scripts/run-ios.sh',
    'scripts/setup-native-worktree.mjs',
  ],
  'check-xcode-version.mjs': ['.github/workflows/build-ios.yml'],
  'lint-android-bundle.mjs': [
    'package.json',
    'scripts/bundle-android.mjs',
    'scripts/install-apk.sh',
  ],
  'lint-native-record-shapes.mjs': ['package.json'],
  'check-app-crashes.mjs': [
    '.github/actions/maestro-report/action.yml',
    '.github/workflows/e2e.yml',
  ],
  'check-rust-coverage.mjs': ['.github/workflows/rust-coverage.yml'],
  'check-rust-coverage-tests.mjs': ['.github/workflows/rust-coverage.yml'],
  'check-main-gates.mjs': ['.github/workflows/python-release.yml', '.github/workflows/release.yml'],
  'lint-empty-test-binaries.js': ['.github/workflows/test.yml'],
  'check-rust-fmt.ts': ['package.json'],
  'check-rust-tests.ts': ['package.json'],
  'check-commit-index.sh': ['.husky/pre-commit', '.husky/pre-merge-commit'],
  'check-merge-format.sh': ['scripts/commit-gates.sh'],
  'check-merge-message.sh': ['.husky/commit-msg'],
  'check-ios-project.mjs': ['.github/workflows/build-ios.yml'],
  'check-retired-history.sh': [
    '.husky/pre-commit',
    '.husky/pre-merge-commit',
    'scripts/land-branch.sh',
  ],
  'check-staged-lint.sh': ['scripts/commit-gates.sh'],
  'check-staged-tree.sh': ['.husky/pre-commit'],
  'check-submodule-pin-pushed.sh': ['.husky/pre-push'],
  'lint-suite-counts.mjs': ['scripts/daily-main.sh'],
};

const GUARD_SCRIPT = /^(lint|check)-.*\.(mjs|js|ts|sh)$/;

function unaccounted(
  files: string[],
  guards: Guard[],
  npmScripts: Record<string, string>,
  notGates: Record<string, string[]>
): string[] {
  const registered = guards.flatMap((g) => g.cmd).filter((part) => part.startsWith('scripts/'));
  const viaNpm = guards.filter((g) => g.cmd[0] === 'npm').map((g) => npmScripts[g.name] ?? '');
  return files
    .filter((f) => GUARD_SCRIPT.test(f))
    .filter((f) => !registered.includes(`scripts/${f}`))
    .filter((f) => !viaNpm.some((cmd) => cmd.includes(`scripts/${f}`)))
    .filter((f) => !(f in notGates));
}

function cleanRepo(dir: string): string {
  const root = join(dir, 'repo');
  mkdirSync(root);
  writeFileSync(join(root, 'tracked.txt'), 'base\n');
  initFixtureRepo(root);
  return root;
}

const RUNNER_DEFAULT_BOUND_SECONDS = 120;

const dirs: string[] = [];

const children: number[] = [];

function survives(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const state = ps.stdout.trim();
  return state !== '' && !state.startsWith('Z');
}

type Stub = { name: string; body: string; bound: number };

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

const roots: string[] = [];

function fixture(): { root: string; guards: string } {
  const base = mkdtempSync(join(tmpdir(), 'guards-unstaged-'));
  roots.push(base);
  const root = join(base, 'repo');
  mkdirSync(root);
  writeFileSync(join(root, 'tracked.txt'), 'base\n');
  initFixtureRepo(root);
  const guards = join(base, 'guards.json');
  writeFileSync(
    guards,
    JSON.stringify([
      { name: 'fixture:ok', kind: 'correctness', cmd: ['true'], catches: 'a stand-in guard' },
    ])
  );
  return { root, guards };
}

function run(root: string, guards: string, set: string) {
  const r = spawnSync(process.execPath, [RUNNER, '--set', set, '--guards', guards], {
    cwd: root,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

const REPO = path.resolve(__dirname, '../../..');

const LITERALS = path.join(REPO, 'scripts/lint-style-literals.mjs');

const OWNERS = path.join(REPO, 'scripts/check-style-owners.mjs');

function treeWith(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-style-owners-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return root;
}

function runStyleOwnerGuards(script: string, args: string[]) {
  try {
    const stdout = execFileSync('node', [script, ...args], { encoding: 'utf8', env: gitFreeEnv() });
    return { status: 0, output: stdout };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, output: `${e.stdout}${e.stderr}` };
  }
}

function lintClass(root: string, className: string, baseline: object = {}) {
  const baselineFile = path.join(root, 'baseline.json');
  const geometryFile = path.join(root, 'geometry.json');
  fs.writeFileSync(baselineFile, JSON.stringify(baseline));
  fs.writeFileSync(geometryFile, '{}');
  return runStyleOwnerGuards(LITERALS, [
    '--class',
    className,
    '--root',
    root,
    '--baseline',
    baselineFile,
    '--geometry',
    geometryFile,
  ]);
}

const COMPONENT = 'src/features/garden/PlotCard.tsx';

function ownerTree(component: string, overrides: Record<string, string> = {}) {
  const real = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf8');
  return treeWith({
    'src/theme/index.ts': real('src/theme/index.ts'),
    'scripts/run-guards.mjs': real('scripts/run-guards.mjs'),
    'eslint.config.js': real('eslint.config.js'),
    [COMPONENT]: component,
    ...overrides,
  });
}

const PLAIN = `const s = StyleSheet.create({
  plot: { flexDirection: 'row', padding: spacing.sm, color: colors.text, zIndex: layers.raised },
});
export const A = () => <View style={{ width: 4, opacity: opacity.dim }} />;
`;

function run_(root: string) {
  return runStyleOwnerGuards(OWNERS, ['--root', root]);
}

const MODULE = 'modules/veloqrs';

const SOURCE = `${MODULE}/rust/src/lib.rs`;

const BINDING = `${MODULE}/src/generated/sample.ts`;

const GENERATOR = `${MODULE}/generate.cjs`;

const ORIGINAL = '/// Clear the cache.\n#[uniffi::export]\npub fn clear_cache() {}\n';

const CHANGED = ORIGINAL.replace('Clear the cache.', 'Clear all cached entries.');

function put(root: string, file: string, contents: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), contents);
}

function fixtureBindingsFreshGuard(): string {
  const root = mkdtempSync(join(tmpdir(), 'bindings-fresh-'));
  roots.push(root);
  put(root, SOURCE, ORIGINAL);
  put(root, BINDING, ORIGINAL);
  put(root, `${MODULE}/cpp/generated/sample.hpp`, 'void clear_cache();\n');
  const scripts = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
  put(
    root,
    'package.json',
    JSON.stringify({ scripts: { 'ffi:generate': scripts['ffi:generate'] } })
  );
  put(
    root,
    `${MODULE}/package.json`,
    JSON.stringify({ scripts: { generate: 'node generate.cjs' } })
  );
  put(
    root,
    GENERATOR,
    `const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('../..');
const output = process.argv[process.argv.indexOf('--out-dir') + 1];
fs.writeFileSync(path.join(root, 'output.path'), output);
fs.mkdirSync(path.join(output, 'src/generated'), { recursive: true });
fs.mkdirSync(path.join(output, 'cpp/generated'), { recursive: true });
fs.writeFileSync(path.join(output, 'src/generated/sample.ts'), fs.readFileSync(path.join(root, '${SOURCE}')));
fs.writeFileSync(path.join(output, 'cpp/generated/sample.hpp'), 'void clear_cache();\\n');
`
  );
  initFixtureRepo(root);
  return root;
}

function runGuard(root: string): { status: number | null; output: string } {
  const listing = spawnSync(process.execPath, [RUNNER, '--set', 'all', '--json'], {
    cwd: root,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  const guards = (JSON.parse(listing.stdout) as { name: string; cmd: string[] }[])
    .filter((guard) => guard.name === 'check:bindings-fresh')
    .map((guard) => ({
      ...guard,
      cmd: guard.cmd.map((arg) => (arg.startsWith('scripts/') ? join(ROOT, arg) : arg)),
    }));
  const guardsFile = `${root}.guards.json`;
  roots.push(guardsFile);
  writeFileSync(guardsFile, JSON.stringify(guards));
  const run = spawnSync(
    process.execPath,
    [RUNNER, '--only', 'check:bindings-fresh', '--guards', guardsFile],
    {
      cwd: root,
      encoding: 'utf8',
      env: gitFreeEnv(),
    }
  );
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

const repo = pathGuardRunTrap.join(__dirname, '../../..');

const script = (name: string) => pathGuardRunTrap.join(repo, 'scripts', name);

describe('runGuards', () => {
  vaultDescribe('runGuards', () => {
    /**
     * Scenario: 39 guards ran one after another behind their own `npm run`, 22 s of
     * every commit, and several could no longer say what they protected.
     * Expected behaviour: one runner holds every guard with the regression it
     * catches, runs them together, fails when any fails, and stays in step with the
     * package.json script of the same name.
     */

    /** Guard-shaped scripts that are run somewhere other than the runner, and where. */

    /** Every script shaped like a guard, whatever it is written in. */

    /**
     * The guard scripts in `files` that the runner does not run, no npm script it
     * runs through reaches, and NOT_GATES does not account for.
     */

    describe('every guard', () => {
      it.each(GUARDS.map((g) => [g.name, g] as const))('%s names what it catches', (_name, g) => {
        expect(['correctness', 'data', 'style', 'environment', 'build']).toContain(g.kind);
        expect(g.catches.trim().length).toBeGreaterThan(20);
      });

      it('has a unique name', () => {
        const names = GUARDS.map((g) => g.name);
        expect(new Set(names).size).toBe(names.length);
      });

      it('keeps an npm alias only for a guard a hook, workflow or script calls by name', () => {
        const aliased = GUARDS.map((g) => g.name).filter((name) => name in scripts);
        expect(aliased.sort()).toEqual([...NAMED_ALIASES].sort());
      });

      it.each(NAMED_ALIASES)('%s runs what the registry runs', (name) => {
        const command = GUARDS.find((g) => g.name === name)?.cmd.join(' ');
        expect(scripts[name]).toBe(command);
      });

      it('covers every guard script under scripts/, or says where it runs instead', () => {
        expect(unaccounted(readdirSync(join(ROOT, 'scripts')), GUARDS, scripts, NOT_GATES)).toEqual(
          []
        );
      });

      it('holds no per-area ceiling on engine exports, which would refuse a new feature', () => {
        const commands = GUARDS.map((g) => g.cmd.join(' ')).join('\n');
        expect(commands).not.toContain('--check-areas');
        expect(commands).not.toContain('lint-ratchet-growth');
        expect(existsSync(join(ROOT, 'scripts/ffi-area-ceilings.json'))).toBe(false);
      });

      it('names a script NOT_GATES lists only while the script exists', () => {
        const present = new Set(readdirSync(join(ROOT, 'scripts')));
        expect(Object.keys(NOT_GATES).filter((f) => !present.has(f))).toEqual([]);
      });

      it('lists for each NOT_GATES script only callers that exist and name it', () => {
        const unfounded = Object.entries(NOT_GATES).flatMap(([script, callers]) =>
          callers
            .filter(
              (caller) =>
                !existsSync(join(ROOT, caller)) ||
                !readFileSync(join(ROOT, caller), 'utf8').includes(script)
            )
            .map((caller) => `${script} <- ${caller}`)
        );
        expect(unfounded).toEqual([]);
      });

      it('lists at least one caller for each NOT_GATES script, so none is an orphan', () => {
        expect(Object.keys(NOT_GATES).filter((script) => NOT_GATES[script].length === 0)).toEqual(
          []
        );
      });
    });

    describe('the coverage check', () => {
      const registered: Guard = {
        name: 'lint:known',
        kind: 'style',
        cmd: ['node', 'scripts/lint-known.mjs'],
        catches: 'a stand-in guard for the coverage check',
      };

      it.each(['lint-foo.mjs', 'lint-foo.js', 'check-foo.ts', 'check-foo.sh'])(
        'refuses a guard script wired nowhere: %s',
        (file) => {
          expect(unaccounted(['lint-known.mjs', file, 'README.md'], [registered], {}, {})).toEqual([
            file,
          ]);
        }
      );

      it('passes one reached through the npm script a guard runs', () => {
        const viaNpm: Guard = { ...registered, name: 'lint:npm', cmd: ['npm', 'run', 'lint:npm'] };

        expect(
          unaccounted(
            ['check-foo.ts'],
            [viaNpm],
            { 'lint:npm': 'npx tsx scripts/check-foo.ts' },
            {}
          )
        ).toEqual([]);
      });

      it('passes one NOT_GATES says runs somewhere else', () => {
        expect(
          unaccounted(['check-foo.sh'], [], {}, { 'check-foo.sh': ['.husky/pre-commit'] })
        ).toEqual([]);
      });

      it('leaves alone a script that is not shaped like a guard', () => {
        expect(unaccounted(['merge-gates.sh', 'lint-foo.json'], [], {}, {})).toEqual([]);
      });
    });

    /** A clean repository, since `--set all` refuses a tree holding unstaged work. */

    describe('the runner', () => {
      const guard = (name: string, script: string): Guard => ({
        name,
        kind: 'correctness',
        cmd: ['sh', '-c', script],
        catches: 'a stand-in failure for the runner test',
      });

      function withGuards(guards: Guard[]): { status: number; output: string } {
        const dir = mkdtempSync(join(tmpdir(), 'run-guards-'));
        try {
          const file = join(dir, 'guards.json');
          writeFileSync(file, JSON.stringify(guards));
          return runnerIn(cleanRepo(dir), '--set', 'all', '--guards', file);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }

      it('passes when every guard passes', () => {
        const { status, output } = withGuards([guard('a', 'exit 0'), guard('b', 'exit 0')]);
        expect(status).toBe(0);
        expect(output).toContain('2 all guards passed');
      });

      it('fails when any guard fails, names it and prints its output', () => {
        const { status, output } = withGuards([
          guard('passes', 'exit 0'),
          guard('fails', 'echo broke; exit 3'),
          guard('also', 'exit 0'),
        ]);
        expect(status).toBe(1);
        expect(output).toContain('--- fails failed');
        expect(output).toContain('broke');
        expect(output).not.toContain('--- passes failed');
        expect(output).toContain('1 of 3 all guards failed');
      });

      it('runs data guards in the commit and all sets', () => {
        const data: Guard = { ...guard('data', 'exit 1'), kind: 'data' };
        const dir = mkdtempSync(join(tmpdir(), 'run-guards-'));
        try {
          const dataOnly = join(dir, 'data.json');
          writeFileSync(dataOnly, JSON.stringify([data]));
          expect(runner('--set', 'commit', '--guards', dataOnly).status).toBe(1);
          expect(runnerIn(cleanRepo(dir), '--set', 'all', '--guards', dataOnly).status).toBe(1);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      });

      it.each(['style', 'environment', 'build'])(
        'runs %s guards in the all set but not at commit',
        (kind) => {
          const deferred: Guard = { ...guard('deferred', 'exit 1'), kind };
          const dir = mkdtempSync(join(tmpdir(), 'run-guards-'));
          try {
            const file = join(dir, 'guards.json');
            writeFileSync(file, JSON.stringify([guard('correct', 'exit 0'), deferred]));
            expect(runner('--set', 'commit', '--guards', file).status).toBe(0);
            expect(runnerIn(cleanRepo(dir), '--set', 'all', '--guards', file).status).toBe(1);
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        }
      );

      it.each(['everything', 'land', 'landing', 'data'])('refuses the set %s', (set) => {
        const { status, output } = runner('--set', set, '--list');
        expect(status).toBe(2);
        expect(output).toContain(`unknown set "${set}"`);
      });

      it('lists no guard with a paths field', () => {
        const listing = spawnSync(process.execPath, [RUNNER, '--set', 'all', '--json'], {
          cwd: ROOT,
          encoding: 'utf8',
          env: gitFreeEnv(),
        });
        const withPaths = (JSON.parse(listing.stdout) as { name: string; paths?: string[] }[])
          .filter((g) => 'paths' in g)
          .map((g) => g.name);
        expect(withPaths).toEqual([]);
      });
    });
  });

  describe('runGuardsBound', () => {
    /**
     * Scenario: a guard's process freezes before its script starts, with no CPU and no output, and
     * the runner waits on it with no time limit, so every landing behind the gate waits with it.
     * Expected behaviour: a guard that passes its bound is killed with every child it started, and is
     * retried once. A guard that freezes on both runs is reported as a timeout naming the guard and
     * its bound, and is not a rule failure. A guard that freezes once and then passes leaves the
     * runner green. A guard that fails its rule is not retried.
     */

    // The bound a guard without its own `bound` runs under, `DEFAULT_BOUND` in the runner.

    afterEach(() => {
      for (const pid of children.splice(0)) {
        if (survives(pid)) process.kill(pid, 'SIGKILL');
      }
    });

    afterAll(() => {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    });

    /** True while the process exists and is not a zombie. */

    /** Writes each stub as a shell script and returns the guard list the runner reads with --guards. */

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
  });

  vaultDescribe('runGuardsUnstaged', () => {
    /**
     * Scenario: the whole-tree guards read the index, so a build left unstaged is
     * judged as its base and passes.
     * Expected behaviour: `--set all` refuses an unstaged edit or an untracked file
     * and names it. The same changes staged reach the guards, and the hook sets
     * judge the index without refusing.
     */

    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    describe('--set all with work the index does not hold', () => {
      it('refuses an unstaged edit and names the path', () => {
        const { root, guards } = fixture();
        writeFileSync(join(root, 'tracked.txt'), 'edited\n');

        const result = run(root, guards, 'all');

        expect(result.status).toBe(1);
        expect(result.output).toContain('tracked.txt');
        expect(result.output).toContain('git add');
      });

      it('refuses an untracked file', () => {
        const { root, guards } = fixture();
        writeFileSync(join(root, 'new.txt'), 'new\n');

        const result = run(root, guards, 'all');

        expect(result.status).toBe(1);
        expect(result.output).toContain('new.txt');
      });

      it('passes the same changes through once staged', () => {
        const { root, guards } = fixture();
        writeFileSync(join(root, 'tracked.txt'), 'edited\n');
        writeFileSync(join(root, 'new.txt'), 'new\n');
        runGit(['add', 'tracked.txt', 'new.txt'], root);

        expect(run(root, guards, 'all').status).toBe(0);
      });

      it('passes a clean tree', () => {
        const { root, guards } = fixture();

        expect(run(root, guards, 'all').status).toBe(0);
      });
    });

    describe('the hook sets', () => {
      it.each(['commit'])('judge the index in %s without refusing the disk', (set) => {
        const { root, guards } = fixture();
        writeFileSync(join(root, 'tracked.txt'), 'edited\n');
        writeFileSync(join(root, 'new.txt'), 'new\n');

        expect(run(root, guards, set).status).toBe(0);
      });
    });
  });

  vaultDescribe('styleOwnerGuards', () => {
    /**
     * Scenario: the style guards were added one class at a time, so weight, line
     * height, border width, stroke width, icon size, opacity, layer and motion
     * were written by hand at hundreds of sites with no owner and no guard, and
     * nothing noticed a class that had neither.
     *
     * Expected behaviour: each class is a ratchet that refuses a new literal and
     * names the file, a weight of 500 or 800 is refused even inside the theme, and the
     * completeness check fails on a style key that no class places, on a class
     * whose guard is not run and on an owner the theme does not export.
     */

    describe('the style class ratchets', () => {
      describe('the one guard over every class', () => {
        const OTHER_FILE = 'src/features/garden/BedRow.tsx';
        const CLEAN_FILE = 'src/features/garden/Legend.ts';

        function lintAll(root: string) {
          const baselineFile = path.join(root, 'baseline.json');
          const geometryFile = path.join(root, 'geometry.json');
          fs.writeFileSync(baselineFile, '{}');
          fs.writeFileSync(geometryFile, '{}');
          return runStyleOwnerGuards(LITERALS, [
            '--root',
            root,
            '--baseline',
            baselineFile,
            '--geometry',
            geometryFile,
          ]);
        }

        const twoClasses = () =>
          treeWith({
            [COMPONENT]: `const s = StyleSheet.create({ label: { fontWeight: '600' } });\n`,
            [OTHER_FILE]: 'const s = StyleSheet.create({ faded: { opacity: 0.7 } });\n',
            [CLEAN_FILE]: 'export const none = 0;\n',
          });

        it('names each failing class with the rule it breaks and passes the rest', () => {
          const result = lintAll(twoClasses());

          expect(result.status).toBe(1);
          expect(result.output).toContain('style-literals: font-weight');
          expect(result.output).toContain('style-literals: opacity');
          expect(result.output).toContain('a font weight written by hand');
          expect(result.output).toContain('an opacity written by hand');
          expect(result.output).not.toContain('style-literals: z-index');
          expect(result.output).toContain(COMPONENT);
          expect(result.output).toContain(OTHER_FILE);
        });

        it('parses each source file once however many classes judge it', () => {
          const result = lintAll(twoClasses());

          expect(result.output).toMatch(/^style literals: parsed 3 source files$/m);
        });

        it('passes a tree holding no literal', () => {
          const result = lintAll(treeWith({ [CLEAN_FILE]: 'export const none = 0;\n' }));

          expect(result.status).toBe(0);
        });

        it('lists one lint:style-literals guard and no per-class style guard', () => {
          const listed = JSON.parse(
            execFileSync(
              'node',
              [path.join(REPO, 'scripts/run-guards.mjs'), '--set', 'all', '--json'],
              {
                encoding: 'utf8',
                env: gitFreeEnv(),
              }
            )
          ) as { name: string }[];
          const names = listed.map((g) => g.name);

          expect(names.filter((n) => n === 'lint:style-literals')).toHaveLength(1);
          expect(names.filter((n) => /^lint:style-(?!literals$)/.test(n))).toEqual([]);
        });
      });

      it.each([
        ['font-weight', `const s = StyleSheet.create({ label: { fontWeight: '600' } });`],
        ['border-width', 'const s = StyleSheet.create({ edge: { borderWidth: 1 } });'],
        ['icon-size', 'export const A = () => <MaterialCommunityIcons name="leaf" size={22} />;'],
        ['stroke-width', 'export const A = () => <Path d="M0 0" strokeWidth={1.5} />;'],
        ['opacity', 'const s = StyleSheet.create({ faded: { opacity: 0.7 } });'],
        ['z-index', 'const s = StyleSheet.create({ over: { zIndex: 10 } });'],
        ['line-height', 'const s = StyleSheet.create({ body: { lineHeight: 19 } });'],
        ['letter-spacing', 'const s = StyleSheet.create({ caps: { letterSpacing: 0.4 } });'],
        ['font-family', `const s = StyleSheet.create({ mono: { fontFamily: 'Courier' } });`],
        ['shadow', 'const s = StyleSheet.create({ lifted: { elevation: 4, shadowRadius: 3 } });'],
        ['alpha', 'const tint = colorWithOpacity(colors.primary, 0.12);'],
        [
          'status-tint',
          'const s = StyleSheet.create({ frost: { backgroundColor: colorWithOpacity(colors.warning, opacity.tint2) } });',
        ],
        ['motion', 'const v = withTiming(1, { duration: 300 });\nconst e = FadeIn.duration(200);'],
        [
          'container',
          'const s = StyleSheet.create({ saveButton: { backgroundColor: colors.primary, borderRadius: layout.borderRadius } });',
        ],
        [
          'badge',
          'const s = StyleSheet.create({ countBadge: { borderRadius: layout.borderRadius, paddingHorizontal: spacing.sm } });',
        ],
        ['theme-import', "import { colors } from '@/theme/colors';"],
        [
          'style-combo',
          'const s = StyleSheet.create({ caption: { ...typography.caption, color: colors.textSecondary } });',
        ],
        [
          'style-combo',
          "const s = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs } });",
        ],
        [
          'style-combo',
          'const s = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.surfacePage } });',
        ],
        ['layout-constant', 'const BAR_RADIUS = 4;'],
        ['layout-constant', 'export const IOS_SHEET_FLOAT_MARGIN = 8;'],
        ['shadow', "const s = StyleSheet.create({ lifted: { shadowColor: '#000' } });"],
        ['size', 'const s = StyleSheet.create({ dot: { width: 6, height: 6 } });'],
        ['size', 'export const A = () => <View style={{ minHeight: 180, top: 2 }} />;'],
      ])('%s refuses a hand-written value and names its file', (className, source) => {
        const result = lintClass(treeWith({ [COMPONENT]: `${source}\n` }), className);

        expect(result.status).toBe(1);
        expect(result.output).toContain(COMPONENT);
      });

      it.each([
        [
          'a two-digit hex alpha concatenated onto a colour',
          "const s = { a: { backgroundColor: colors.primary + '15' } };",
        ],
        [
          'a two-digit hex alpha templated onto a colour',
          'const s = { a: { backgroundColor: `${c}20` } };',
        ],
      ])('alpha refuses %s', (_shape, source) => {
        const result = lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'alpha');

        expect(result.status).toBe(1);
        expect(result.output).toContain(COMPONENT);
      });

      it('alpha passes a colour washed at an opacity step and a string joined to a word', () => {
        const source = [
          'const s = { a: { backgroundColor: colorWithOpacity(c, opacity.tint2) } };',
          "const id = 'plot-' + '12';",
          "const label = name + ' 42';",
        ].join('\n');
        const result = lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'alpha');

        expect(result.status).toBe(0);
      });

      it('style-combo names the primitive that replaces each restated shape', () => {
        const source = [
          'const s = StyleSheet.create({',
          '  caption: { ...typography.caption, color: colors.textSecondary },',
          "  row: { flexDirection: 'row', alignItems: 'center' },",
          '  screen: { flex: 1, backgroundColor: colors.surfacePage },',
          '});',
        ].join('\n');
        const result = lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'style-combo');

        expect(result.status).toBe(1);
        expect(result.output).toContain('a text role and ink, use Txt');
        expect(result.output).toContain('a row layout, use Stack');
        expect(result.output).toContain(
          'a screen ground, use ScreenSafeAreaView or ScreenScrollView'
        );
      });

      it('style-combo passes a style that adds a property to the shape, or a role without its ink', () => {
        const source = [
          'const s = StyleSheet.create({',
          '  a: { ...typography.caption, color: colors.textSecondary, textAlign: "center" },',
          '  b: { ...typography.caption },',
          "  c: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },",
          '  d: { flex: 1, backgroundColor: colors.surfacePage, padding: spacing.md },',
          '});',
        ].join('\n');

        expect(lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'style-combo').status).toBe(0);
      });

      it('style-combo judges only a StyleSheet entry, so the shared primitives pass', () => {
        const source = [
          "export const A = () => <View style={{ flexDirection: 'row', alignItems: 'center' }} />;",
          'export const B = () => <Txt role="caption" tone="secondary">Label</Txt>;',
        ].join('\n');

        expect(lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'style-combo').status).toBe(0);
      });

      it('style-combo passes a file at its baseline and refuses one above it', () => {
        const source = [
          'const s = StyleSheet.create({',
          '  a: { ...typography.caption, color: colors.textSecondary },',
          '  b: { ...typography.body, color: colors.textPrimary },',
          '});',
        ].join('\n');
        const root = treeWith({ [COMPONENT]: `${source}\n` });

        expect(lintClass(root, 'style-combo', { 'style-combo': { [COMPONENT]: 2 } }).status).toBe(
          0
        );
        expect(lintClass(root, 'style-combo', { 'style-combo': { [COMPONENT]: 1 } }).status).toBe(
          1
        );
      });

      it('layout-constant passes a token, an object and a name outside the four suffixes', () => {
        const source = [
          'const BAR_RADIUS = layout.borderRadiusSm;',
          'const CHART_PADDING = { top: 8, bottom: 8 };',
          'const BAR_HEIGHT = 4;',
        ].join('\n');

        expect(lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'layout-constant').status).toBe(
          0
        );
      });

      it('passes a file sitting on its baseline and refuses one above it', () => {
        const root = treeWith({
          [COMPONENT]: `const s = StyleSheet.create({ a: { fontWeight: '600' }, b: { fontWeight: '700' } });\n`,
        });

        expect(lintClass(root, 'font-weight', { 'font-weight': { [COMPONENT]: 2 } }).status).toBe(
          0
        );
        expect(lintClass(root, 'font-weight', { 'font-weight': { [COMPONENT]: 1 } }).status).toBe(
          1
        );
      });

      it('refuses a baseline left above the tree, so a sweep cannot be undone', () => {
        const root = treeWith({ [COMPONENT]: 'export const A = () => null;\n' });
        const result = lintClass(root, 'border-width', { 'border-width': { [COMPONENT]: 3 } });

        expect(result.status).toBe(1);
        expect(result.output).toContain('--write');
      });

      describe('lowered at land', () => {
        const TWO = `const s = StyleSheet.create({ a: { opacity: 0.7 }, b: { opacity: 0.4 } });\n`;
        const OTHER = 'src/features/garden/BedRow.tsx';

        function lower(root: string, className: string, baseline: object) {
          const baselineFile = path.join(root, 'baseline.json');
          fs.writeFileSync(baselineFile, JSON.stringify(baseline));
          const result = runStyleOwnerGuards(LITERALS, [
            '--class',
            className,
            '--root',
            root,
            '--baseline',
            baselineFile,
            '--lower',
          ]);
          return { ...result, baseline: JSON.parse(fs.readFileSync(baselineFile, 'utf8')) };
        }

        it('passes a tree below its baseline and writes the baseline down to it', () => {
          const root = treeWith({ [COMPONENT]: TWO, [OTHER]: 'export const B = () => null;\n' });

          const result = lower(root, 'opacity', {
            opacity: { [COMPONENT]: 5, [OTHER]: 2 },
            'z-index': { [OTHER]: 3 },
          });

          expect(result.status).toBe(0);
          expect(result.output).toMatch(/^lowered opacity$/m);
          expect(result.baseline).toEqual({
            opacity: { [COMPONENT]: 2 },
            'z-index': { [OTHER]: 3 },
          });
        });

        it('refuses a tree above its baseline and leaves the baseline as it was', () => {
          const root = treeWith({ [COMPONENT]: TWO, [OTHER]: 'export const B = () => null;\n' });
          const baseline = { opacity: { [COMPONENT]: 1, [OTHER]: 2 } };

          const result = lower(root, 'opacity', baseline);

          expect(result.status).toBe(1);
          expect(result.output).toContain('above the baseline');
          expect(result.output).not.toMatch(/^lowered/m);
          expect(result.baseline).toEqual(baseline);
        });

        it('lowers nothing and says nothing of a tree sitting on its baseline', () => {
          const root = treeWith({ [COMPONENT]: TWO });
          const baseline = { opacity: { [COMPONENT]: 2 } };

          const result = lower(root, 'opacity', baseline);

          expect(result.status).toBe(0);
          expect(result.output).not.toMatch(/^lowered/m);
          expect(result.baseline).toEqual(baseline);
        });

        it('lowers the weight held off the scale with its class, under its own key', () => {
          const root = treeWith({
            [COMPONENT]: `const s = StyleSheet.create({ a: { fontWeight: '600' } });\n`,
          });

          const result = lower(root, 'font-weight', {
            'font-weight': { [COMPONENT]: 1 },
            'font-weight-off-scale': { [COMPONENT]: 1 },
          });

          expect(result.status).toBe(0);
          expect(result.output).toMatch(/^lowered font-weight-off-scale$/m);
          expect(result.output).not.toMatch(/^lowered font-weight$/m);
          expect(result.baseline).toEqual({
            'font-weight': { [COMPONENT]: 1 },
            'font-weight-off-scale': {},
          });
        });

        it('lowers every ratcheted class in one pass, naming the file and each class it lowered', () => {
          const root = treeWith({ [COMPONENT]: TWO });
          const baselineFile = path.join(root, 'baseline.json');
          fs.writeFileSync(
            baselineFile,
            JSON.stringify({ opacity: { [COMPONENT]: 3 }, 'z-index': { [COMPONENT]: 1 } })
          );

          const result = runStyleOwnerGuards(path.join(REPO, 'scripts/lower-style-baselines.mjs'), [
            '--root',
            root,
            '--baseline',
            baselineFile,
          ]);

          expect(result.status).toBe(0);
          expect(result.output.trim().split('\n').sort()).toEqual([
            `${baselineFile}\topacity`,
            `${baselineFile}\tz-index`,
          ]);
          expect(JSON.parse(fs.readFileSync(baselineFile, 'utf8'))).toMatchObject({
            opacity: { [COMPONENT]: 2 },
            'z-index': {},
          });
        });
      });

      it('counts every way a status hue is tinted by hand into a ground or an edge', () => {
        const root = treeWith({
          [COMPONENT]: [
            'const FROST = colorWithOpacity(colors.warning, opacity.tint2);',
            'const s = StyleSheet.create({',
            "  a: { backgroundColor: colors.error + '15', borderColor: colors.info + '30' },",
            '  b: { backgroundColor: isDark ? `${palette.warningAmber}20` : FROST },',
            '});',
          ].join('\n'),
        });

        const listed = runStyleOwnerGuards(LITERALS, [
          '--class',
          'status-tint',
          '--root',
          root,
          '--list',
        ]).output;

        expect(listed.trim().split('\n')).toHaveLength(4);
        expect(lintClass(root, 'status-tint').status).toBe(1);
      });

      it('passes a status ground read from its role and a status hue that is not a ground', () => {
        const root = treeWith({
          [COMPONENT]: [
            'const s = StyleSheet.create({',
            '  a: { backgroundColor: colors.warningBg, borderColor: colorWithOpacity(colors.primary, opacity.tint2) },',
            '  b: { color: colorWithOpacity(colors.error, opacity.tint2) },',
            '});',
            'const pin = { circleColor: colorWithOpacity(colors.error, opacity.tint2) };',
          ].join('\n'),
        });

        expect(lintClass(root, 'status-tint').status).toBe(0);
      });

      it('counts no token read, no zero and no full opacity', () => {
        const root = treeWith({
          [COMPONENT]: [
            'const s = StyleSheet.create({',
            '  a: { fontWeight: typography.body.fontWeight, borderWidth: 0, opacity: 1 },',
            '  b: { opacity: 0, zIndex: 0, borderWidth: stroke.hairline },',
            '});',
            'export const A = () => <MaterialCommunityIcons name="leaf" size={iconSize.md} />;',
            "import { colors } from '@/theme';",
            "import { gardenTheme } from '@/shared/theme/gardenTheme';",
          ].join('\n'),
        });

        for (const className of [
          'font-weight',
          'border-width',
          'opacity',
          'z-index',
          'icon-size',
        ]) {
          expect(lintClass(root, className).status).toBe(0);
        }
        expect(lintClass(root, 'theme-import').status).toBe(0);
      });

      it('refuses a border width that is not a stroke read, a hairline or a constant included', () => {
        for (const value of [
          '1',
          'StyleSheet.hairlineWidth',
          'StyleSheet.hairlineWidth * 2',
          'EDGE_WIDTH',
          'selected ? 2 : 0',
          'spacing.xxs',
        ]) {
          const root = treeWith({
            [COMPONENT]: `const s = StyleSheet.create({ edge: { borderBottomWidth: ${value} } });\n`,
          });
          const result = lintClass(root, 'border-width');

          expect({ value, status: result.status }).toEqual({ value, status: 1 });
          expect(result.output).toContain(COMPONENT);
        }
      });

      it('passes a border width read from the stroke token, switched off or handed on', () => {
        const root = treeWith({
          [COMPONENT]: [
            'const s = StyleSheet.create({',
            '  a: { borderWidth: stroke.one, borderTopWidth: stroke.hairline },',
            '  b: { borderWidth: 0, borderLeftWidth: selected ? stroke.two : 0 },',
            '});',
            'export const A = () => <View style={{ borderBottomWidth: stroke.three }} />;',
            'export const B = () => <View style={{ borderWidth: skin.borderWidth }} />;',
          ].join('\n'),
        });

        expect(lintClass(root, 'border-width').status).toBe(0);
      });

      it('size passes a token, a zero, a hairline, a percentage and a size outside a style', () => {
        const source = [
          'const s = StyleSheet.create({',
          "  a: { width: sizes.dot, height: iconSize.md, top: 0, left: -1, right: 1, maxWidth: '80%' },",
          '});',
          'const HIT_SLOP = { top: 15, bottom: 15, left: 15, right: 15 };',
          'const pad = { top: 12, bottom: 28 };',
          'export const A = () => <Rect width={4} height={12} />;',
        ].join('\n');

        expect(lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'size').status).toBe(0);
      });

      describe('size geometry a component owns', () => {
        const OWNER = 'src/shared/ui/EmptyState.tsx';
        const TWO = 'const s = StyleSheet.create({ art: { width: 96, height: 96 } });\n';

        function lintSize(root: string, geometry: object) {
          const baselineFile = path.join(root, 'baseline.json');
          const geometryFile = path.join(root, 'geometry.json');
          fs.writeFileSync(baselineFile, '{}');
          fs.writeFileSync(geometryFile, JSON.stringify(geometry));
          return runStyleOwnerGuards(LITERALS, [
            '--class',
            'size',
            '--root',
            root,
            '--baseline',
            baselineFile,
            '--geometry',
            geometryFile,
          ]);
        }

        it('passes a file holding the sizes its listing allows', () => {
          const root = treeWith({ [OWNER]: TWO });

          expect(lintSize(root, { [OWNER]: { sites: 2, reason: 'the art frame' } }).status).toBe(0);
        });

        it('refuses a size past the listing, naming the file', () => {
          const root = treeWith({ [OWNER]: TWO });
          const result = lintSize(root, { [OWNER]: { sites: 1, reason: 'the art frame' } });

          expect(result.status).toBe(1);
          expect(result.output).toContain(OWNER);
        });

        it('refuses a listing above the tree, so the list only shrinks', () => {
          const root = treeWith({ [OWNER]: TWO });
          const result = lintSize(root, { [OWNER]: { sites: 3, reason: 'the art frame' } });

          expect(result.status).toBe(1);
          expect(result.output).toContain(`${OWNER} holds 2`);
        });

        it('refuses a listing with no reason', () => {
          const root = treeWith({ [OWNER]: TWO });
          const result = lintSize(root, { [OWNER]: { sites: 2, reason: '' } });

          expect(result.status).toBe(1);
          expect(result.output).toContain('no reason');
        });
      });

      it('counts an elevation only where it is a style, not the climb in a data object', () => {
        const data = treeWith({
          [COMPONENT]: 'const ride = { distance: 4200, elevation: 250 };\n',
        });
        const style = treeWith({
          [COMPONENT]: 'const s = StyleSheet.create({ lifted: { elevation: 4 } });\n',
        });

        expect(lintClass(data, 'shadow').status).toBe(0);
        expect(lintClass(style, 'shadow').status).toBe(1);
      });

      it.each([
        ['a camera move', 'mapRef.current?.setCamera({ zoom: 12 }, 500);'],
        ['a camera fit', 'mapRef.current?.fitBounds(bounds, padding, 400);'],
        ['a config built apart from its timing call', 'const config = { duration: 250, easing };'],
        ['a timing through the reduce motion owner', 'motionTiming(value, { duration: 300 });'],
      ])('counts a hand-written duration in %s', (_name, source) => {
        const result = lintClass(treeWith({ [COMPONENT]: `${source}\n` }), 'motion');

        expect(result.status).toBe(1);
        expect(result.output).toContain(`${COMPONENT}:1`);
      });

      it('counts no duration read from the motion tokens, and no duration in data', () => {
        const root = treeWith({
          [COMPONENT]: [
            'const e = FadeIn.duration(duration.exit);',
            'const v = withTiming(1, { duration: duration.standard, easing: easing.standard });',
            '<Animated.View {...motionPresets.banner} />;',
            'mapRef.current?.setCamera({ zoom: 12 }, cameraMove.move);',
            'mapRef.current?.fitBounds(bounds, padding, cameraMove.brisk);',
            'mapRef.current?.fitBounds(bounds, 40);',
            'const lap = { duration: 3600, distance: 42000 };',
          ].join('\n'),
        });

        expect(lintClass(root, 'motion').status).toBe(0);
      });

      it('judges neither the theme nor the tests, except for a weight of 500', () => {
        const root = treeWith({
          'src/theme/typography.ts': `export const typography = { body: { fontWeight: '400' } };\n`,
          'src/__tests__/plot.test.tsx': `const s = { fontWeight: '600', borderWidth: 1 };\n`,
        });

        expect(lintClass(root, 'font-weight').status).toBe(0);
        expect(lintClass(root, 'border-width').status).toBe(0);
      });

      it('lets the shared ui build the containers it owns', () => {
        const button =
          'const s = StyleSheet.create({ button: { backgroundColor: colors.primary, borderRadius: layout.borderRadius } });\n';

        expect(
          lintClass(treeWith({ 'src/shared/ui/Button.tsx': button }), 'container').status
        ).toBe(0);
        expect(lintClass(treeWith({ [COMPONENT]: button }), 'container').status).toBe(1);
      });

      it('counts a filled, rounded style under any name as a card drawn beside the shared one', () => {
        const panel =
          'const s = StyleSheet.create({ panel: { backgroundColor: colors.surface, borderRadius: layout.borderRadius, padding: spacing.md } });\n';
        const layoutOnly =
          'const s = StyleSheet.create({ panel: { padding: spacing.md, gap: spacing.sm } });\n';
        const shared = '<Card variant="tinted" padding="md">{children}</Card>;\n';

        const refused = lintClass(treeWith({ [COMPONENT]: panel }), 'container');
        expect(refused.status).toBe(1);
        expect(refused.output).toContain(`${COMPONENT}:1`);
        expect(lintClass(treeWith({ [COMPONENT]: layoutOnly }), 'container').status).toBe(0);
        expect(lintClass(treeWith({ [COMPONENT]: shared }), 'container').status).toBe(0);
      });

      it('lets only the one badge build a badge, in the shared ui as elsewhere', () => {
        const tag =
          'const s = StyleSheet.create({ seedTag: { backgroundColor: colors.warningBg, borderRadius: layout.borderRadiusXs } });\n';

        expect(lintClass(treeWith({ 'src/shared/ui/Badge.tsx': tag }), 'badge').status).toBe(0);
        expect(lintClass(treeWith({ 'src/shared/ui/SeedTray.tsx': tag }), 'badge').status).toBe(1);
      });

      it('counts a hand-built pill as a badge, and lets the floating pill own its own', () => {
        const pill =
          'const s = StyleSheet.create({ statusPill: { backgroundColor: colors.warningBg, borderRadius: layout.borderRadiusXs } });\n';

        expect(
          lintClass(treeWith({ 'src/shared/ui/FloatingPill.tsx': pill }), 'badge').status
        ).toBe(0);
        expect(lintClass(treeWith({ [COMPONENT]: pill }), 'badge').status).toBe(1);
      });

      it('counts no badge text and no badge-named style without a radius', () => {
        const root = treeWith({
          [COMPONENT]: [
            'const s = StyleSheet.create({',
            '  seedTagText: { ...typography.badge, color: colors.warningText },',
            '  seedTagDark: { backgroundColor: darkColors.warningBg },',
            '  plotBadgeRow: { flexDirection: "row", gap: spacing.xs },',
            '});',
            '',
          ].join('\n'),
        });

        expect(lintClass(root, 'badge').status).toBe(0);
      });

      it('refuses a weight of 500 inside the theme too, under its own count', () => {
        const root = treeWith({
          'src/theme/typography.ts': `export const typography = { label: { fontWeight: '500' } };\n`,
        });
        const result = lintClass(root, 'font-weight');

        expect(result.status).toBe(1);
        expect(result.output).toContain('font-weight-off-scale');
        expect(result.output).toContain('src/theme/typography.ts');
      });

      it('refuses a weight of 800 in a component, a style prop and an svg attribute', () => {
        const root = treeWith({
          [COMPONENT]: [
            `const s = StyleSheet.create({ yield: { fontWeight: '800' } });`,
            `export const A = () => <Text style={{ fontWeight: 800 }} />;`,
            `export const B = () => <SvgText fontWeight="800" />;`,
            '',
          ].join('\n'),
        });
        const result = lintClass(root, 'font-weight', {
          'font-weight': { [COMPONENT]: 2 },
        });

        expect(result.status).toBe(1);
        expect(result.output).toContain('font-weight-off-scale');
        expect(result.output).toContain(`${COMPONENT}:1`);
        expect(result.output).toContain(`${COMPONENT}:2`);
        expect(result.output).toContain(`${COMPONENT}:3`);
      });

      it('passes the weights the scale draws in', () => {
        const root = treeWith({
          'src/theme/typography.ts': `export const typography = { a: { fontWeight: '400' }, b: { fontWeight: '600' }, c: { fontWeight: 700 } };\n`,
        });

        expect(lintClass(root, 'font-weight').status).toBe(0);
      });
    });

    /** A fixture holding the repository's own theme index, guard list and ESLint config. */

    describe('the style owner check', () => {
      it('passes a component setting only placed keys', () => {
        const result = run_(ownerTree(PLAIN));

        expect(result.output).toContain('every style key placed');
        expect(result.status).toBe(0);
      });

      it('fails a style key no class places, naming the key and where it is set', () => {
        const component = `const s = StyleSheet.create({ plot: { outlineWidth: 2 } });\n`;
        const result = run_(ownerTree(component));

        expect(result.status).toBe(1);
        expect(result.output).toContain('outlineWidth');
        expect(result.output).toContain(`${COMPONENT}:1`);
      });

      it('fails a new key written into a style prop as well as a sheet', () => {
        const component = `export const A = () => <View style={[base, { boxShadow: '0 1px 2px black' }]} />;\n`;
        const result = run_(ownerTree(component));

        expect(result.status).toBe(1);
        expect(result.output).toContain('boxShadow');
      });

      it('fails a class whose guard the runner does not run', () => {
        const guards = fs
          .readFileSync(path.join(REPO, 'scripts/run-guards.mjs'), 'utf8')
          .replace("name: 'lint:style-literals'", "name: 'lint:style-literals-renamed'");
        const result = run_(ownerTree(PLAIN, { 'scripts/run-guards.mjs': guards }));

        expect(result.status).toBe(1);
        expect(result.output).toContain('lint:style-literals');
      });

      it('fails an owner the theme index does not export', () => {
        const index = fs
          .readFileSync(path.join(REPO, 'src/theme/index.ts'), 'utf8')
          .replace(/export \{ typography \} from '\.\/typography';\n/, '');
        const result = run_(ownerTree(PLAIN, { 'src/theme/index.ts': index }));

        expect(result.status).toBe(1);
        expect(result.output).toContain('exports no typography');
      });

      it('places every class the design language names, in its table', () => {
        const table = runStyleOwnerGuards(OWNERS, ['--table', '--root', treeWith({})]).output;

        for (const key of [
          'fontWeight',
          'lineHeight',
          'letterSpacing',
          'fontStyle',
          'borderWidth',
          'strokeWidth',
          'elevation',
          'opacity',
          'zIndex',
          'duration',
        ]) {
          expect(table).toContain(`\`${key}\``);
        }
      });
    });
  });

  describe('bindingsFreshGuard', () => {
    afterAll(() => {
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });

    it('refuses changed Rust documentation with stale indexed bindings', () => {
      const root = fixtureBindingsFreshGuard();
      put(root, SOURCE, CHANGED);
      runGit(['add', SOURCE], root);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toContain(BINDING);
      expect(result.output).toContain('npm run ffi:generate');
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe(ORIGINAL);
      expect(existsSync(readFileSync(join(root, 'output.path'), 'utf8'))).toBe(false);
    });

    vaultIt('passes matching bindings on repeated checks and removes temporary output', () => {
      const root = fixtureBindingsFreshGuard();

      expect(runGuard(root).status).toBe(0);
      expect(runGuard(root).status).toBe(0);
      expect(existsSync(readFileSync(join(root, 'output.path'), 'utf8'))).toBe(false);
    });

    it('requires regenerated bindings in the index and preserves unstaged edits', () => {
      const root = fixtureBindingsFreshGuard();
      put(root, SOURCE, CHANGED);
      put(root, BINDING, CHANGED);

      expect(runGuard(root).status).toBe(1);
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe(CHANGED);

      runGit(['add', SOURCE, BINDING], root);
      put(root, BINDING, 'local edit\n');

      expect(runGuard(root).status).toBe(0);
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe('local edit\n');
    });

    it('refuses stale C++ bindings', () => {
      const root = fixtureBindingsFreshGuard();
      const header = `${MODULE}/cpp/generated/sample.hpp`;
      put(root, header, 'void old_export();\n');
      runGit(['add', header], root);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toContain(header);
    });

    vaultIt.each(['untracked', 'obsolete'])('refuses %s generated files', (scenario) => {
      const root = fixtureBindingsFreshGuard();
      if (scenario === 'untracked') runGit(['rm', '--cached', BINDING], root);
      else {
        put(root, `${MODULE}/src/generated/obsolete.ts`, '');
        runGit(['add', `${MODULE}/src/generated/obsolete.ts`], root);
      }

      expect(runGuard(root).status).toBe(1);
    });

    vaultIt('refuses an empty indexed binding corpus before generation', () => {
      const root = fixtureBindingsFreshGuard();
      runGit(['rm', '-r', '--cached', `${MODULE}/src/generated`, `${MODULE}/cpp/generated`], root);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/read nothing/);
      expect(existsSync(join(root, 'output.path'))).toBe(false);
    });

    vaultIt('reports failed generation and cleans its partial output', () => {
      const root = fixtureBindingsFreshGuard();
      const generator = readFileSync(join(root, GENERATOR), 'utf8');
      put(root, GENERATOR, `${generator}\nprocess.exit(7);\n`);

      const result = runGuard(root);

      expect(result.status).toBe(1);
      expect(result.output).toMatch(/generation failed.*exit 7/);
      expect(existsSync(readFileSync(join(root, 'output.path'), 'utf8'))).toBe(false);
      expect(readFileSync(join(root, BINDING), 'utf8')).toBe(ORIGINAL);
    });

    vaultIt('refuses a generator that exits successfully without generating files', () => {
      const root = fixtureBindingsFreshGuard();
      put(root, GENERATOR, '');

      expect(runGuard(root).status).toBe(1);
    });

    vaultIt('reports when the generator command cannot start', () => {
      const root = fixtureBindingsFreshGuard();
      const bin = join(root, 'bin');
      mkdirSync(bin);
      const gitPath = spawnSync('which', ['git'], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      }).stdout.trim();
      symlinkSync(gitPath, join(bin, 'git'));

      const run = spawnSync(process.execPath, [join(ROOT, 'scripts/check-bindings-fresh.mjs')], {
        cwd: root,
        encoding: 'utf8',
        env: { ...gitFreeEnv(), PATH: bin },
      });

      expect(run.status).toBe(1);
      expect(run.stderr).toMatch(/could not start binding generation.*ENOENT/);
    });
  });
});

vaultDescribe('guardRunTrap', () => {
  /**
   * Scenario: a Jest case runs a repository guard, or the guard runner, and
   * expects it to pass.
   *
   * Expected behaviour: the trap refuses it when the guard would read this
   * repository, whatever working directory or path it was handed. Only a guard
   * that takes its root from its working directory or `--root` can be pointed at
   * a fixture.
   */

  describe('guard-run trap', () => {
    const fixture = fsGuardRunTrap.mkdtempSync(
      pathGuardRunTrap.join(osGuardRunTrap.tmpdir(), 'guard-trap-')
    );
    afterAll(() => fsGuardRunTrap.rmSync(fixture, { recursive: true, force: true }));

    it('refuses a guard that roots itself, even from a fixture working directory', () => {
      expect(() =>
        spawnSyncGuardRunTrap('node', [script('check-expo-sdk.mjs')], { cwd: fixture })
      ).toThrow(/whole repository/);
    });

    it('refuses a guard that roots itself, given a fixture path argument', () => {
      expect(() => spawnSyncGuardRunTrap('node', [script('check-expo-sdk.mjs'), fixture])).toThrow(
        /whole repository/
      );
    });

    it('allows a guard that takes --root to run over a fixture root', () => {
      expect(() =>
        spawnSyncGuardRunTrap('node', [script('lint-ffi-bigint.mjs'), '--root', fixture], {
          timeout: 1,
        })
      ).not.toThrow();
    });

    it('allows a guard that reads its working directory to start in a fixture', () => {
      expect(() =>
        spawnSyncGuardRunTrap('node', [script('lint-decline-visible.mjs')], {
          cwd: fixture,
          timeout: 1,
        })
      ).not.toThrow();
    });

    it('refuses a guard run with no fixture', () => {
      expect(() => spawnSyncGuardRunTrap('node', [script('lint-ffi-bigint.mjs')])).toThrow(
        /whole repository/
      );
    });

    it('refuses a guard that takes --root when started from outside the repository with none', () => {
      expect(() =>
        spawnSyncGuardRunTrap('node', [script('lint-retired-names.mjs')], {
          cwd: fixture,
          timeout: 1,
        })
      ).toThrow(/whole repository/);
    });

    it('refuses a guard started with fork', () => {
      expect(() => fork(script('lint-retired-names.mjs'), [], { silent: true })).toThrow(
        /whole repository/
      );
    });

    it('refuses the runner without --json, --list or --guards', () => {
      expect(() =>
        execFileSync('node', [script('run-guards.mjs'), '--set', 'commit'], { env: gitFreeEnv() })
      ).toThrow(/run-guards/);
    });

    it.each(['--json', '--list'])('lets the runner list its guards with %s', (flag) => {
      const out = execFileSync('node', [script('run-guards.mjs'), '--set', 'commit', flag], {
        env: gitFreeEnv(),
      });
      expect(out.length).toBeGreaterThan(0);
    });

    it.each(['audit', 'audit:guards', 'doctor'])('refuses npm run %s', (name) => {
      expect(() => spawnSyncGuardRunTrap('npm', ['run', '--silent', name])).toThrow(/run-guards/);
    });
  });
});

describe('--only', () => {
  function onlyFixture(): string {
    const dir = mkdtempSync(join(tmpdir(), 'only-guards-'));
    writeFileSync(
      join(dir, 'guard.js'),
      `const [name, code, ...rest] = process.argv.slice(2);
require('fs').appendFileSync('ran.log', [name, ...rest].join(' ') + '\\n');
process.exit(Number(code));`
    );
    const record = (name: string, code: number) => ({
      name,
      kind: 'style',
      catches: `a ${name} rule being broken in the fixture`,
      cmd: ['node', 'guard.js', name, String(code)],
    });
    writeFileSync(join(dir, 'guards.json'), JSON.stringify([record('a', 0), record('b', 3)]));
    return dir;
  }

  it('runs only the named guard, hands it the trailing arguments and exits with its status', () => {
    const dir = onlyFixture();
    const r = runnerIn(dir, '--guards', join(dir, 'guards.json'), '--only', 'b', '--', '--write');
    expect(r.status).toBe(3);
    expect(readFileSync(join(dir, 'ran.log'), 'utf8').trim().split('\n')).toEqual(['b --write']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an unknown name with status 2 and names it', () => {
    const dir = onlyFixture();
    const r = runnerIn(dir, '--guards', join(dir, 'guards.json'), '--only', 'nope');
    expect(r.status).toBe(2);
    expect(r.output).toContain('nope');
    expect(existsSync(join(dir, 'ran.log'))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
