/**
 * Scenario: the pre-commit hook ran `npm run lint`, which lints the whole working tree at zero
 * warnings. A finding in a file nobody touched then blocked every commit in every worktree, so
 * one warning on main stopped an unrelated build's commit.
 *
 * Expected behaviour: the pre-commit lint judges only the files the commit stages, read from the
 * index. A finding in an untouched file passes, a finding in a staged file fails, and an unstaged
 * edit beside a staged file is neither linted nor blamed. The whole-tree `npm run lint` stays for
 * anyone who asks for it.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/check-staged-lint.sh');

/** Clean under the fixture's config: no warnings, no errors. */
const CLEAN = 'export const a = 1;\n';
/** One `no-unused-vars` warning, which the zero-warning lint refuses. */
const WARNING = 'const unused = 1;\nexport const b = 2;\n';

const CONFIG = `module.exports = [
  {
    files: ['**/*.js'],
    rules: { 'no-unused-vars': 'warn' },
  },
];
`;

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, files: Record<string, string>): void {
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
}

/**
 * A repository whose first commit holds `committed`, with `staged` staged on top of it. The
 * fixture has no `node_modules`, so the script borrows this repository's eslint.
 */
function fixture(committed: Record<string, string>, staged: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'staged-lint-'));
  roots.push(root);
  write(root, { 'eslint.config.js': CONFIG, ...committed });
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['config', 'user.email', 'fixture@example.com'], root);
  runGit(['config', 'user.name', 'Fixture'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '--no-verify', '-m', 'Base'], root);
  write(root, staged);
  for (const path of Object.keys(staged)) runGit(['add', path], root);
  return root;
}

function run(cwd: string): { status: number; output: string } {
  try {
    const output = execFileSync('sh', [SCRIPT], {
      cwd,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), VELOQ_STAGED_LINT_REPO: REPO },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

it('passes when a warning sits in an untouched file and the staged file is clean', () => {
  const root = fixture({ 'staged.js': CLEAN, 'untouched.js': WARNING });
  write(root, { 'staged.js': 'export const a = 2;\n' });
  runGit(['add', 'staged.js'], root);

  expect(run(root).status).toBe(0);
});

it('fails when the staged file carries the warning', () => {
  const root = fixture({ 'staged.js': CLEAN }, { 'staged.js': WARNING });

  const { status, output } = run(root);

  expect(status).not.toBe(0);
  expect(output).toContain('staged.js');
});

it('judges the staged contents, so an unstaged edit cannot hide a warning the commit holds', () => {
  const root = fixture({ 'staged.js': CLEAN }, { 'staged.js': WARNING });
  write(root, { 'staged.js': CLEAN });

  expect(run(root).status).not.toBe(0);
});

it('ignores an unstaged edit that introduces a warning to a staged clean file', () => {
  const root = fixture({ 'staged.js': CLEAN }, { 'staged.js': CLEAN });
  write(root, { 'staged.js': WARNING });

  expect(run(root).status).toBe(0);
});

it('passes when nothing is staged', () => {
  const root = fixture({ 'untouched.js': WARNING });

  expect(run(root).status).toBe(0);
});
