/**
 * Scenario: components drew their own rounded surface and card elevation, so
 * neighbouring cards had different edges.
 *
 * Expected behaviour: a ratchet. A file above its baseline fails and names
 * itself, an unlisted file fails, and a file beaten below its record fails
 * with the number to paste back. A circle, a plain surface without a card
 * radius and `Card` itself are not counted.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const GUARD = path.join(REPO, 'scripts/lint-local-card-surfaces.mjs');

function treeWith(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-card-surfaces-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return root;
}

function runGuard(root: string, baseline: Record<string, number>) {
  const baselineFile = path.join(root, 'baseline.json');
  fs.writeFileSync(baselineFile, JSON.stringify(baseline));
  try {
    const stdout = execFileSync('node', [GUARD, '--root', root, '--baseline', baselineFile], {
      encoding: 'utf8',
    });
    return { status: 0, output: stdout };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, output: `${e.stdout}${e.stderr}` };
  }
}

const OWN_SURFACE = `
const styles = StyleSheet.create({
  box: { borderRadius: layout.borderRadius, backgroundColor: colors.surface },
});
export const A = () => <View style={styles.box} />;
`;

describe('the local card surface ratchet', () => {
  it('passes a file sitting on its baseline', () => {
    const root = treeWith({ 'src/features/a/A.tsx': OWN_SURFACE });
    expect(runGuard(root, { 'src/features/a/A.tsx': 1 }).status).toBe(0);
  });

  it('refuses an unlisted file and names it', () => {
    const root = treeWith({ 'src/features/a/A.tsx': OWN_SURFACE });
    const run = runGuard(root, {});
    expect(run.status).toBe(1);
    expect(run.output).toContain('src/features/a/A.tsx');
  });

  it('counts a hand-called elevation role', () => {
    const root = treeWith({
      'src/features/a/A.tsx': "export const s = (d: boolean) => raised('mapOverlay', d);\n",
    });
    expect(runGuard(root, {}).status).toBe(1);
  });

  it('refuses a file the tree has already beaten', () => {
    const root = treeWith({ 'src/features/a/A.tsx': 'export const A = () => null;\n' });
    expect(runGuard(root, { 'src/features/a/A.tsx': 1 }).status).toBe(1);
  });

  it('does not count a circle, a bare surface or Card itself', () => {
    const root = treeWith({
      'src/features/a/A.tsx': `
const styles = StyleSheet.create({
  disc: { borderRadius: layout.borderRadiusFull, backgroundColor: colors.surface },
  bare: { backgroundColor: colors.surface },
});
`,
      'src/shared/ui/Card.tsx': OWN_SURFACE,
    });
    expect(runGuard(root, {}).status).toBe(0);
  });
});
