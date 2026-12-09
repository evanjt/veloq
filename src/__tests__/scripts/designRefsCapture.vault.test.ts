/**
 * Scenario: the design reference capture used to be one Maestro run over every screen, so a hang
 * on one screen cost the whole run and named nothing.
 *
 * Expected behaviour: the capture script runs one screen per command, light then dark, and stops
 * at the first one that fails or hangs, naming it.
 */
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(REPO, 'scripts/capture-design-refs-android.sh');

/** A stub flow runner that logs each flow and theme, and fails or hangs on the flow it is told to. */
function stubRunner(dir: string, mode: 'ok' | 'fail' | 'hang', badFlow: string) {
  const log = path.join(dir, 'runs.log');
  const runner = path.join(dir, 'maestro-stub.sh');
  fs.writeFileSync(
    runner,
    `#!/usr/bin/env sh
echo "$2 $4" >> "${log}"
case "$2" in
  *${badFlow}*)
    [ "${mode}" = hang ] && sleep 30
    [ "${mode}" = fail ] && exit 1 ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  return { runner, log };
}

function run(mode: 'ok' | 'fail' | 'hang', badFlow: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-design-refs-'));
  const { runner, log } = stubRunner(dir, mode, badFlow);
  const result = spawnSync('sh', [SCRIPT], {
    cwd: REPO,
    encoding: 'utf8',
    env: { ...process.env, DESIGN_REFS_MAESTRO: runner, DESIGN_REFS_TIMEOUT: '1' },
  });
  const runs = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  return { code: result.status, err: result.stderr, runs };
}

describe('the design reference capture script', () => {
  it('runs one screen per command, light before dark', () => {
    const { code, runs } = run('ok', 'no-such-flow');
    const screens = runs.filter((r) => r.includes('/screens/'));
    const lightLast = runs.findLastIndex((r) => r.endsWith('THEME=light'));
    const darkFirst = runs.findIndex((r) => r.endsWith('THEME=dark'));

    expect(code).toBe(0);
    expect(screens.length).toBeGreaterThan(20);
    expect(lightLast).toBeLessThan(darkFirst);
  });

  it('stops at the first screen that fails, naming it', () => {
    const { code, err, runs } = run('fail', 'tabs-fitness-week');

    expect(code).toBe(1);
    expect(err).toContain('tabs-fitness-week failed or hung in light');
    expect(runs.some((r) => r.includes('THEME=dark') && !r.includes('setup'))).toBe(false);
    expect(runs[runs.length - 1]).toContain('tabs-fitness-week');
  });

  it('stops at the first screen that hangs, naming it', () => {
    const { code, err } = run('hang', 'account');

    expect(code).toBe(1);
    expect(err).toContain('account failed or hung in light');
  });

  it('every flow it runs exists', () => {
    const listed = execFileSync(
      'sed',
      ['-n', 's|^- runFlow: \\(.*\\)$|\\1|p', 'design-refs/theme-pass.yaml'],
      {
        cwd: path.join(REPO, '.maestro'),
        encoding: 'utf8',
      }
    )
      .trim()
      .split('\n');

    for (const flow of listed) {
      expect(fs.existsSync(path.join(REPO, '.maestro/design-refs', flow))).toBe(true);
    }
  });
});
