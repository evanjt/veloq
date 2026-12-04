/**
 * Scenario: the main checkout's `target/` grows without bound.
 * Expected behaviour: the sweep removes files older than the age given, keeps
 * newer ones, and does nothing while a cargo or rustc process is running.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const script = path.join(__dirname, '../../../scripts/sweep-target.sh');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-sweep-'));
  const oldFile = path.join(dir, 'debug/old.o');
  const newFile = path.join(dir, 'debug/new.o');
  fs.mkdirSync(path.join(dir, 'debug'));
  fs.writeFileSync(oldFile, 'x');
  fs.writeFileSync(newFile, 'x');
  const past = new Date(Date.now() - 30 * 86400_000);
  fs.utimesSync(oldFile, past, past);
  return { dir, oldFile, newFile };
}

describe('sweep-target', () => {
  it('removes files older than the age and keeps newer ones', () => {
    const { dir, oldFile, newFile } = fixture();
    const r = spawnSync(script, [dir, '14'], {
      encoding: 'utf8',
      env: { ...process.env, VELOQ_SWEEP_BUSY_PATTERN: '^$' },
    });
    expect(r.status).toBe(0);
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(newFile)).toBe(true);
  });

  it('does nothing while a build is running', () => {
    const { dir, oldFile } = fixture();
    const r = spawnSync(script, [dir, '14'], {
      encoding: 'utf8',
      env: { ...process.env, VELOQ_SWEEP_BUSY_PATTERN: '^(node|sh|jest)' },
    });
    expect(r.status).toBe(0);
    expect(fs.existsSync(oldFile)).toBe(true);
  });
});
