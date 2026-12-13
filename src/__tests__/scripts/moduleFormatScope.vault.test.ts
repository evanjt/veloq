import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const ROOT = join(__dirname, '../../..');
const roots: string[] = [];

function runFormatCheck(
  moduleSource: string,
  generatedSource: string,
  scriptSource = 'export const s = 1;\n'
): number {
  const root = mkdtempSync(join(tmpdir(), 'module-format-'));
  roots.push(root);
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  mkdirSync(join(root, 'modules/veloqrs/src/generated'), { recursive: true });
  mkdirSync(join(root, 'web/connect'), { recursive: true });
  writeFileSync(join(root, 'package.json'), readFileSync(join(ROOT, 'package.json')));
  writeFileSync(join(root, '.prettierrc'), readFileSync(join(ROOT, '.prettierrc')));
  writeFileSync(join(root, '.prettierignore'), readFileSync(join(ROOT, '.prettierignore')));
  writeFileSync(join(root, 'src/a.ts'), 'export const a = 1;\n');
  writeFileSync(join(root, 'scripts/guard.mjs'), scriptSource);
  writeFileSync(join(root, 'scripts/lib/helper.ts'), 'export const h = 1;\n');
  writeFileSync(join(root, 'web/connect/a.ts'), 'export const w = 1;\n');
  writeFileSync(join(root, 'modules/veloqrs/src/a.ts'), moduleSource);
  writeFileSync(join(root, 'modules/veloqrs/src/generated/a.ts'), generatedSource);
  for (const script of ['scripts/format-tree.sh', 'scripts/format-scope.sh']) {
    copyFileSync(join(ROOT, script), join(root, script));
    chmodSync(join(root, script), 0o755);
  }
  writeFileSync(join(root, '.gitignore'), 'node_modules\n');
  symlinkSync(join(ROOT, 'node_modules'), join(root, 'node_modules'));
  initFixtureRepo(root);
  try {
    execFileSync('npm', ['run', 'format:check'], { cwd: root, stdio: 'ignore', env: gitFreeEnv() });
    return 0;
  } catch (error) {
    return (error as { status: number }).status;
  }
}

afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

it('checks handwritten module TypeScript and skips generated bindings', () => {
  expect(runFormatCheck('export  const a=1\n', 'export  const g=1\n')).toBe(1);
  expect(runFormatCheck('export const a = 1;\n', 'export  const g=1\n')).toBe(0);
});

it('checks the tooling scripts under scripts/', () => {
  expect(
    runFormatCheck('export const a = 1;\n', 'export const g = 1;\n', 'export  const s=1\n')
  ).toBe(1);
});
