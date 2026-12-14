import { execFileSync, spawnSync } from 'node:child_process';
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

const script = join(__dirname, '../../../scripts/lint-import-graph.mjs');

function fixtureUnusedExportsGuard(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'unused-exports-'));
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, contents);
  }
  execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  execFileSync('git', ['add', '-A'], { cwd: root, env: gitFreeEnv() });
  return root;
}

function runGuardUnusedExportsGuard(root: string) {
  const run = spawnSync('node', [script, '--rule', 'unused-exports', '--root', root], {
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

vaultDescribe('importGraphGuard', () => {
  /**
   * Scenario: the reachability rule runs in the merged import graph guard, which
   * also judges unused exports, and reads the tree once for both.
   *
   * Expected behaviour: the guard names a module nothing imports, refuses an
   * allowlist entry that is missing or reachable, names an orphan module and an
   * unused export together under their own rule names, and treats a colocated
   * `__tests__` sibling as a test, not as a module.
   */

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
});

describe('unused exports guard', () => {
  // Scenario: a barrel keeps a line only while something imports the name through it, so a
  // barrel line, a star re-export and a default export nothing reads are each named.
  it('names an export, a barrel line and a star line that nothing imports', () => {
    const root = fixtureUnusedExportsGuard({
      'src/lib.ts': `export const used = 1;
export const unusedDecl = 2;
export function viaTest() {}
export default function Thing() {}
`,
      'src/star.ts': `export const starName = 3;\n`,
      'src/barrel.ts': `export { used } from './lib';
export { unusedDecl } from './lib';
export * from './star';
`,
      'src/reader.ts': `import { used } from './barrel';\nvoid used;\n`,
      'src/__tests__/lib.test.ts': `import { viaTest } from '../lib';\nexport const t = viaTest;\n`,
    });
    try {
      const { status, output } = runGuardUnusedExportsGuard(root);
      expect(status).toBe(1);
      expect(output).toMatch(/src\/lib\.ts:\d+ unusedDecl/);
      expect(output).toMatch(/src\/barrel\.ts:2 unusedDecl/);
      expect(output).toMatch(/src\/barrel\.ts:3 export \* from '\.\/star'/);
      expect(output).toMatch(/src\/lib\.ts:\d+ default/);
      expect(output).not.toMatch(/ used\n/);
      expect(output).not.toMatch(/viaTest/);
      expect(output).not.toMatch(/src\/barrel\.ts:1 /);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Scenario: a namespace import, a dynamic import and a test import each keep the names they
  // reach, including through a star re-export.
  it('keeps names reached by a namespace import, a dynamic import or a star re-export', () => {
    const root = fixtureUnusedExportsGuard({
      'src/star.ts': `export const viaNamespace = 1;\nexport const viaDynamic = 2;\n`,
      'src/mid.ts': `export * from './star';\n`,
      'src/ns.ts': `import * as ns from './mid';\nvoid ns;\n`,
      'src/dyn.ts': `void import('./star');\n`,
    });
    try {
      const { status, output } = runGuardUnusedExportsGuard(root);
      expect(status).toBe(0);
      expect(output).toMatch(/reachable|OK/);
      expect(output).not.toMatch(/viaNamespace|viaDynamic/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Scenario: a namespace import and a `jest.requireActual` destructure each read one name of a
  // module. The module's other exports have no reader, so they are named.
  it('names the exports that a namespace member or a destructured require does not read', () => {
    const root = fixtureUnusedExportsGuard({
      'src/lib/store.ts': `export const readCount = 1;\nexport const unreadCount = 2;\nexport const alsoUnread = 3;\n`,
      'src/app/screen.ts': `import * as store from '../lib/store';\nvoid store.readCount;\n`,
      'src/__tests__/store.test.ts': `const { alsoUnread } = jest.requireActual('../lib/store');\nvoid alsoUnread;\n`,
    });
    try {
      const { status, output } = runGuardUnusedExportsGuard(root);
      expect(status).toBe(1);
      expect(output).toMatch(/src\/lib\/store\.ts:2 unreadCount/);
      expect(output).not.toMatch(/ (readCount|alsoUnread)\n/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Scenario: a `jest.mock` factory spreads `jest.requireActual` of a module and overrides one
  // name. The spread forwards the module unchanged, so it reads no name, and an export nothing
  // else reads is named.
  it('names an export a jest.mock factory only forwards through a requireActual spread', () => {
    const root = fixtureUnusedExportsGuard({
      'src/lib/m.ts': `export const a = 1;\nexport const b = 2;\n`,
      'src/app/app.ts': `import { a } from '../lib/m';\nvoid a;\n`,
      'src/__tests__/app.test.ts': `jest.mock('../lib/m', () => ({\n  ...jest.requireActual('../lib/m'),\n  a: jest.fn(),\n}));\n`,
    });
    try {
      const { status, output } = runGuardUnusedExportsGuard(root);
      expect(status).toBe(1);
      expect(output).toMatch(/src\/lib\/m\.ts:2 b/);
      expect(output).not.toMatch(/src\/lib\/m\.ts:1 a/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
