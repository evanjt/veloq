/**
 * Scenario: a connect page sets a `data-*` state flag on an element and nothing styles, tests or
 * looks it up, so the state is set and never shown.
 *
 * Expected behaviour: the guard refuses a flag with no reader and accepts one a connect
 * stylesheet or a test selector names.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-connect-data-attributes.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-data-attributes-'));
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

const PANEL = `export const A = ({ busy }) => <div data-busy={busy || undefined} />;`;

it('refuses a flag that nothing reads', () => {
  const { status, output } = run({ 'web/connect/pages/Panel.tsx': PANEL });
  expect(status).toBe(1);
  expect(output).toContain('data-busy');
  expect(output).toContain('web/connect/pages/Panel.tsx');
});

it('accepts a flag a stylesheet selects', () => {
  const { status } = run({
    'web/connect/pages/Panel.tsx': PANEL,
    'web/connect/pages/panel.css': `.panel[data-busy] { opacity: 0.5; }`,
  });
  expect(status).toBe(0);
});

it('accepts a flag a test selector names', () => {
  const { status } = run({
    'web/connect/pages/Panel.tsx': PANEL,
    'src/__tests__/panel.test.tsx': `expect(node.props['data-busy']).toBe(true);`,
  });
  expect(status).toBe(0);
});

it('accepts a flag another file looks up', () => {
  const { status } = run({
    'web/connect/pages/Panel.tsx': PANEL,
    'web/connect/pages/read.ts': `const busy = el.dataset.busy;`,
  });
  expect(status).toBe(0);
});

it('accepts a page that sets no flag', () => {
  const { status } = run({ 'web/connect/pages/Home.tsx': `export const A = () => <div />;` });
  expect(status).toBe(0);
});
