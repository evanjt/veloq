import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from './gitFixture';

/** A script's exit status, with `output` the two streams joined as `stdout` then `stderr`. */
export type ScriptResult = { status: number; output: string; stdout: string; stderr: string };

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

type RunOptions = { cwd?: string; env?: NodeJS.ProcessEnv };

/** Runs `command` with `args` and returns its exit status with stdout and stderr joined. */
export function runCommand(
  command: string,
  args: string[] = [],
  { cwd, env = gitFreeEnv() }: RunOptions = {}
): ScriptResult {
  const run = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = run.stdout ?? '';
  const stderr = run.stderr ?? '';
  return { status: run.status as number, output: `${stdout}${stderr}`, stdout, stderr };
}

/** Runs a node script and returns its exit status with stdout and stderr joined. */
export function runScript(
  script: string,
  args: string[] = [],
  options: RunOptions = {}
): ScriptResult {
  return runCommand('node', [script, ...args], options);
}

/** The text of a file a script wrote into a fixture, or of a repository file copied into one. */
export function fileText(path: string): string {
  return readFileSync(path, 'utf8');
}
