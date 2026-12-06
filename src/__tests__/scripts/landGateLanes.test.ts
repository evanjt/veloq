/**
 * Scenario: the landing gate ran the vault suites, nextest, clippy, the Android JVM build, the
 * detector suites, lint, format and every style guard, so a one-line landing held the queue for
 * seven to ten minutes and every job paid the same run before reporting.
 * Expected behaviour: the gate judges only that the merged tree builds and keeps data safe. A
 * landing plans the type check and the data-safety guards, and adds `cargo check` of the engine
 * when it touches Rust, and the migration checksum test when it touches a migration, the schema or
 * the checksum golden. `--list-guards` names data-safety guards only.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const ENGINE_FILE = 'modules/veloqrs/rust/veloqrs/src/lib.rs';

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

function plan(root: string, flag: '--list-lanes' | '--list-guards', base: string): string[] {
  const run = spawnSync('sh', ['scripts/land-gate.sh', flag, base], {
    cwd: root,
    env: gitFreeEnv(),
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
  it('plans the type check and the guards for a TypeScript change', () => {
    const { root, base } = fixture();
    write(root, 'src/features/feature.ts', 'export const feature = 2;\n');
    commit(root, 'Change the feature');

    expect(plan(root, '--list-lanes', base)).toEqual(['types', 'guards']);
  });

  it('adds cargo check of the engine for a Rust change, and no test or lint lane', () => {
    const { root, base } = fixture();
    write(root, ENGINE_FILE, 'pub fn one() {}\npub fn two() {}\n');
    commit(root, 'Change the engine');

    expect(plan(root, '--list-lanes', base)).toEqual([
      'types',
      'guards',
      'rust-check',
      'rust-check: cargo check -p veloqrs',
    ]);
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
      'rust-check',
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

    expect(plan(root, '--list-lanes', base)).toEqual([
      'types',
      'guards',
      'rust-check',
      'migration-checksums',
      'rust-check: cargo check -p veloqrs',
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

  it('names only data-safety guards, whatever the landing touches', () => {
    const { root, base } = fixture();
    write(root, 'web/connect/pages/Page.tsx', 'export const Page = () => <button />;\n');
    write(root, ENGINE_FILE, 'pub fn one() {}\npub fn four() {}\n');
    write(root, 'src/features/feature.ts', 'export const feature = 3;\n');
    commit(root, 'Touch every area');

    const kinds = guardKinds();
    const names = plan(root, '--list-guards', base);

    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(kinds.get(name)).toBe('data');
  });
});
