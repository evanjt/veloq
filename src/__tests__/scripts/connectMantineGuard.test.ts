/**
 * Scenario: the connect page reaches Mantine only through the kit in `web/connect/ui/`, and its
 * `script-src` blocks an inline script, which `ColorSchemeScript` renders.
 *
 * Expected behaviour: a Mantine import in a page, and a `ColorSchemeScript` anywhere, are
 * refused; a Mantine import inside the kit is accepted.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { initFixtureRepo, gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-connect-mantine.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-mantine-'));
  roots.push(root);
  mkdirSync(join(root, 'web/connect'), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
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

it('refuses a page importing SimpleGrid from Mantine', () => {
  const { status, output } = run({
    'web/connect/pages/Stats.tsx': "import { SimpleGrid } from '@mantine/core';\n",
  });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/Stats.tsx:1');
});

it('refuses a dynamic import and a require of Mantine in a page', () => {
  expect(
    run({ 'web/connect/pages/A.tsx': "const m = await import('@mantine/hooks');\n" }).status
  ).toBe(1);
  expect(run({ 'web/connect/pages/B.ts': "const m = require('@mantine/core');\n" }).status).toBe(1);
});

it('refuses ColorSchemeScript even inside the kit', () => {
  const { status, output } = run({
    'web/connect/ui/Provider.tsx':
      "import { ColorSchemeScript } from '@mantine/core';\nexport const x = <ColorSchemeScript />;\n",
  });
  expect(status).toBe(1);
  expect(output).toContain('ColorSchemeScript');
});

it('accepts a Mantine import inside the kit and a page importing the kit', () => {
  expect(
    run({
      'web/connect/ui/Button.tsx': "import { Button } from '@mantine/core';\n",
      'web/connect/pages/Home.tsx': "import { Button } from '../ui';\n",
    }).status
  ).toBe(0);
});

describe('the kit stylesheet imports', () => {
  const kit = "import { Tooltip, createTheme } from '@mantine/core';\nexport const x = Tooltip;\n";

  it('refuses the whole kit stylesheet, which holds every component the page does not draw', () => {
    const { status, output } = run({
      'web/connect/ui/Tooltip.tsx': kit,
      'web/connect/connect.css':
        "@import '@mantine/core/styles.layer.css';\n@import '@mantine/core/styles/Tooltip.layer.css';\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('web/connect/connect.css:1 imports the whole kit stylesheet');
  });

  it('refuses a component the kit imports whose own stylesheet connect.css leaves out', () => {
    const { status, output } = run({
      'web/connect/ui/Tooltip.tsx': kit,
      'web/connect/connect.css': "@import '@mantine/core/styles/Button.layer.css';\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('Tooltip has no import of its stylesheet');
    expect(output).not.toContain('createTheme');
  });

  it('accepts a kit whose components each have their stylesheet imported', () => {
    expect(
      run({
        'web/connect/ui/Tooltip.tsx': kit,
        'web/connect/connect.css': "@import '@mantine/core/styles/Tooltip.layer.css';\n",
      }).status
    ).toBe(0);
  });

  it('accepts a component whose stylesheet a deferred sheet imports instead of connect.css', () => {
    expect(
      run({
        'web/connect/ui/Tooltip.tsx': kit,
        'web/connect/connect.css': "@import '@mantine/core/styles/Button.layer.css';\n",
        'web/connect/sheets/tooltip.css': "@import '@mantine/core/styles/Tooltip.layer.css';\n",
      }).status
    ).toBe(0);
  });

  it('refuses the whole kit stylesheet in a deferred sheet', () => {
    const { status, output } = run({
      'web/connect/ui/Tooltip.tsx': kit,
      'web/connect/connect.css': "@import '@mantine/core/styles/Tooltip.layer.css';\n",
      'web/connect/sheets/tooltip.css': "@import '@mantine/core/styles.layer.css';\n",
    });
    expect(status).toBe(1);
    expect(output).toContain('web/connect/sheets/tooltip.css:1 imports the whole kit stylesheet');
  });
});
