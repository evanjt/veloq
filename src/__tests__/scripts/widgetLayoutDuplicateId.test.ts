/**
 * Scenario: a widget layout declares one id on two views, so a RemoteViews call that names the
 * id reaches only the first and the second never draws or answers a press.
 *
 * Expected behaviour: the guard refuses a layout that repeats an id and accepts the tree's own.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const REPO = join(__dirname, '../../..');
const SCRIPT = join(REPO, 'scripts/lint-widget-layouts.mjs');
const roots: string[] = [];

function layout(ids: string[]): string {
  const views = ids
    .map(
      (id) =>
        `  <TextView android:id="@+id/${id}" android:layout_width="wrap_content" android:layout_height="wrap_content" />`
    )
    .join('\n');
  return `<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android">\n${views}\n</FrameLayout>`;
}

function run(
  files: Record<string, string>,
  copies: string[] = []
): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'widget-layout-ids-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  for (const rel of copies) cpSync(join(REPO, rel), join(root, rel), { recursive: true });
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

it('refuses a layout that declares one id twice', () => {
  const { status, output } = run({
    'widget/android/res/layout/widget_demo.xml': layout(['sum_period', 'sum_value', 'sum_period']),
  });
  expect(status).toBe(1);
  expect(output).toContain('widget_demo.xml');
  expect(output).toContain('sum_period');
});

it('accepts a layout whose ids are each declared once', () => {
  const { status } = run({
    'widget/android/res/layout/widget_demo.xml': layout(['sum_period', 'sum_period_button']),
  });
  expect(status).toBe(0);
});

it('accepts the same id in two layouts', () => {
  const { status } = run({
    'widget/android/res/layout/widget_a.xml': layout(['sum_period']),
    'widget/android/res/layout/widget_b.xml': layout(['sum_period']),
  });
  expect(status).toBe(0);
});

it("accepts the tree's own layouts", () => {
  // A copy under a fixture root: the runner lists the guard, so a run over the checkout is refused.
  const res = 'widget/android/res';
  const layouts = readdirSync(join(REPO, res), { recursive: true, encoding: 'utf8' });
  expect(layouts.some((rel) => rel.endsWith('.xml'))).toBe(true);
  const { status, output } = run({}, [res]);
  expect({ status, output }).toEqual({ status: 0, output: expect.any(String) });
});
