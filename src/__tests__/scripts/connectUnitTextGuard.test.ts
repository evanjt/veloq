/**
 * Scenario: a connect page ends a weight, a temperature or a climb with a literal metric unit,
 * so an athlete who reads imperial sees it in kilograms or Celsius.
 *
 * Expected behaviour: the guard refuses a hand-written kg or °C template, a metric unit field
 * and a whole(..., 'm') call outside the formatter, and accepts the formatter itself and a page
 * that writes through it.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-connect-unit-text.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-unit-text-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: root, env: gitFreeEnv() });
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it.each([
  'const cell = (kg: number) => `${kg} kg`;',
  'const cell = (c: number) => `${Math.round(c)} °C`;',
  "const lane = { unit: 'kg' };",
  "const text = whole(climb, 'm');",
])('refuses %p in a page', (line) => {
  const { status, output } = run({ 'web/connect/pages/Feed.tsx': line });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/Feed.tsx:1');
});

it('accepts the formatter itself and a page that writes through it', () => {
  const { status } = run({
    'web/connect/format.ts': "export const weightUnit = () => 'kg'; const x = `${1} kg`;",
    'web/connect/pages/Feed.tsx': "const cell = (kg: number) => weight(kg) ?? '';",
  });
  expect(status).toBe(0);
});
