/**
 * Scenario: the nightly script runs the Rust vault lane.
 * Expected behaviour: it runs nextest with the vault profile over ignored tests, never stops at the
 * first failing binary, leaves out the two measurements, and runs the allocator test on its own.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { fileText } from '../__shared__/scriptFixture';

const ROOT = path.resolve(__dirname, '../../..');

function runNightly(): string[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-suites-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'modules/veloqrs/rust'), { recursive: true });
  fs.mkdirSync(bin);
  for (const file of ['nightly-suites.sh', 'bounded-step.sh']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', file), path.join(dir, 'scripts', file));
  }
  const stub = (file: string, body: string) =>
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const log = path.join(dir, 'cargo.log');
  stub(path.join(bin, 'cargo'), `echo "$*" >> "${log}"`);
  stub(path.join(bin, 'npx'), 'exit 0');
  stub(path.join(bin, 'node'), 'exit 0');
  for (const lane of ['release-smoke', 'egress', 'wipe-leftovers', 'restore-backup']) {
    const name = lane === 'release-smoke' ? 'nightly-release-smoke' : `nightly-${lane}`;
    stub(path.join(dir, 'scripts', `${name}.sh`), 'exit 0');
  }
  spawnSync('sh', [path.join(dir, 'scripts/nightly-suites.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, VELOQ_NIGHTLY_ZONE: 'UTC' },
  });
  return fs.existsSync(log) ? fileText(log).trim().split('\n') : [];
}

describe('nightly rust vault lane', () => {
  const calls = runNightly();

  it('runs the ignored vault tests under nextest without stopping at a failure', () => {
    const run = calls.find((c) => c.startsWith('nextest run'));
    expect(run).toBeDefined();
    expect(run).toContain('--features synthetic');
    expect(run).toContain('--profile vault');
    expect(run).toContain('--run-ignored ignored-only');
    expect(run).toContain('--no-fail-fast');
  });

  it('leaves out the two measurements that assert nothing', () => {
    const run = calls.find((c) => c.startsWith('nextest run')) ?? '';
    expect(run).toContain('sport_rungs_on_a_real_library');
    expect(run).toContain('detail_sections_measure');
  });

  it('runs the allocator test separately under the vault feature', () => {
    expect(
      calls.some((c) => /^test .*--features synthetic,vault.*original_keep_memory/.test(c))
    ).toBe(true);
  });
});
