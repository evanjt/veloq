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
  toolingSourceReadingFiles: 0,
  misplacedFiles: 99,
};

function runWith(
  files: Record<string, string>,
  ceilings: Record<string, number>,
  extraArgs: string[]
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
    const output = execFileSync('node', [SCRIPT, '--root', root, ...extraArgs], {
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

/**
 * Runs the guard on a tree. Every ceiling not set by the case sits exactly on the tree's own
 * count, read off the guard's under-ceiling lines from a first run against a roomy set, so the
 * case is judged on its rules and not on the slack of the ceilings. A ceiling the case sets to
 * something other than the roomy value is kept as given.
 */
function run(
  files: Record<string, string>,
  ceilings: Record<string, number> = ZERO,
  extraArgs: string[] = []
): { status: number; output: string } {
  const probe = runWith(files, ZERO, extraArgs);
  const exact: Record<string, number> = { ...ZERO };
  for (const [, key, count] of probe.output.matchAll(/^(\w+) is (\d+), under its ceiling/gm)) {
    exact[key] = Number(count);
  }
  for (const [key, value] of Object.entries(ceilings)) {
    if (ZERO[key as keyof typeof ZERO] !== value) exact[key] = value;
  }
  return runWith(files, exact, extraArgs);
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

vaultIt('accepts a file whose unit is another module that shares the home file name', () => {
  const { status } = run({
    'src/__tests__/screens/settingsScreen.test.tsx': `import S from '@/app/settings';\nit('a', () => {});\n`,
    'src/__tests__/web/Settings.test.tsx': `import { SettingsPage } from '../../../web/connect/pages/Settings';\nit('a', () => {});\n`,
  });
  expect(status).toBe(0);
});

vaultIt(
  'accepts a file named for the unit it calls, which imports a collaborator named like another home',
  () => {
    const { status } = run({
      'src/__tests__/features/settings/components/BackupSection.test.tsx': `import { BackupSection } from '@/features/settings/components/BackupSection';\nimport { performBackup } from '@/features/settings/lib/backup';\nit('a', () => {});\n`,
      'src/__tests__/features/settings/lib/backup.test.ts': `import { performBackup } from '@/features/settings/lib/backup';\nit('a', () => {});\n`,
    });
    expect(status).toBe(0);
  }
);

vaultIt(
  'accepts a dom file beside a plain file of the same name, since they run in different projects',
  () => {
    const { status } = run({
      'src/__tests__/components/gizmoPanel.test.tsx': body,
      'src/__tests__/components/gizmoPanel.dom.test.tsx': body,
    });
    expect(status).toBe(0);
  }
);

vaultIt('refuses a vault file beside its core file for the same unit', () => {
  const { status, output } = run({
    'src/__tests__/components/gizmoPanel.test.tsx': body,
    'src/__tests__/components/gizmoPanel.vault.test.tsx': body,
  });
  expect(status).toBe(1);
  expect(output).toContain('gizmoPanel.vault.test.tsx is a second file');
});

it('accepts two files of one name that run different scripts', () => {
  const { status } = run({
    'src/__tests__/scripts/gizmoGuard.test.ts': `const GUARD = join(__dirname, '../../../scripts/check-gizmo.mjs');\nit('a', () => {});\n`,
    'src/__tests__/scripts/gizmoGuard.vault.test.ts': `const GUARD = join(__dirname, '../../../scripts/lint-gizmo.mjs');\nit('a', () => {});\n`,
  });
  expect(status).toBe(0);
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

it('counts a tooling suite that reads a script or workflow text under its own ceiling', () => {
  const read = `import { readFileSync } from 'fs';\nreadFileSync('scripts/gizmo-build.sh', 'utf8');\n`;
  const tree = { 'src/__tests__/scripts/gizmoBuild.test.ts': read };
  const refused = run(tree);
  expect(refused.status).toBe(1);
  expect(refused.output).toContain('toolingSourceReadingFiles is 1, over its ceiling of 0');
  expect(refused.output).toContain('src/__tests__/scripts/gizmoBuild.test.ts reads');
  expect(run(tree, { ...ZERO, toolingSourceReadingFiles: 1 }).status).toBe(0);
});

it('refuses a tree one file over the ceiling and accepts one at it', () => {
  const two = {
    'src/__tests__/lib/alpha.test.ts': `it('a', () => {});`,
    'src/__tests__/lib/beta.test.ts': `it('a', () => {});`,
  };
  const over = run(two, { ...ZERO, appJestFiles: 1 });
  expect(over.status).toBe(1);
  expect(over.output).toContain('appJestFiles is 2, over its ceiling of 1');
  expect(run(two, { ...ZERO, appJestFiles: 2 }).status).toBe(0);
  expect(run(two, { ...ZERO, appJestFiles: 3 }).status).toBe(1);
});

describe('mirrored directory rule', () => {
  const unit = {
    'src/features/gizmo/hooks/useNew.ts': 'export const useNew = 1;\n',
    'src/features/gizmo/lib/spin.ts': 'export const spin = 1;\n',
  };
  const useNewBody = `import { useNew } from '@/features/gizmo/hooks/useNew';\nit('a', () => {});\n`;
  const spinBody = `import { spin } from '@/features/gizmo/lib/spin';\nit('a', () => {});\n`;
  const atCeiling = { ...ZERO, misplacedFiles: 0 };

  it('refuses a new suite under a type-first directory, naming the mirrored path', () => {
    const { status, output } = run(
      { ...unit, 'src/__tests__/hooks/useNew.test.ts': useNewBody },
      atCeiling
    );
    expect(status).toBe(1);
    expect(output).toContain('misplacedFiles is 1, over its ceiling of 0');
    expect(output).toContain('src/__tests__/hooks/useNew.test.ts');
    expect(output).toContain('src/__tests__/features/gizmo/hooks/useNew.test.ts');
  });

  it('refuses a suite in a __tests__ directory beside its unit', () => {
    const { status, output } = run(
      { ...unit, 'src/features/gizmo/lib/__tests__/spin.test.ts': spinBody },
      atCeiling
    );
    expect(status).toBe(1);
    expect(output).toContain('src/features/gizmo/lib/__tests__/spin.test.ts');
  });

  it('refuses a suite directly in the features directory or a feature directory', () => {
    const flat = run({ ...unit, 'src/__tests__/features/spin.test.ts': spinBody }, atCeiling);
    expect(flat.status).toBe(1);
    const feature = run(
      { ...unit, 'src/__tests__/features/gizmo/spin.test.ts': spinBody },
      atCeiling
    );
    expect(feature.status).toBe(1);
  });

  it('accepts a suite at its mirrored path and one in integration', () => {
    const { status } = run(
      {
        ...unit,
        'src/__tests__/features/gizmo/lib/spin.test.ts': spinBody,
        'src/__tests__/integration/gizmoFlow.test.ts': `it('a', () => {});`,
        'src/__tests__/scripts/tool.test.ts': `it('a', () => {});`,
      },
      atCeiling
    );
    expect(status).toBe(0);
  });

  it('refuses a count under its ceiling when a suite moves to its mirrored path', () => {
    const { status, output } = run(
      { ...unit, 'src/__tests__/features/gizmo/lib/spin.test.ts': spinBody },
      { ...atCeiling, misplacedFiles: 1 }
    );
    expect(status).toBe(1);
    expect(output).toContain(
      'misplacedFiles is 0, under its ceiling of 1. Lower the ceiling to 0.'
    );
  });

  it('prints each misplaced suite with its mirrored path, or unresolved, under --homes', () => {
    const { status, output } = run(
      {
        ...unit,
        'src/__tests__/lib/spin.test.ts': spinBody,
        'src/__tests__/components/Orphan.test.tsx': `it('a', () => {});`,
      },
      ZERO,
      ['--homes']
    );
    expect(status).toBe(0);
    expect(output).toContain(
      'src/__tests__/lib/spin.test.ts -> src/__tests__/features/gizmo/lib/spin.test.ts'
    );
    expect(output).toContain('src/__tests__/components/Orphan.test.tsx unresolved');
  });
});
