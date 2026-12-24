import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../../scripts/check-apple-target.sh');

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// ssh and rsync are shims, so the script's reading of their exit codes is what runs.
function run(shims: { ssh: string; rsync?: string }) {
  const bin = mkdtempSync(join(tmpdir(), 'apple-target-'));
  dirs.push(bin);
  for (const [name, body] of Object.entries({ rsync: 'exit 0', ...shims })) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return spawnSync('sh', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, VELOQ_APPLE_HOST: 'apple-host' },
  });
}

describe('check-apple-target', () => {
  it('reads an unreachable Mac as not judged, never a pass', () => {
    const r = run({ ssh: 'exit 255' });
    expect(r.status).toBe(3);
    expect(r.stderr).toContain('NOT JUDGED');
    expect(r.stdout).not.toContain('passed');
  });

  it('reads a failed compile as red', () => {
    const r = run({ ssh: 'case "$*" in *cargo*) exit 101 ;; *) exit 0 ;; esac' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('FAILED');
  });

  it('reads a dropped connection mid-compile as not judged', () => {
    const r = run({ ssh: 'case "$*" in *cargo*) exit 255 ;; *) exit 0 ;; esac' });
    expect(r.status).toBe(3);
  });

  it('passes when the compile succeeds', () => {
    const r = run({ ssh: 'exit 0' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('passed');
  });
});
