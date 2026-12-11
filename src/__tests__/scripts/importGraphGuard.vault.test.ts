/**
 * Scenario: the reachability rule runs in the merged import graph guard, which
 * also judges unused exports, and reads the tree once for both.
 *
 * Expected behaviour: the guard names a module nothing imports, refuses an
 * allowlist entry that is missing or reachable, names an orphan module and an
 * unused export together under their own rule names, and treats a colocated
 * `__tests__` sibling as a test, not as a module.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-import-graph.mjs');

function runAudit(root?: string, extra: string[] = []): { status: number; output: string } {
  try {
    const output = execFileSync(
      'node',
      [SCRIPT, '--rule', 'reachability', ...(root ? ['--root', root] : []), ...extra],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: gitFreeEnv() }
    );
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function runGuard(root: string): { status: number; output: string } {
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: gitFreeEnv(),
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'reachability-'));
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

describe('reachability audit', () => {
  const roots: string[] = [];

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  const withFixture = (files: Record<string, string>) => {
    const root = fixture(files);
    roots.push(root);
    return root;
  };

  it('treats a colocated __tests__ sibling as a test, not as a module', () => {
    const root = withFixture({
      'src/app/index.tsx': "import { helper } from '@/lib/helper';\nexport default helper;\n",
      'src/lib/helper.ts': 'export const helper = 1;\n',
      'src/lib/__tests__/helper.test.ts':
        "import { helper } from '../helper';\nit('works', () => expect(helper).toBe(1));\n",
    });

    const { status, output } = runAudit(root);

    expect(status).toBe(0);
    expect(output).not.toContain('helper.test.ts');
  });

  it('still fails on a module nothing reaches', () => {
    const root = withFixture({
      'src/app/index.tsx': "import { helper } from '@/lib/helper';\nexport default helper;\n",
      'src/lib/helper.ts': 'export const helper = 1;\n',
      'src/lib/orphan.ts': 'export const orphan = 2;\n',
    });

    const { status, output } = runAudit(root);

    expect(status).toBe(1);
    expect(output).toContain('src/lib/orphan.ts');
  });

  // Scenario: an orphan module and an unused export in one tree. Each is named under the rule that
  // judges it, so a reader can tell which fix each needs.
  it('names an orphan module and an unused export together, each under its rule', () => {
    const root = withFixture({
      'src/app/index.tsx': "import { used } from '@/lib/used';\nvoid used;\nexport default 1;\n",
      'src/lib/used.ts': 'export const used = 1;\nexport const unusedExport = 2;\n',
      'src/lib/orphan.ts': 'export const orphan = 3;\n',
    });
    initFixtureRepo(root);

    const { status, output } = runGuard(root);

    expect(status).toBe(1);
    expect(output).toMatch(/lint:reachability/);
    expect(output).toMatch(/src\/lib\/orphan\.ts:\d+ orphan/);
    expect(output).toMatch(/lint:unused-exports/);
    expect(output).toMatch(/src\/lib\/used\.ts:\d+ unusedExport/);
  });

  it('does not fail on a module reached only from a test', () => {
    const root = withFixture({
      'src/app/index.tsx': 'export default 1;\n',
      'src/lib/fixtureData.ts': 'export const rows = [];\n',
      'src/__tests__/rows.test.ts':
        "import { rows } from '@/lib/fixtureData';\nit('works', () => expect(rows).toEqual([]));\n",
    });

    const { status, output } = runAudit(root);

    expect(status).toBe(0);
    expect(output).toContain('Test-only modules');
  });

  it('does not walk into the cargo target directory, whose files vanish mid-build', () => {
    const root = withFixture({
      'src/app/index.tsx': 'export default 1;\n',
    });
    const deps = join(root, 'modules/veloqrs/rust/target/debug/deps');
    mkdirSync(deps, { recursive: true });
    symlinkSync(join(deps, 'gone'), join(deps, 'rmetaBDBupo'));

    const { status, output } = runAudit(root);

    expect(output).not.toContain('ENOENT');
    expect(status).toBe(0);
  });

  it('survives a file that disappears between the listing and the read', () => {
    const root = withFixture({
      'src/app/index.tsx': 'export default 1;\n',
    });
    symlinkSync(join(root, 'src/app/gone.tsx'), join(root, 'src/app/vanishing.tsx'));

    const { status, output } = runAudit(root);

    expect(output).not.toContain('ENOENT');
    expect(status).toBe(0);
  });

  it('passes an allowlisted module that nothing reaches, which is what the list is for', () => {
    const root = withFixture({
      'src/app/index.tsx': 'export default 1;\n',
      'src/lib/parked.ts': 'export const parked = 1;\n',
    });

    const { status, output } = runAudit(root, ['--allow', 'src/lib/parked.ts']);

    expect(status).toBe(0);
    expect(output).toContain('allowlisted: 1');
  });

  it('refuses an allowlisted path that no longer exists, naming it', () => {
    const root = withFixture({
      'src/app/index.tsx': 'export default 1;\n',
    });

    const { status, output } = runAudit(root, ['--allow', 'src/lib/deleted.ts']);

    expect(status).toBe(1);
    expect(output).toContain('src/lib/deleted.ts');
    expect(output).toContain('does not exist');
  });

  it('refuses an allowlisted module that real code now reaches, naming it', () => {
    const root = withFixture({
      'src/app/index.tsx': "import { mounted } from '@/lib/mounted';\nexport default mounted;\n",
      'src/lib/mounted.ts': 'export const mounted = 1;\n',
    });

    const { status, output } = runAudit(root, ['--allow', 'src/lib/mounted.ts']);

    expect(status).toBe(1);
    expect(output).toContain('src/lib/mounted.ts');
    expect(output).toContain('is reachable');
  });
});
