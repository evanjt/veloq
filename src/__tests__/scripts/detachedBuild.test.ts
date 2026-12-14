/**
 * Scenario: a device job whose foreground command limit is shorter than a debug
 * build. The build starts detached, each wait returns within one poll step, and
 * the final wait reports the build's own exit code and, on failure, its log tail.
 */
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const script = path.join(__dirname, '../../../scripts/detached-build.sh');

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-detached-'));
  const run = (args: string[]) =>
    spawnSync(script, args, {
      encoding: 'utf8',
      env: {
        ...gitFreeEnv(),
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

  it('names the stored build, HEAD and the JavaScript source when a default build installs an older stamp', () => {
    const s = sandbox();
    try {
      const head = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
        encoding: 'utf8',
        env: gitFreeEnv(),
      }).stdout.trim();
      const stub = 'echo "build-record: the APK is stamped 0123abcd+9f8e7d6c, the tree is x"';
      s.run(['start', 'stored', '--', 'sh', '-c', stub]);
      const r = s.run(['wait', 'stored', '20']);
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('installed build stamp: 0123abcd+9f8e7d6c');
      expect(r.stdout).toContain(`HEAD: ${head}`);
      expect(r.stdout).toMatch(
        /JavaScript is the stored build's until scripts\/serve-tree-js\.sh runs/
      );
    } finally {
      s.cleanup();
    }
  });

  it('prints no stamp lines for a build that installed nothing', () => {
    const s = sandbox();
    try {
      s.run(['start', 'plain', '--', 'sh', '-c', 'echo done']);
      const r = s.run(['wait', 'plain', '20']);
      expect(r.status).toBe(0);
      expect(r.stdout).not.toContain('installed build stamp');
    } finally {
      s.cleanup();
    }
  });
});
