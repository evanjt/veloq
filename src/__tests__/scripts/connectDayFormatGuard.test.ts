/**
 * Scenario: a connect page writes a day in a table cell, an axis or a palette row by slicing an
 * ISO string, so one page shows ISO days beside days written in the page locale.
 *
 * Expected behaviour: the guard refuses an ISO day slice outside the day formatter and the
 * timeline key, accepts the formatter itself and a key on its list, and refuses a list entry
 * that no line matches any longer.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-connect-day-format.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-day-format-'));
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

it('refuses a page cell that prints the ISO day of an activity', () => {
  const { status, output } = run({
    'web/connect/pages/Feed.tsx': `const cell = (card) => String(card.startDateLocal).slice(0, 10);`,
  });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/Feed.tsx:1');
});

it('refuses an axis label written from toISOString', () => {
  const { status, output } = run({
    'web/connect/pages/InsightsPane.tsx': `const label = (s) => new Date(s * 1000).toISOString().slice(0, 10);`,
  });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/InsightsPane.tsx');
});

it('accepts the day formatter and the timeline key, which own the ISO writing', () => {
  const { status } = run({
    'web/connect/format.ts': `export const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);`,
    'web/connect/map/view.ts': `export const isoDay = (s) => new Date(s * 1000).toISOString().slice(0, 10);`,
  });
  expect(status).toBe(0);
});

it('accepts a key the list names, and a page that writes its day through the formatter', () => {
  const { status } = run({
    'web/connect/fitness.ts': `export const dayOfWall = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10); // true-instant`,
    'web/connect/pages/Feed.tsx': `const cell = (card) => dayTextOf(card.startDateLocal);`,
  });
  expect(status).toBe(0);
});

it('refuses a list entry that no line matches any longer', () => {
  const { status, output } = run({
    'web/connect/fitness.ts': `export const other = 1;`,
  });
  expect(status).toBe(1);
  expect(output).toContain('no line matches');
});
