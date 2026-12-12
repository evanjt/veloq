/**
 * Scenario: a connect page sets `target="_blank"` on its own anchor, so a link opens a new tab
 * with no icon and no words for a screen reader.
 *
 * Expected behaviour: the guard refuses it outside `web/connect/ui/` and accepts the kit's own
 * `ExternalLink` and a page that opens nothing in a new tab.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-source-rules.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-new-tab-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: root, env: gitFreeEnv() });
  try {
    const output = execFileSync('node', [SCRIPT, '--rule', 'connect-new-tab', '--root', root], {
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

it('refuses a page anchor that opens a new tab', () => {
  const { status, output } = run({
    'web/connect/pages/Docs.tsx': `export const A = () => <a href="https://x.test" target="_blank">x</a>;`,
  });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/Docs.tsx');
});

it('refuses a spread that sets the target', () => {
  const { status } = run({
    'web/connect/GarminPane.tsx': `const p = { target: '_blank' };`,
  });
  expect(status).toBe(1);
});

it('accepts the kit and a page with no new tab', () => {
  const { status } = run({
    'web/connect/ui/Button.tsx': `export const A = () => <a target="_blank" />;`,
    'web/connect/pages/Home.tsx': `export const A = () => <a href="#/">home</a>;`,
  });
  expect(status).toBe(0);
});
