/**
 * Scenario: a fix adds a per-bug file, a second file beside a unit's own, or a test that matches
 * a source file's text, and the suite grows back.
 *
 * Expected behaviour: the guard refuses each, naming where the cases go, accepts a contract that
 * reads source, and holds the file count at its ceiling.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-test-placement.mjs');
const roots: string[] = [];

const ZERO = {
  appJestFiles: 99,
  bugsFiles: 0,
  secondHomeFiles: 0,
  sourceReadingFiles: 0,
};

function run(
  files: Record<string, string>,
  ceilings: Record<string, number> = ZERO
): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'test-placement-'));
  roots.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  const all = {
    'config/suite-ceilings.json': JSON.stringify(ceilings),
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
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

const body = `import { GizmoPanel } from '@/features/gizmo/components/GizmoPanel';\nit('a', () => {});\n`;

it('refuses a new file under bugs', () => {
  const { status, output } = run({
    'src/__tests__/bugs/widgetSpins.test.ts': `it('a', () => {});`,
  });
  expect(status).toBe(1);
  expect(output).toContain('src/__tests__/bugs/widgetSpins.test.ts');
});

it('refuses a second file for a unit, naming the first', () => {
  const { status, output } = run({
    'src/__tests__/components/gizmoPanel.test.tsx': body,
    'src/__tests__/components/gizmoPanelWide.test.tsx': body,
  });
  expect(status).toBe(1);
  expect(output).toContain('gizmoPanelWide.test.tsx is a second file');
  expect(output).toContain('src/__tests__/components/gizmoPanel.test.tsx');
});

it('refuses a second home for one stem in another root', () => {
  const { status, output } = run({
    'src/__tests__/lib/spinTable.test.ts': `it('a', () => {});`,
    'src/features/gizmo/__tests__/spinTable.test.ts': `it('a', () => {});`,
  });
  expect(status).toBe(1);
  expect(output).toContain('is a second file');
});

it('accepts a mock split and an upgrade test beside the unit file', () => {
  const { status } = run({
    'src/__tests__/components/gizmoPanel.test.tsx': body,
    'src/__tests__/components/gizmoPanelCold.test.tsx': `${body}jest.resetModules();\n`,
    'src/__tests__/components/gizmoPanelUpgrade.test.tsx': body,
  });
  expect(status).toBe(0);
});

it('accepts a second file that opens by naming the mock that splits it, and refuses a bare comment', () => {
  const home = { 'src/__tests__/components/gizmoPanel.test.tsx': body };
  const declared = run({
    ...home,
    'src/__tests__/components/gizmoPanelWide.test.tsx': `// Mock split: react-i18next is real here\n${body}`,
  });
  expect(declared.status).toBe(0);
  const bare = run({
    ...home,
    'src/__tests__/components/gizmoPanelWide.test.tsx': `// Mock split:\n${body}`,
  });
  expect(bare.status).toBe(1);
});

it('refuses an app test that reads a source file and accepts a contract', () => {
  const read = `import { readFileSync } from 'fs';\nreadFileSync('src/features/gizmo/lib/spin.ts', 'utf8');\n`;
  const refused = run({ 'src/__tests__/lib/gizmoSpin.test.ts': read });
  expect(refused.status).toBe(1);
  expect(refused.output).toContain('src/__tests__/lib/gizmoSpin.test.ts reads');
  expect(run({ 'src/__tests__/contracts/gizmoSpin.test.ts': read }).status).toBe(0);
});

it('refuses a tree one file over the ceiling and accepts one under it', () => {
  const two = {
    'src/__tests__/lib/alpha.test.ts': `it('a', () => {});`,
    'src/__tests__/lib/beta.test.ts': `it('a', () => {});`,
  };
  const over = run(two, { ...ZERO, appJestFiles: 1 });
  expect(over.status).toBe(1);
  expect(over.output).toContain('appJestFiles is 2, over its ceiling of 1');
  expect(run(two, { ...ZERO, appJestFiles: 3 }).status).toBe(0);
});
