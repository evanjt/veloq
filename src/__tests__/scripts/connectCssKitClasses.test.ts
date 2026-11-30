/**
 * Scenario: a connect page stylesheet restyles a kit component by its `ui-` class, so the
 * component's look is decided in two places and a kit change breaks the page rule silently.
 *
 * Expected behaviour: a `ui-` class in a selector is refused in a page stylesheet and in the kit's
 * own, a page class is accepted, and the kit's stylesheet may still name a bare element.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initFixtureRepo, gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-connect-css-elements.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-kit-classes-'));
  roots.push(root);
  for (const [name, css] of Object.entries(files)) {
    mkdirSync(join(root, 'web/connect', name, '..'), { recursive: true });
    writeFileSync(join(root, 'web/connect', name), css);
  }
  initFixtureRepo(root);
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
      env: gitFreeEnv(),
      encoding: 'utf8',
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

it('refuses a page rule that names a kit class', () => {
  const { status, output } = run({ 'pages/a.css': '.panel .ui-button {\n  gap: 0;\n}\n' });

  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/a.css:1 .panel .ui-button');
});

it('refuses a kit class nested inside :is()', () => {
  expect(run({ 'pages/a.css': '.t :is(.ui-card, .x) {\n  gap: 0;\n}\n' }).status).toBe(1);
});

it('refuses a kit stylesheet that names a ui- class', () => {
  const { status, output } = run({ 'ui/ui.css': '.ui-button {\n  gap: 0;\n}\n' });

  expect(status).toBe(1);
  expect(output).toContain('web/connect/ui/ui.css:1 .ui-button');
});

it('refuses a page rule that names a kit part by its data-kit attribute', () => {
  const { status, output } = run({
    'pages/a.css': ".panel [data-kit='table'] td {\n  gap: 0;\n}\n",
  });

  expect(status).toBe(1);
  expect(output).toContain("web/connect/pages/a.css:1 .panel [data-kit='table'] td");
});

it('accepts a page class and a kit stylesheet naming a bare element and its own part', () => {
  expect(
    run({
      'pages/a.css': '.panel-button {\n  gap: 0;\n}\n',
      'ui/table.css': "table {\n  gap: 0;\n}\n[data-kit='table'] th {\n  gap: 0;\n}\n",
    }).status
  ).toBe(0);
});

it('does not read a class that merely contains ui- in its name', () => {
  expect(
    run({ 'pages/a.css': '.quiz-card {\n  gap: 0;\n}\n.build-x {\n  gap: 0;\n}\n' }).status
  ).toBe(0);
});
