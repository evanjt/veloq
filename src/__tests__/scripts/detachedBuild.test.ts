/**
 * Scenario: a device job whose foreground command limit is shorter than a debug
 * build. The build starts detached, each wait returns within one poll step, and
 * the final wait reports the build's own exit code and, on failure, its log tail.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const script = path.join(__dirname, '../../../scripts/detached-build.sh');

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-detached-'));
  const run = (args: string[]) =>
    spawnSync(script, args, {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: process.env.PATH,
        HOME: root,
        VELOQ_DETACHED_DIR: path.join(root, 'state'),
      },
    });
  return { root, run, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

describe('detached-build', () => {
  it('returns running while the build outlasts a poll step, then its success', () => {
    const s = sandbox();
    try {
      expect(s.run(['start', 'ok', '--', 'sh', '-c', 'echo building; sleep 3']).status).toBe(0);
      const early = s.run(['wait', 'ok', '1']);
      expect(early.status).toBe(3);
      expect(early.stdout).toContain('running');
      const done = s.run(['wait', 'ok', '20']);
      expect(done.status).toBe(0);
      expect(done.stdout).toContain('succeeded');
    } finally {
      s.cleanup();
    }
  });

  it('reports failure with the stub exit code and the log tail', () => {
    const s = sandbox();
    try {
      s.run(['start', 'bad', '--', 'sh', '-c', 'echo first; echo gradle exploded >&2; exit 7']);
      const r = s.run(['wait', 'bad', '20']);
      expect(r.status).toBe(7);
      expect(r.stdout).toContain('failed');
      expect(r.stdout).toContain('gradle exploded');
    } finally {
      s.cleanup();
    }
  });

  it('refuses a second start while one is running and reports an unknown build', () => {
    const s = sandbox();
    try {
      s.run(['start', 'slow', '--', 'sleep', '5']);
      expect(s.run(['start', 'slow', '--', 'true']).status).not.toBe(0);
      expect(s.run(['wait', 'never-started', '1']).status).toBe(4);
    } finally {
      s.cleanup();
    }
  });
});
