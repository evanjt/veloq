/**
 * Scenario: the core Jest lane slows down over many landings.
 * Expected behaviour: no budget exists before ten runs, the budget is the median of the first ten
 * plus 20 %, and one item is filed when the median of the last five is over it, never two.
 */

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const MODULE = join(__dirname, '../../../scripts/lib/jestBudget.mjs');

/** Runs one expression of the module in Node, since Jest does not load ES modules here. */
function evaluate<T>(expression: string): T {
  const out = execFileSync(
    'node',
    [
      '--input-type=module',
      '-e',
      `import * as m from ${JSON.stringify(MODULE)}; console.log(JSON.stringify(${expression}))`,
    ],
    { encoding: 'utf8' }
  );
  return JSON.parse(out);
}
const judgeBudget = (runs: unknown[]) =>
  evaluate<{ budget: number | null; file: boolean }>(`m.judgeBudget(${JSON.stringify(runs)})`);
const slowestFiles = (files: unknown[]) =>
  evaluate<{ file: string }[]>(`m.slowestFiles(${JSON.stringify(files)})`);

const run = (cpu: number, filed = false) => ({ cpu, wall: cpu / 2, slowest: [], filed });
const steady = (n: number, cpu = 100) => Array.from({ length: n }, () => run(cpu));

it('has no budget before ten runs', () => {
  expect(judgeBudget(steady(9)).budget).toBeNull();
});

it('sets the budget at the median of the first ten plus 20 percent', () => {
  expect(judgeBudget(steady(10)).budget).toBeCloseTo(120);
});

it('files once when the last five runs have a median over the budget', () => {
  const slow = [...steady(10), ...steady(5, 150)];
  expect(judgeBudget(slow).file).toBe(true);
  const filed = slow.map((r, i) => (i === slow.length - 1 ? { ...r, filed: true } : r));
  expect(judgeBudget([...filed, run(160)]).file).toBe(false);
});

it('does not file for one slow run among five', () => {
  const runs = [...steady(10), ...steady(4), run(500)];
  expect(judgeBudget(runs).file).toBe(false);
});

it('names the ten slowest files, slowest first', () => {
  const files = Array.from({ length: 12 }, (_, i) => ({ file: `f${i}`, seconds: i }));
  const top = slowestFiles(files);
  expect(top).toHaveLength(10);
  expect(top[0].file).toBe('f11');
});
