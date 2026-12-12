/**
 * Scenario: a card is drawn inside a sheet body, or a sheet body draws more than one tinted panel.
 *
 * Expected behaviour: the guard refuses a `<Card` whose variant is not the literal `tinted`, and a
 * second `<Card` in one file, within sheet routes, feature content components and feature
 * `*Sheet.tsx` files. A card outside those places passes.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const GUARD = path.join(REPO, 'scripts/lint-sheet-card-ground.mjs');

function treeWith(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-sheet-card-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return root;
}

function runGuard(root: string) {
  try {
    const stdout = execFileSync('node', [GUARD, '--root', root], { encoding: 'utf8' });
    return { status: 0, output: stdout };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, output: `${e.stdout}${e.stderr}` };
  }
}

const body = (...cards: string[]) =>
  `export function Kiln() {\n  return (\n    <View>\n${cards.map((c) => `      ${c}`).join('\n')}\n    </View>\n  );\n}\n`;

describe('the sheet card guard', () => {
  it('refuses a flat card in a sheet route and names the file', () => {
    const root = treeWith({
      'src/app/sheets/x.tsx': body('<Card variant="flat"><Text>Glaze</Text></Card>'),
    });
    const result = runGuard(root);
    expect(result.status).toBe(1);
    expect(result.output).toContain('src/app/sheets/x.tsx');
  });

  it('refuses a card with no variant, which is the flat default', () => {
    const root = treeWith({ 'src/app/sheets/x.tsx': body('<Card><Text>Glaze</Text></Card>') });
    expect(runGuard(root).status).toBe(1);
  });

  it('refuses a card whose variant is not a literal', () => {
    const root = treeWith({
      'src/app/sheets/x.tsx': body('<Card variant={kind}><Text>Glaze</Text></Card>'),
    });
    expect(runGuard(root).status).toBe(1);
  });

  it('refuses two tinted panels in one content file', () => {
    const root = treeWith({
      'src/features/x/components/content/A.tsx': body(
        '<Card variant="tinted"><Text>a</Text></Card>',
        '<Card variant="tinted"><Text>b</Text></Card>'
      ),
    });
    expect(runGuard(root).status).toBe(1);
  });

  it('accepts one tinted panel in a content file', () => {
    const root = treeWith({
      'src/features/x/components/content/A.tsx': body('<Card variant="tinted" padding="md">'),
    });
    expect(runGuard(root).status).toBe(0);
  });

  it('refuses a flat card in a feature sheet component', () => {
    const root = treeWith({
      'src/features/x/components/GlazeSheet.tsx': body('<Card variant="flat">'),
    });
    expect(runGuard(root).status).toBe(1);
  });

  it('passes a flat card outside sheet bodies', () => {
    const root = treeWith({
      'src/features/x/components/Panel.tsx': body('<Card variant="flat">', '<Card variant="flat">'),
      'src/shared/app/MapSheetCards.tsx': body('<Card variant="flat">'),
    });
    expect(runGuard(root).status).toBe(0);
  });
});
