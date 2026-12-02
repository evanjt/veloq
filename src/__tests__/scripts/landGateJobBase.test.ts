/**
 * Scenario: a job's checkout keeps a local `main` far behind the commit the job's branch was
 * made at, so the merge base with `main` reaches every file changed since, and the vault lanes
 * ran over thousands of unrelated files.
 * Expected behaviour: without a landing base, `scripts/land-gate.sh --list-lanes` judges the
 * change from the commit the branch was created at, and falls back to the merge base with
 * `main` when the branch has no reflog entry.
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

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-base-'));
  roots.push(root);
  write(root, 'README.txt', 'one\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'integration'], root);
  write(root, 'src/elsewhere.ts', 'export const elsewhere = 1;\n');
  mkdirSync(join(root, 'scripts'));
  cpSync(join(ROOT, 'scripts/land-gate.sh'), join(root, 'scripts/land-gate.sh'));
  cpSync(join(ROOT, 'scripts/bounded-step.sh'), join(root, 'scripts/bounded-step.sh'));
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Work landed since main'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  return root;
}

function lanes(root: string): string[] {
  const env = gitFreeEnv();
  for (const key of Object.keys(env)) if (key.endsWith('_LAND_BASE')) delete env[key];
  const run = spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes'], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(run.status).toBe(0);
  return run.stdout.split('\n').filter(Boolean);
}

describe('the job gate takes its base from the branch', () => {
  it('names only the files the branch changed when main is behind its start', () => {
    const root = fixture();

    const planned = lanes(root);

    const vault = planned.find((lane) => lane.startsWith('vault-jest: '));
    expect(vault).toContain('src/feature.ts');
    expect(vault).not.toContain('src/elsewhere.ts');
  });

  it('falls back to the merge base with main when the branch has no reflog', () => {
    const root = fixture();
    rmSync(join(root, '.git/logs/refs/heads/job'), { force: true });

    const vault = lanes(root).find((lane) => lane.startsWith('vault-jest: '));

    expect(vault).toContain('src/elsewhere.ts');
    expect(vault).toContain('src/feature.ts');
  });
});

describe('the job gate with a base that shares no usable history', () => {
  function squashedFixture(files: number): string {
    const root = fixture();
    rmSync(join(root, '.git/logs/refs/heads/job'), { force: true });
    for (let i = 0; i < files; i += 1) {
      write(root, `src/bulk/file${i}.ts`, `export const value${i} = ${i};\n`);
    }
    return root;
  }

  function run(root: string, extra: Record<string, string> = {}) {
    const env = { ...gitFreeEnv(), ...extra };
    for (const key of Object.keys(env)) if (key.endsWith('_LAND_BASE')) delete env[key];
    return spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes'], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 60_000,
    });
  }

  it('refuses with the reason when the changed set is above the stated size', () => {
    const root = squashedFixture(12);

    const result = run(root, { LAND_GATE_MAX_CHANGED: '10' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/changed since/);
    expect(result.stderr).toMatch(/LAND_GATE_MAX_CHANGED/);
    expect(result.stdout).not.toContain('vault-jest');
  });

  it('plans the lanes when the changed set is at the stated size', () => {
    const root = squashedFixture(2);

    const result = run(root, { LAND_GATE_MAX_CHANGED: '10' });

    expect(result.status).toBe(0);
  });

  it('names only test binaries the tree has in the vault Rust filter', () => {
    const root = fixture();
    const tests = 'modules/veloqrs/rust/veloqrs/tests';
    write(root, `${tests}/present.rs`, 'fn t() {}\n');
    write(root, `${tests}/gone.rs`, 'fn t() {}\n');
    write(
      root,
      'modules/veloqrs/rust/veloqrs/Cargo.toml',
      [
        '[[test]]',
        'name = "present"',
        'path = "tests/present.rs"',
        '',
        '[[test]]',
        'name = "gone"',
        'path = "tests/gone.rs"',
        '',
      ].join('\n')
    );
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '-m', 'Add binaries'], root);
    runGit(['checkout', '-q', '-b', 'job2'], root);
    write(root, `${tests}/present.rs`, 'fn t2() {}\n');
    runGit(['add', '-A'], root);
    runGit(['commit', '-q', '-m', 'Touch'], root);
    rmSync(join(root, tests, 'gone.rs'));

    const result = run(root);

    expect(result.status).toBe(0);
    const vault = result.stdout.split('\n').find((l) => l.startsWith('vault-rust: '));
    expect(vault).toContain('binary(present)');
    expect(vault).not.toContain('binary(gone)');
  });
});
