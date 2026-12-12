/**
 * Scenario: a settings component draws a bare `Card`, which carries no screen margin, so it runs
 * edge to edge and touches the card beside it.
 *
 * Expected behaviour: a bare `<Card` outside `SettingsCard.tsx` and `whatsNew/` fails and is
 * named; `<SettingsCard>` passes. A file below its baseline fails too, so the count only falls.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const GUARD = path.join(REPO, 'scripts/lint-settings-cards.mjs');

function treeWith(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-settings-cards-'));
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

const DIR = 'src/features/settings/components';
const FILE = `${DIR}/Panel.tsx`;
const bare = '<Card variant="flat"><Row /></Card>';
const wrapped = '<SettingsCard><Row /></SettingsCard>';

describe('the settings card guard', () => {
  it('refuses a bare Card, naming the file and SettingsCard', () => {
    const run = runGuard(treeWith({ [FILE]: bare }), {});

    expect(run.status).toBe(1);
    expect(run.output).toContain(FILE);
    expect(run.output).toContain('SettingsCard');
  });

  it('passes a SettingsCard', () => {
    expect(runGuard(treeWith({ [FILE]: wrapped }), {}).status).toBe(0);
  });

  it('does not read SettingsCard.tsx, whatsNew or other directories', () => {
    const root = treeWith({
      [`${DIR}/SettingsCard.tsx`]: bare,
      [`${DIR}/whatsNew/Slide.tsx`]: bare,
      'src/features/other/Other.tsx': bare,
    });

    expect(runGuard(root, {}).status).toBe(0);
  });

  it('allows a file at its baseline and refuses one below it', () => {
    expect(runGuard(treeWith({ [FILE]: bare }), { [FILE]: 1 }).status).toBe(0);
    expect(runGuard(treeWith({ [FILE]: wrapped }), { [FILE]: 1 }).status).toBe(1);
  });

  it('refuses a second bare Card above a baseline of one', () => {
    expect(runGuard(treeWith({ [FILE]: bare + bare }), { [FILE]: 1 }).status).toBe(1);
  });
});
