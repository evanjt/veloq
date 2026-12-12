/**
 * Scenario: the card shadow belongs to the feed's tap-to-open cards, and a raised card elsewhere,
 * or a variant chosen by an expression, lets the shadow spread again.
 *
 * Expected behaviour: `variant="raised"` on a Card is refused outside the four feed files, a
 * `variant={...}` expression is refused outside the chart card and the gallery, and `flat`
 * passes anywhere.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const GUARD = path.join(REPO, 'scripts/lint-card-shadow.mjs');

function runGuard(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-card-shadow-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  try {
    const stdout = execFileSync('node', [GUARD, '--root', root], { encoding: 'utf8' });
    return { status: 0, output: stdout };
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string };
    return { status: e.status, output: `${e.stdout}${e.stderr}` };
  }
}

const RAISED = `export const A = () => <Card variant="raised" padding="none" />;`;
const RAISED_MULTILINE = `export const A = () => (\n  <Card\n    variant="raised"\n  />\n);`;
const FLAT = `export const A = () => <Card variant="flat" />;`;
const DYNAMIC = `export const A = ({ v }) => <Card variant={v} />;`;
const OTHER_COMPONENT = `export const A = () => <Button variant={kind} />;`;

describe('the card shadow guard', () => {
  it('refuses a raised card outside the feed files and names it', () => {
    const run = runGuard({ 'src/features/x/components/Panel.tsx': RAISED });
    expect(run.status).toBe(1);
    expect(run.output).toContain('src/features/x/components/Panel.tsx');
  });

  it('refuses a raised card whose variant sits on its own line', () => {
    expect(runGuard({ 'src/features/x/components/Panel.tsx': RAISED_MULTILINE }).status).toBe(1);
  });

  it('passes a raised card in each feed file', () => {
    expect(
      runGuard({
        'src/features/activity/components/ActivityCard.tsx': RAISED,
        'src/features/home/components/SummaryCard.tsx': RAISED,
        'src/features/strength/components/StrengthActivityCard.tsx': RAISED,
        'src/shared/ui/Shimmer.tsx': RAISED,
      }).status
    ).toBe(0);
  });

  it('passes a flat card anywhere', () => {
    expect(runGuard({ 'src/features/x/components/Panel.tsx': FLAT }).status).toBe(0);
  });

  it('refuses a variant chosen by an expression outside the chart card and the gallery', () => {
    expect(runGuard({ 'src/features/x/components/Panel.tsx': DYNAMIC }).status).toBe(1);
    expect(
      runGuard({
        'src/shared/ui/ChartCard.tsx': DYNAMIC,
        'src/shared/gallery/registry.tsx': DYNAMIC,
      }).status
    ).toBe(0);
  });

  it('ignores the variant of a component that is not a card, and test files', () => {
    expect(
      runGuard({
        'src/features/x/components/Panel.tsx': OTHER_COMPONENT,
        'src/__tests__/Panel.test.tsx': RAISED,
      }).status
    ).toBe(0);
  });
});
