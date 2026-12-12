import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';
import { execFileSync as execFileSyncFormatStagedWithoutMapfile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = path.resolve(__dirname, '../../../scripts/format-staged.sh');

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: repo, env: gitFreeEnv(), encoding: 'utf8' });
}

function fixture(): string {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'format-staged-'));
  git(repo, 'init', '-q');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'test');
  fs.mkdirSync(path.join(repo, 'config'));
  fs.writeFileSync(path.join(repo, 'config/.prettierrc'), '{}\n');
  fs.writeFileSync(path.join(repo, 'config/.prettierignore'), '');
  // A stand-in prettier: rewrites each .ts or .tsx argument to a known body.
  const bin = path.join(repo, 'node_modules/.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, 'prettier'),
    '#!/bin/sh\nfor a in "$@"; do case "$a" in *.ts|*.tsx) printf "formatted\\n" > "$a";; esac; done\n',
    { mode: 0o755 }
  );
  fs.mkdirSync(path.join(repo, 'src/app/(tabs)'), { recursive: true });
  for (const f of ['src/whole.ts', 'src/app/(tabs)/partial.tsx']) {
    fs.writeFileSync(path.join(repo, f), 'original\n');
  }
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'base');
  return repo;
}

const SCRIPTFormatStagedWithoutMapfile = join(__dirname, '../../../scripts/format-staged.sh');

const roots: string[] = [];

function checkout(): string {
  const root = mkdtempSync(join(tmpdir(), 'format-staged-'));
  roots.push(root);
  runGit(['init', '-q'], root);
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'config'));
  mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true });
  const prettier = join(root, 'node_modules', '.bin', 'prettier');
  writeFileSync(
    prettier,
    '#!/usr/bin/env bash\nfor a in "$@"; do [ -f "$a" ] && echo formatted >> "$a"; done\nexit 0\n'
  );
  chmodSync(prettier, 0o755);
  writeFileSync(join(root, 'config', '.prettierrc'), '{}\n');
  writeFileSync(join(root, 'config', '.prettierignore'), '');
  return root;
}

function withoutMapfile(root: string): string {
  const file = join(root, 'no-mapfile.sh');
  writeFileSync(file, 'enable -n mapfile\n');
  return file;
}

function run(root: string): void {
  execFileSyncFormatStagedWithoutMapfile('bash', [SCRIPTFormatStagedWithoutMapfile], {
    cwd: root,
    encoding: 'utf8',
    env: { ...gitFreeEnv(), BASH_ENV: withoutMapfile(root) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Scenario: the pre-commit formatter backed every commit up into `git stash`, one
 * stack shared by every worktree, so two trees committing together could take or
 * drop each other's entry.
 * Expected behaviour: formatting a commit writes and restages the fully staged
 * files, leaves a file with unstaged edits untouched, and never touches the stash.
 */

describe('format-staged.sh', () => {
  let repo: string;

  beforeEach(() => {
    repo = fixture();
    fs.writeFileSync(path.join(repo, 'src/whole.ts'), 'changed\n');
    fs.writeFileSync(path.join(repo, 'src/app/(tabs)/partial.tsx'), 'staged\n');
    git(repo, 'add', 'src/whole.ts', 'src/app/(tabs)/partial.tsx');
    fs.writeFileSync(path.join(repo, 'src/app/(tabs)/partial.tsx'), 'staged\nunstaged\n');
    // An entry another worktree left, which the formatter must not touch.
    git(repo, 'stash', 'store', '-m', 'another tree', git(repo, 'stash', 'create').trim());
  });

  afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

  it('formats and restages a fully staged file', () => {
    execFileSync(SCRIPT, { cwd: repo, env: gitFreeEnv(), stdio: 'pipe' });
    expect(git(repo, 'show', ':src/whole.ts')).toBe('formatted\n');
  });

  it('leaves a file with unstaged edits as it is, staged and on disk', () => {
    execFileSync(SCRIPT, { cwd: repo, env: gitFreeEnv(), stdio: 'pipe' });
    expect(git(repo, 'show', ':src/app/(tabs)/partial.tsx')).toBe('staged\n');
    expect(fs.readFileSync(path.join(repo, 'src/app/(tabs)/partial.tsx'), 'utf8')).toBe(
      'staged\nunstaged\n'
    );
  });

  it('leaves the shared stash exactly as it found it', () => {
    const before = git(repo, 'stash', 'list', '--format=%H %gs');
    execFileSync(SCRIPT, { cwd: repo, env: gitFreeEnv(), stdio: 'pipe' });
    expect(git(repo, 'stash', 'list', '--format=%H %gs')).toBe(before);
  });

  it('formats a staged path git would quote, one with a non-ASCII character', () => {
    fs.writeFileSync(path.join(repo, 'src/café.ts'), 'accented\n');
    git(repo, 'add', 'src/café.ts');
    execFileSync(SCRIPT, { cwd: repo, env: gitFreeEnv(), stdio: 'pipe' });
    expect(git(repo, 'show', ':src/café.ts')).toBe('formatted\n');
  });

  it('does nothing when no TypeScript under src is staged', () => {
    git(repo, 'reset', '-q');
    expect(() =>
      execFileSync(SCRIPT, { cwd: repo, env: gitFreeEnv(), stdio: 'pipe' })
    ).not.toThrow();
    expect(git(repo, 'diff', '--cached', '--name-only')).toBe('');
  });
});

describe('formatStagedWithoutMapfile', () => {
  /**
   * Scenario: bash 3.2, the shell macOS ships, has no `mapfile`. The format step
   * of the pre-commit hook ran under it, reported "command not found" and carried
   * on, so a commit formatted nothing.
   *
   * Expected behaviour: with `mapfile` unavailable the staged TypeScript is still
   * formatted and restaged, and a file with unstaged edits is still left alone.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  /** A repository whose prettier appends a marker line to each file it is given. */

  describe('format-staged without mapfile', () => {
    it('formats and restages a staged file', () => {
      const root = checkout();
      writeFileSync(join(root, 'src', 'a.ts'), 'const a=1\n');
      runGit(['add', 'src/a.ts'], root);
      run(root);
      expect(readFileSync(join(root, 'src', 'a.ts'), 'utf8')).toContain('formatted');
      expect(runGit(['diff', '--cached', '--', 'src/a.ts'], root)).toContain('formatted');
    });

    it('leaves a file with unstaged edits alone', () => {
      const root = checkout();
      writeFileSync(join(root, 'src', 'b.ts'), 'const b=1\n');
      runGit(['add', 'src/b.ts'], root);
      writeFileSync(join(root, 'src', 'b.ts'), 'const b=2\n');
      run(root);
      expect(readFileSync(join(root, 'src', 'b.ts'), 'utf8')).not.toContain('formatted');
    });

    it('does nothing when no TypeScript is staged', () => {
      const root = checkout();
      expect(() => run(root)).not.toThrow();
    });
  });
});
