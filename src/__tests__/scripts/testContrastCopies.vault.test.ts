import { fixture, removeFixtures, runRule } from '../__shared__/sourceRulesFixture';

afterAll(removeFixtures);

describe('test-contrast-copies', () => {
  it('refuses a suite that defines its own contrastRatio', () => {
    const root = fixture({
      'src/__tests__/a.test.ts': 'function contrastRatio(a: string, b: string) { return 1; }\n',
    });
    const result = runRule('test-contrast-copies', root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/__tests__/a.test.ts:1');
  });

  it('refuses an arrow-function copy', () => {
    const root = fixture({
      'src/__tests__/b.test.ts': 'const contrastRatio = (a: string, b: string) => 1;\n',
    });
    expect(runRule('test-contrast-copies', root).status).toBe(1);
  });

  it('passes a suite that imports the shared helper, and the helper itself', () => {
    const root = fixture({
      'src/__tests__/c.test.ts':
        "import { contrastRatio } from '@/__tests__/__shared__/contrast';\n",
      'src/__tests__/__shared__/contrast.ts': 'export function contrastRatio() { return 1; }\n',
    });
    expect(runRule('test-contrast-copies', root).status).toBe(0);
  });
});
