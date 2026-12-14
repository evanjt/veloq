import { join } from 'node:path';
import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-test-contrast-copies.mjs');

afterAll(removeTrees);

describe('lint-test-contrast-copies', () => {
  it('refuses a suite that defines its own contrastRatio', () => {
    const root = writeTree({
      'src/__tests__/a.test.ts': 'function contrastRatio(a: string, b: string) { return 1; }\n',
    });
    const result = runScript(SCRIPT, ['--root', root]);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/__tests__/a.test.ts:1');
  });

  it('refuses an arrow-function copy', () => {
    const root = writeTree({
      'src/__tests__/b.test.ts': 'const contrastRatio = (a: string, b: string) => 1;\n',
    });
    expect(runScript(SCRIPT, ['--root', root]).status).toBe(1);
  });

  it('passes a suite that imports the shared helper, and the helper itself', () => {
    const root = writeTree({
      'src/__tests__/c.test.ts':
        "import { contrastRatio } from '@/__tests__/__shared__/contrast';\n",
      'src/__tests__/__shared__/contrast.ts': 'export function contrastRatio() { return 1; }\n',
    });
    expect(runScript(SCRIPT, ['--root', root]).status).toBe(0);
  });
});
