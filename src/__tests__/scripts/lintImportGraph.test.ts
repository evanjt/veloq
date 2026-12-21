import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitFreeEnv } from '../__shared__/gitFixture';
import { runScript } from '../__shared__/scriptFixture';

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
  return runScript(script, ['--rule', 'unused-exports', '--root', root]);
}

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
