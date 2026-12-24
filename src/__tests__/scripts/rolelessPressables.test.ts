/**
 * Scenario: a press target with a role names itself by a `Txt` child, or by a local constant that
 * draws text, and the guard called it unnamed.
 * Expected behaviour: both count as a name, while an icon-only press target with a role and no
 * label is still refused.
 */
import { resolve } from 'node:path';

import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const GUARD = resolve(__dirname, '../../../scripts/lint-roleless-pressables.mjs');

afterAll(removeTrees);

function run(source: string) {
  const root = writeTree({ 'src/Card.tsx': source }, { prefix: 'roleless-' });
  const baseline = writeTree({ 'b.json': '{}' }, { prefix: 'roleless-base-' });
  return runScript(GUARD, ['--root', root, '--baseline', `${baseline}/b.json`]);
}

describe('lint-roleless-pressables', () => {
  it('accepts a Txt child as the name', () => {
    const result = run(
      'export const A = () => (\n  <Pressable accessibilityRole="button" onPress={go}>\n    <Txt>Open</Txt>\n  </Pressable>\n);\n'
    );
    expect(result.output).not.toContain('announced as "button"');
  });

  it('accepts a local constant that draws text as the name', () => {
    const result = run(
      'export const A = () => {\n  const summary = (\n    <>\n      <Txt>Open</Txt>\n    </>\n  );\n  return (\n    <PressTarget accessibilityRole="button" onPress={go}>\n      {summary}\n    </PressTarget>\n  );\n};\n'
    );
    expect(result.output).not.toContain('announced as "button"');
  });

  it('refuses an icon-only press target with a role and no label', () => {
    const result = run(
      'export const A = () => (\n  <Pressable accessibilityRole="button" onPress={go}>\n    <Icon name="x" />\n  </Pressable>\n);\n'
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/Card.tsx:2');
  });
});
