/**
 * Scenario: a fix adds a guard to the landing set, or a merge leaves a guard
 * behind, and the set's count drifts from the ceiling its guard count is held at.
 *
 * Expected behaviour: the guard refuses a landing set over its ceiling, naming the
 * ceiling and the count, accepts a set at or under it, and counts only the kinds
 * a landing runs.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-guard-count.mjs');
const roots: string[] = [];

type Fixture = { name: string; kind: string; cmd: string[]; catches: string };

function guard(name: string, kind: string): Fixture {
  return {
    name,
    kind,
    cmd: ['true'],
    catches: 'a fixture guard that exists only to be counted by the guard-count ceiling',
  };
}

function run(guards: Fixture[], ceiling: number | undefined): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'guard-count-'));
  roots.push(root);
  const ceilings = ceiling === undefined ? {} : { guards: ceiling };
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config/suite-ceilings.json'), JSON.stringify(ceilings));
  writeFileSync(join(root, 'guards.json'), JSON.stringify(guards));
  try {
    const output = execFileSync(
      'node',
      [SCRIPT, '--root', root, '--guards', join(root, 'guards.json')],
      { encoding: 'utf8', env: gitFreeEnv(), stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const TWO = [guard('fixture-one', 'correctness'), guard('fixture-two', 'style')];

it('refuses a landing set over its ceiling, naming the ceiling and the count', () => {
  const { status, output } = run([...TWO, guard('fixture-three', 'style')], 2);
  expect(status).toBe(1);
  expect(output).toContain('guards is 3, over its ceiling of 2');
});

it('accepts a landing set at its ceiling', () => {
  const { status } = run(TWO, 2);
  expect(status).toBe(0);
});

it('accepts a landing set under its ceiling and says to lower it', () => {
  const { status, output } = run([guard('fixture-one', 'correctness')], 2);
  expect(status).toBe(0);
  expect(output).toContain('Lower the ceiling to 1');
});

it('does not count a guard the landing set does not run', () => {
  const { status } = run([...TWO, guard('fixture-env', 'environment')], 2);
  expect(status).toBe(0);
});

it('refuses a ceiling file with no guards key', () => {
  const { status, output } = run(TWO, undefined);
  expect(status).toBe(1);
  expect(output).toContain('has no integer for guards');
});
