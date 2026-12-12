import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from './gitFixture';

export type ScriptResult = { status: number; output: string };

const trees: string[] = [];

/** Removes every tree `writeTree` made; run it from `afterAll`. */
export function removeTrees(): void {
  for (const root of trees.splice(0)) rmSync(root, { recursive: true, force: true });
}

/**
 * Writes `files` (path to contents) under a new temporary directory and returns
 * it. With `repo`, the tree is also made a git repository with its files staged.
 */
export function writeTree(
  files: Record<string, string>,
  { prefix = 'script-fixture-', repo = true }: { prefix?: string; repo?: boolean } = {}
): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  trees.push(root);
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  if (repo) initFixtureRepo(root);
  return root;
}

/** Runs a node script and returns its exit status with stdout and stderr joined. */
export function runScript(
  script: string,
  args: string[] = [],
  { cwd, env = gitFreeEnv() }: { cwd?: string; env?: NodeJS.ProcessEnv } = {}
): ScriptResult {
  try {
    const output = execFileSync('node', [script, ...args], {
      cwd,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}
