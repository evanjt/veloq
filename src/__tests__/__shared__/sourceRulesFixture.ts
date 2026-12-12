import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { removeTrees, runScript, writeTree } from './scriptFixture';

export const ROOT = join(__dirname, '../../..');
const SCRIPT = join(ROOT, 'scripts/lint-source-rules.mjs');

/** Removes every fixture tree the calling suite made; run it from `afterAll`. */
export const removeFixtures = removeTrees;

export function fixture(files: Record<string, string>): string {
  return writeTree(files, { prefix: 'source-rules-' });
}

export function runRule(rule: string, root: string): { status: number; output: string } {
  return runRules([rule], root);
}

/** The merged guard over the named rules, or over every rule when none is named. */
export function runRules(
  rules: string[],
  root: string,
  extra: string[] = []
): { status: number; output: string } {
  const args = [...rules.flatMap((rule) => ['--rule', rule]), '--root', root, ...extra];
  return runScript(SCRIPT, args, { cwd: ROOT });
}

export const real = (path: string) => readFileSync(join(ROOT, path), 'utf8');
