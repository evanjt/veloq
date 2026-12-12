/**
 * Scenario: a page draws a control whose only content is a typed character or a bare svg.
 *
 * Expected behaviour: the guard refuses it and names the icon button; a button with text, and the
 * kit itself, are accepted.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { initFixtureRepo, gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-source-rules.mjs');
const roots: string[] = [];

function run(files: Record<string, string>): { status: number; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'connect-icons-'));
  roots.push(root);
  mkdirSync(join(root, 'web/connect'), { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  initFixtureRepo(root);
  try {
    const output = execFileSync(
      'node',
      [SCRIPT, '--rule', 'connect-icon-buttons', '--root', root],
      {
        env: gitFreeEnv(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

it.each(['×', '−', '←', '…'])('refuses a Button holding only %s', (glyph) => {
  const { status, output } = run({
    'web/connect/pages/A.tsx': `export const A = () => (\n  <Button size="sm" onClick={go}>\n    ${glyph}\n  </Button>\n);\n`,
  });
  expect(status).toBe(1);
  expect(output).toContain('web/connect/pages/A.tsx:2');
  expect(output).toContain('IconButton');
});

it('refuses a Button holding only an svg', () => {
  const { status } = run({
    'web/connect/pages/B.tsx': '<Button aria-label="x">\n  <svg viewBox="0 0 1 1" />\n</Button>\n',
  });
  expect(status).toBe(1);
});

it('accepts a Button with text, and the kit', () => {
  const { status } = run({
    'web/connect/pages/C.tsx': '<Button onClick={go}>Save</Button>\n<Button>{t("x")}</Button>\n',
    'web/connect/ui/IconButton.tsx':
      '<Button aria-label="x">\n  <svg viewBox="0 0 1 1" />\n</Button>\n',
  });
  expect(status).toBe(0);
});
