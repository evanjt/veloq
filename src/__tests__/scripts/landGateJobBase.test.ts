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
