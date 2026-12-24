/**
 * Scenario: the ground-token-text rule could not read the brand table and so judged nothing about
 * a brand hue drawn as a word.
 * Expected behaviour: with the table present, a brand hue as a text colour is refused by name,
 * and a text token is accepted; with the table missing the rule says so rather than passing.
 */
import { join, resolve } from 'node:path';

import { removeTrees, runScript, writeTree, fileText } from '../__shared__/scriptFixture';

const ROOT = resolve(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/lint-source-rules.mjs');
const TABLE = fileText(join(ROOT, 'src/theme/tokenFamilies.ts'));

afterAll(removeTrees);

function run(files: Record<string, string>) {
  const root = writeTree(files, { prefix: 'ground-token-' });
  return runScript(GUARD, ['--rule', 'ground-token-text', '--root', root]);
}

const style = (value: string) =>
  `import { StyleSheet } from 'react-native';\nexport const s = StyleSheet.create({ t: { color: ${value} } });\n`;

describe('ground-token-text', () => {
  it('refuses a brand hue as a text colour', () => {
    const result = run({ 'src/theme/tokenFamilies.ts': TABLE, 'src/A.ts': style('brand.blue') });
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/A.ts  colours text with brand.blue');
  });

  it('accepts a text token', () => {
    const result = run({
      'src/theme/tokenFamilies.ts': TABLE,
      'src/A.ts': style('colors.textPrimary'),
    });
    expect(result.status).toBe(0);
  });

  it('says so when the brand table is missing', () => {
    const result = run({
      'src/theme/tokenFamilies.ts': TABLE.replace('export const BRAND_FAMILIES', 'const OTHER'),
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('BRAND_FAMILIES');
  });
});
