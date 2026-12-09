/**
 * Scenario: a job's checkout keeps a local `main` far behind the commit the job's branch was
 * made at, so the merge base with `main` reaches every file changed since, and the gate planned
 * lanes for thousands of unrelated files.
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
  write(root, 'modules/veloqrs/rust/veloqrs/src/lib.rs', 'pub fn elsewhere() {}\n');
  mkdirSync(join(root, 'scripts'));
  cpSync(join(ROOT, 'scripts/land-gate.sh'), join(root, 'scripts/land-gate.sh'));
  cpSync(join(ROOT, 'scripts/bounded-step.sh'), join(root, 'scripts/bounded-step.sh'));
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Work landed since main'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  return root;
}

/** A land base left in the environment would stand in for the fixture's own. */
function withoutLandBase(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  for (const key of Object.keys(env)) if (key.endsWith('_LAND_BASE')) delete env[key];
  return env;
}

function lanes(root: string): string[] {
  const run = spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes'], {
    cwd: root,
    env: withoutLandBase(gitFreeEnv()),
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(run.status).toBe(0);
  return run.stdout.split('\n').filter(Boolean);
}

describe('the job gate takes its base from the branch', () => {
  it('names only the files the branch changed when main is behind its start', () => {
    const root = fixture();

    expect(lanes(root)).toEqual(['types', 'guards', 'jest', 'jest: scripts/land-jest.sh']);
  });

  it('falls back to the merge base with main when the branch has no reflog', () => {
    const root = fixture();
    rmSync(join(root, '.git/logs/refs/heads/job'), { force: true });

    expect(lanes(root)).toContain('rust-check');
  });
});

describe('the landing gate takes its base from the landing', () => {
  it('judges every file changed since the landing base it is given', () => {
    const root = fixture();
    const run = spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes'], {
      cwd: root,
      env: { ...withoutLandBase(gitFreeEnv()), VELOQ_LAND_BASE: 'main' },
      encoding: 'utf8',
      timeout: 60_000,
    });

    expect(run.status).toBe(0);
    expect(run.stdout.split('\n').filter(Boolean)).toContain('rust-check');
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
    return spawnSync('sh', ['scripts/land-gate.sh', '--list-lanes'], {
      cwd: root,
      env: withoutLandBase({ ...gitFreeEnv(), ...extra }),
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
    expect(result.stdout).toBe('');
  });

  it('plans the lanes when the changed set is at the stated size', () => {
    const root = squashedFixture(2);

    const result = run(root, { LAND_GATE_MAX_CHANGED: '10' });

    expect(result.status).toBe(0);
  });
});
