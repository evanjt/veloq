/**
 * Scenario: the daily run has two guards and one vault test broken on purpose.
 * Expected behaviour: the style summary names both guards first, a separate high item names the
 * vault test, and fixing only the guards leaves that item open.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { fileText } from '../__shared__/scriptFixture';

const SCRIPT = path.resolve(__dirname, '../../../scripts/daily-report.sh');

function run(opts: { guardsRed: boolean; vaultRed: boolean }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-report-'));
  const logs = path.join(dir, 'logs');
  fs.mkdirSync(path.join(logs, 'nightly-logs'), { recursive: true });
  const w = (f: string, t: string) => fs.writeFileSync(path.join(logs, f), t);
  for (const lane of ['guards', 'counts', 'lint', 'format', 'docs', 'rustfmt', 'test-tree']) {
    w(`${lane}.status`, lane === 'guards' && opts.guardsRed ? '1' : '0');
    w(`${lane}.log`, '');
  }
  for (const lane of ['android', 'clippy', 'replay']) {
    w(`${lane}.status`, '0');
    w(`${lane}.log`, '');
  }
  w(
    'guards.log',
    opts.guardsRed
      ? '\n--- alpha-guard failed (style), guarding against x\nboom\n\n--- beta-guard failed (data), guarding against y\nboom\n'
      : ''
  );
  w('nightly.status', opts.vaultRed ? '1' : '0');
  w('nightly.summary', opts.vaultRed ? '--- nightly: rust-vault failed\nx\n' : '');
  w(
    'nightly-logs/rust-vault.log',
    opts.vaultRed ? '        FAIL [   0.4s] veloqrs persistence::vault_upgrade_case\n' : ''
  );
  w('nightly-logs/rust-vault.status', opts.vaultRed ? '1' : '0');

  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(dir, 'calls.log');
  const open = path.join(dir, 'open');
  fs.writeFileSync(
    path.join(bin, 'tracker'),
    `#!/bin/sh
cat >>"${calls}.body" 2>/dev/null
echo "$1" >>"${calls}"
if [ "$1" = search ]; then
  if [ -f "${open}" ]; then echo '[{"id":"B1","title":"the nightly suites failed on main"}]'; else echo '[]'; fi
fi
if [ "$1" = new ]; then touch "${open}"; fi
if [ "$1" = close ]; then rm -f "${open}"; fi
`,
    { mode: 0o755 }
  );
  return { dir, logs, bin, calls, open };
}

function report(ctx: ReturnType<typeof run>) {
  const r = spawnSync('sh', [SCRIPT, ctx.logs], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${ctx.bin}:${process.env.PATH}`,
      VELOQ_TRACKER: 'tracker',
      VELOQ_DAILY_LOGS: path.join(ctx.dir, 'kept'),
    },
  });
  const read = (f: string) => (fs.existsSync(f) ? fileText(f) : '');
  return {
    status: r.status,
    summary: read(path.join(ctx.logs, 'summary')),
    calls: read(ctx.calls).trim().split('\n').filter(Boolean),
    body: read(`${ctx.calls}.body`),
    kept: fs.existsSync(path.join(ctx.dir, 'kept'))
      ? fs.readdirSync(path.join(ctx.dir, 'kept'))
      : [],
    ctx,
  };
}

describe('daily report', () => {
  it('names every red guard first and files the vault failure as its own item', () => {
    const ctx = run({ guardsRed: true, vaultRed: true });
    const r = report(ctx);
    expect(r.status).toBe(1);
    expect(r.summary.split('\n')[0]).toContain('alpha-guard');
    expect(r.summary.split('\n')[0]).toContain('beta-guard');
    expect(r.summary).not.toContain('rust-vault');
    expect(r.calls).toContain('new');
    expect(r.body).toContain('vault_upgrade_case');
    expect(r.kept).toHaveLength(1);
  });

  it('keeps the vault item open when only the guards are fixed, and closes it when the vault passes', () => {
    const ctx = run({ guardsRed: true, vaultRed: true });
    report(ctx);
    const fixedGuards = run({ guardsRed: false, vaultRed: true });
    fs.copyFileSync(ctx.open, fixedGuards.open);
    const r = report(fixedGuards);
    expect(r.calls).not.toContain('close');
    expect(r.calls).toContain('edit');

    const fixedVault = run({ guardsRed: false, vaultRed: false });
    fs.copyFileSync(ctx.open, fixedVault.open);
    const done = report(fixedVault);
    expect(done.calls).toContain('close');
    expect(done.status).toBe(0);
  });
});
