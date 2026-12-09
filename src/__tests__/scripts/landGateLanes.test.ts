/**
 * Scenario: the landing gate ran the vault suites, nextest, clippy, the Android JVM build, the
 * detector suites, lint, format and every style guard, so a one-line landing held the queue for
 * seven to ten minutes and every job paid the same run before reporting.
 * Expected behaviour: the gate judges only that the merged tree builds and keeps data safe. A
 * landing plans the type check and the data-safety guards, and adds `cargo check` of the engine
 * when it touches Rust, and the migration checksum test when it touches a migration, the schema or
 * the checksum golden. `--list-guards` names the commit hook's guards: every whole-tree one, and the
 * path-scoped ones whose paths the landing touches.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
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

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const ENGINE_SRC = 'modules/veloqrs/rust/veloqrs/src';
const ENGINE_FILE = `${ENGINE_SRC}/lib.rs`;
const LIB_TESTS = 'cargo nextest run -p veloqrs --lib';

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function commit(root: string, message: string): void {
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', message], root);
}

function fixture(): { root: string; base: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-lanes-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  for (const script of ['land-gate.sh', 'bounded-step.sh', 'run-guards.mjs']) {
    cpSync(join(ROOT, 'scripts', script), join(root, 'scripts', script));
  }
  cpSync(join(ROOT, 'scripts/lib'), join(root, 'scripts/lib'), { recursive: true });
  write(root, ENGINE_FILE, 'pub fn one() {}\n');
  write(root, `${ENGINE_SRC}/persistence/activities.rs`, 'pub fn a() {}\n');
  write(root, `${ENGINE_SRC}/net/import/mod.rs`, 'pub fn b() {}\n');
  write(root, 'src/features/feature.ts', 'export const feature = 1;\n');
  write(root, 'web/connect/pages/Page.tsx', 'export const Page = () => null;\n');
  write(root, 'modules/widget/android/src/Worker.kt', 'class Worker\n');
  write(root, 'modules/veloqrs/rust/tracematch/src/lib.rs', '// detector\n');
  write(root, 'src/plugins/withWidget.js', 'module.exports = {};\n');
  runGit(['init', '-q', '-b', 'main'], root);
  commit(root, 'Base');
  const base = runGit(['rev-parse', 'HEAD'], root).trim();
  runGit(['checkout', '-q', '-b', 'landing'], root);
  return { root, base };
}

function plan(
  root: string,
  flag: '--list-lanes' | '--list-guards',
  base: string,
  env: Record<string, string> = {}
): string[] {
  const run = spawnSync('sh', ['scripts/land-gate.sh', flag, base], {
    cwd: root,
    env: { ...gitFreeEnv(), ...env },
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  return run.stdout.split('\n').filter(Boolean);
}

function guardKinds(): Map<string, string> {
  const run = spawnSync(process.execPath, ['scripts/run-guards.mjs', '--set', 'all', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  expect(run.status).toBe(0);
  const guards = JSON.parse(run.stdout) as { name: string; kind: string }[];
  return new Map(guards.map((guard) => [guard.name, guard.kind]));
}

describe('the landing gate plans only the build and data-safety lanes', () => {
  it('plans the type check, the guards and the Jest suites for a TypeScript change', () => {
    const { root, base } = fixture();
    write(root, 'src/features/feature.ts', 'export const feature = 2;\n');
    commit(root, 'Change the feature');

    expect(plan(root, '--list-lanes', base)).toEqual([
      'types',
      'guards',
      'jest',
      'jest: scripts/land-jest.sh',
    ]);
  });

  it('adds cargo check of the engine for a Rust change, and no test or lint lane', () => {
    const { root, base } = fixture();
    write(root, ENGINE_FILE, 'pub fn one() {}\npub fn two() {}\n');
    commit(root, 'Change the engine');

    expect(plan(root, '--list-lanes', base)).toEqual([
      'types',
      'guards',
      'rust-check',
      'rust-lib-tests',
      'rust-check: cargo check -p veloqrs',
      `rust-lib-tests: ${LIB_TESTS}`,
    ]);
  });

  it('runs only the lib tests of the modules a Rust change touches', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE_SRC}/persistence/activities.rs`, 'pub fn a() {}\npub fn c() {}\n');
    write(root, `${ENGINE_SRC}/net/import/mod.rs`, 'pub fn b() {}\npub fn d() {}\n');
    commit(root, 'Change two modules');

    expect(plan(root, '--list-lanes', base)).toContain(
      `rust-lib-tests: ${LIB_TESTS} --no-tests=pass -E 'test(/^(net::import::|persistence::activities::)/)'`
    );
  });

  it('runs the tests of the module a test file beside it belongs to', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE_SRC}/persistence/tests/climb_bests.rs`, '#[test]\nfn a() {}\n');
    commit(root, 'Change a test file');

    expect(plan(root, '--list-lanes', base)).toContain(
      `rust-lib-tests: ${LIB_TESTS} --no-tests=pass -E 'test(/^(persistence::climb_bests::)/)'`
    );
  });

  it('runs no lib tests for a landing that touches no Rust source file', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE_SRC}/migrations/0000_fixture.sql`, 'changed\n');
    commit(root, 'Change a migration');

    expect(plan(root, '--list-lanes', base)).not.toContain('rust-lib-tests');
  });

  it('plans no native, detector or vault lane for the paths that once fed them', () => {
    const { root, base } = fixture();
    write(root, 'modules/widget/android/src/Worker.kt', 'class Worker2\n');
    write(root, 'modules/veloqrs/rust/tracematch/src/lib.rs', '// detector moved\n');
    write(root, 'src/plugins/withWidget.js', 'module.exports = { a: 1 };\n');
    commit(root, 'Change the native and detector paths');

    expect(plan(root, '--list-lanes', base)).toEqual([
      'types',
      'guards',
      'jest',
      'rust-check',
      'jest: scripts/land-jest.sh',
      'rust-check: cargo check -p veloqrs',
    ]);
  });

  it.each([
    'modules/veloqrs/rust/veloqrs/src/migrations/0000_fixture.sql',
    'modules/veloqrs/rust/veloqrs/src/persistence/schema.rs',
    'modules/veloqrs/rust/veloqrs/tests/fixtures/migration_checksums.txt',
  ])('adds the migration checksum lane when a landing touches %s', (path) => {
    const { root, base } = fixture();
    write(root, path, 'changed\n');
    commit(root, 'Change the migration data');

    const libLane = path.endsWith('.rs');
    expect(plan(root, '--list-lanes', base)).toEqual([
      'types',
      'guards',
      'rust-check',
      ...(libLane ? ['rust-lib-tests'] : []),
      'migration-checksums',
      'rust-check: cargo check -p veloqrs',
      ...(libLane
        ? [`rust-lib-tests: ${LIB_TESTS} --no-tests=pass -E 'test(/^(persistence::schema::)/)'`]
        : []),
      "migration-checksums: cargo nextest run -p veloqrs --features synthetic --test migration -E 'test(/migration_checksums::/)'",
    ]);
  });

  it('leaves the migration checksum lane out of an engine change that touches no migration', () => {
    const { root, base } = fixture();
    write(root, ENGINE_FILE, 'pub fn one() {}\npub fn five() {}\n');
    commit(root, 'Change the engine only');

    expect(plan(root, '--list-lanes', base)).not.toContain('migration-checksums');
  });

  it("judges a job's uncommitted Rust edit as a landing would", () => {
    const { root, base } = fixture();
    write(root, ENGINE_FILE, 'pub fn one() {}\npub fn three() {}\n');

    expect(plan(root, '--list-lanes', base)).toContain('rust-check');
  });

  it('names data-safety, correctness and style guards, nothing else', () => {
    const { root, base } = fixture();
    write(root, 'web/connect/pages/Page.tsx', 'export const Page = () => <button />;\n');
    write(root, ENGINE_FILE, 'pub fn one() {}\npub fn four() {}\n');
    write(root, 'src/features/feature.ts', 'export const feature = 3;\n');
    commit(root, 'Touch every area');

    const kinds = guardKinds();
    const names = plan(root, '--list-guards', base);

    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(['data', 'correctness', 'style']).toContain(kinds.get(name));
    expect(names).not.toContain('check:oauth-proxy-types');
  });

  it('names every commit guard that names no paths, whatever the landing touches', () => {
    const { root, base } = fixture();
    write(root, 'README.txt', 'changed\n');
    commit(root, 'Change a note');

    const commitGuards = JSON.parse(
      spawnSync(process.execPath, ['scripts/run-guards.mjs', '--set', 'commit', '--json'], {
        cwd: ROOT,
        encoding: 'utf8',
        env: gitFreeEnv(),
      }).stdout
    ) as { name: string; paths?: string[] }[];
    const wholeTree = commitGuards.filter((g) => (g.paths ?? []).length === 0).map((g) => g.name);
    const names = plan(root, '--list-guards', base);

    expect(wholeTree.length).toBeGreaterThan(0);
    for (const name of wholeTree) expect(names).toContain(name);
  });

  it("names the auth worker's typecheck when a landing touches its link routes", () => {
    const { root, base } = fixture();
    write(root, 'oauth-proxy/src/link/worker.ts', 'export const worker = 1;\n');
    commit(root, 'Change the link routes');

    expect(plan(root, '--list-guards', base)).toContain('check:oauth-proxy-types');
  });
});

describe("the landing gate inside a job, on a build's paths, and its failure summary", () => {
  it('plans the whole lib suite and the whole Jest run for a job whose change touches one module', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE_SRC}/persistence/activities.rs`, 'pub fn a() {}\npub fn c() {}\n');
    commit(root, 'Change one module');

    const lanes = plan(root, '--list-lanes', base, { VELOQ_JOB_GATE: '1' });

    expect(lanes).toContain(`rust-lib-tests: ${LIB_TESTS}`);
    expect(plan(root, '--list-lanes', base)).toContain(
      `rust-lib-tests: ${LIB_TESTS} --no-tests=pass -E 'test(/^(persistence::activities::)/)'`
    );
  });

  it('runs every Jest suite of the core projects for a job', () => {
    const { root, base } = fixture();
    write(root, 'src/features/feature.ts', 'export const feature = 2;\n');
    commit(root, 'Change the feature');

    expect(plan(root, '--list-lanes', base, { VELOQ_JOB_GATE: '1' })).toContain(
      'jest: scripts/land-jest.sh --all'
    );
  });

  it('plans the lanes from the paths a build changed when the head has no diff from the base', () => {
    const { root } = fixture();
    const head = runGit(['rev-parse', 'HEAD'], root).trim();

    const lanes = plan(root, '--list-lanes', head, {
      VELOQ_LAND_PATHS: `${ENGINE_SRC}/persistence/activities.rs\n`,
    });

    expect(lanes).toContain(
      `rust-lib-tests: ${LIB_TESTS} --no-tests=pass -E 'test(/^(persistence::activities::)/)'`
    );
    expect(plan(root, '--list-lanes', head)).toEqual(['types', 'guards']);
  });

  it('writes the failing Jest test and its error to the summary, and not the passing suites', () => {
    const { root, base } = fixture();
    write(root, 'src/features/feature.ts', 'export const feature = 2;\n');
    commit(root, 'Change the feature');
    for (const [path, text] of Object.entries({
      'scripts/provision-job-tree.sh': '#!/bin/sh\nexit 0\n',
      'scripts/format-landing.sh': '#!/bin/sh\nexit 0\n',
      'scripts/run-guards.mjs': '',
      'node_modules/.bin/tsc': '#!/bin/sh\nexit 0\n',
      'scripts/land-jest.sh': [
        '#!/bin/sh',
        "cat <<'LOG'",
        'PASS src/a.test.ts',
        'FAIL src/b.test.ts',
        '  ● ratio › rounds half up',
        '',
        '    expect(received).toBe(expected)',
        '',
        '    Expected: 3',
        '    Received: 2',
        '',
        'Test Suites: 1 failed, 1 passed, 2 total',
        'Snapshots:   2 passed, 2 total',
        'LOG',
        'exit 1',
        '',
      ].join('\n'),
    })) {
      write(root, path, text);
      runGit(['update-index', '--chmod=+x', '--add', path], root);
    }
    for (const path of [
      'scripts/provision-job-tree.sh',
      'scripts/format-landing.sh',
      'scripts/land-jest.sh',
      'node_modules/.bin/tsc',
    ]) {
      chmodSync(join(root, path), 0o755);
    }
    const summary = join(root, 'summary.txt');

    const run = spawnSync('sh', ['scripts/land-gate.sh'], {
      cwd: root,
      env: { ...gitFreeEnv(), VELOQ_LAND_BASE: base, VELOQ_LAND_SUMMARY: summary },
      encoding: 'utf8',
      timeout: 60_000,
    });

    expect(run.status).toBe(1);
    const text = readFileSync(summary, 'utf8');
    expect(text).toContain('--- gate: jest failed');
    expect(text).toContain('● ratio › rounds half up');
    expect(text).toContain('Expected: 3');
    expect(text).toContain('Received: 2');
    expect(text).not.toContain('Snapshots');
    expect(text).not.toContain('PASS src/a.test.ts');
    expect(run.stdout).toContain('--- gate: jest failed');
  });
});
