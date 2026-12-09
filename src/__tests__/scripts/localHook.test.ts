/**
 * Scenario: the committed hooks run from .husky, so a check a machine installs under the
 * repository's own hooks directory never runs, and a commit carrying a name that check refuses
 * goes through unchallenged.
 * Expected behaviour: `scripts/run-local-hook.sh pre-commit` runs `<git common dir>/hooks/
 * local-pre-commit` when one exists, from the main checkout and from a worktree alike, passes on
 * its exit code, and does nothing when there is none.
 */

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const SCRIPT = join(ROOT, 'scripts/run-local-hook.sh');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function repository(): string {
  const root = mkdtempSync(join(tmpdir(), 'local-hook-'));
  roots.push(root);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'notes.txt'), 'orchard\n');
  runGit(['init', '-q', '-b', 'main'], repo);
  runGit(['add', '-A'], repo);
  runGit(['commit', '-q', '-m', 'Base'], repo);
  return repo;
}

function installCheck(repo: string, body: string, mode = 0o755): void {
  mkdirSync(join(repo, '.git/hooks'), { recursive: true });
  const path = join(repo, '.git/hooks/local-pre-commit');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, mode);
}

function run(cwd: string, ...args: string[]) {
  return spawnSync('sh', [SCRIPT, 'pre-commit', ...args], {
    cwd,
    env: gitFreeEnv(),
    encoding: 'utf8',
    timeout: 30_000,
  });
}

describe('the local hook runner', () => {
  it('refuses when the local check refuses, with its output', () => {
    const repo = repository();
    installCheck(repo, 'echo "refused: pear"; exit 3');

    const result = run(repo);

    expect(result.status).toBe(3);
    expect(result.stdout).toContain('refused: pear');
  });

  it('passes the hook arguments through and passes when the check passes', () => {
    const repo = repository();
    installCheck(repo, 'echo "args: $*"; exit 0');

    const result = run(repo, 'one', 'two');

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('args: one two');
  });

  it("runs the main checkout's check from a worktree", () => {
    const repo = repository();
    installCheck(repo, 'exit 4');
    const tree = join(repo, '..', 'tree');
    runGit(['worktree', 'add', '-q', '-b', 'side', tree], repo);

    expect(run(tree).status).toBe(4);
  });

  it('does nothing when there is no local check', () => {
    const repo = repository();

    const result = run(repo);

    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe('');
  });

  it('refuses a check that is present but not executable', () => {
    const repo = repository();
    installCheck(repo, 'exit 0', 0o644);

    const result = run(repo);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('not executable');
  });
});
