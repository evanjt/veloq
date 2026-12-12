/**
 * Scenario: each chart file set its own literal height, so a plot's size followed the file it was
 * written in and not the chart's job.
 *
 * Expected behaviour: the guard fails a numeric height on a chart, plot, sparkline or skeleton
 * element, a chart height constant set to a number and a chart's height parameter defaulted to
 * one, unless the baseline records the file at that count. It passes a height read from the
 * `chartHeight` family, and fails a baseline that has fallen behind the tree.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-chart-heights.mjs');

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function fixture(files: Record<string, string>, sites: Record<string, number> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'chart-heights-'));
  roots.push(root);
  const all = { ...files, 'baseline.json': JSON.stringify({ sites, reasons: {} }) };
  for (const [path, contents] of Object.entries(all)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  initFixtureRepo(root);
  return root;
}

function runGuard(root: string): { status: number | null; output: string } {
  const run = spawnSync(
    'node',
    [SCRIPT, '--root', root, '--baseline', join(root, 'baseline.json')],
    {
      cwd: root,
      env: gitFreeEnv(),
      encoding: 'utf8',
    }
  );
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

it('fails a numeric height on a chart element', () => {
  const root = fixture({
    'src/features/kites/Screen.tsx': 'export const a = <LiftChart data={d} height={220} />;\n',
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/features/kites/Screen.tsx  1, baseline 0  (lines 1)');
});

it('fails a skeleton and a plot height', () => {
  const root = fixture({
    'src/features/kites/Screen.tsx':
      'export const a = <ChartSkeleton height={180} />;\nexport const b = <LiftPlot plotHeight={90} />;\n',
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('(lines 1, 2)');
});

it('fails a chart height constant set to a number, and one set to a sum', () => {
  const root = fixture({
    'src/features/kites/lib/size.ts':
      'const CHART_HEIGHT = 180;\nexport const LANE_PLOT_HEIGHT = 40 + 16;\n',
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/features/kites/lib/size.ts  2, baseline 0');
});

it('fails a defaulted height parameter in a chart file and not in another', () => {
  const root = fixture({
    'src/features/kites/LiftChart.tsx':
      'export function LiftChart({ height = 200 }) { return null; }\n',
    'src/features/kites/Panel.tsx': 'export function Panel({ height = 200 }) { return null; }\n',
  });

  const { status, output } = runGuard(root);

  expect(status).toBe(1);
  expect(output).toContain('src/features/kites/LiftChart.tsx');
  expect(output).not.toContain('Panel.tsx');
});

it('passes a height read from the chartHeight family and a non-chart element', () => {
  const root = fixture({
    'src/features/kites/Screen.tsx':
      'export const a = <LiftChart height={chartHeight.trend} />;\nexport const b = <View height={40} />;\nconst CHART_HEIGHT = chartHeight.trend;\n',
    'src/theme/chartConstants.ts':
      'export const chartHeight = { spark: 24 };\nconst PLOT_HEIGHT = 1;\n',
  });

  const { status } = runGuard(root);

  expect(status).toBe(0);
});

it('passes a site the baseline records and fails a baseline above the tree', () => {
  const files = {
    'src/features/kites/Screen.tsx': 'export const a = <LiftChart height={220} />;\n',
  };

  expect(runGuard(fixture(files, { 'src/features/kites/Screen.tsx': 1 })).status).toBe(0);

  const behind = runGuard(fixture(files, { 'src/features/kites/Screen.tsx': 2 }));
  expect(behind.status).toBe(1);
  expect(behind.output).toContain('beaten its baseline');
});

it('ignores tests', () => {
  const root = fixture({
    'src/features/kites/__tests__/Screen.test.tsx':
      'export const a = <LiftChart height={220} />;\n',
  });

  expect(runGuard(root).status).toBe(0);
});
