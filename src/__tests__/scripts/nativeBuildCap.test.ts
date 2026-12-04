/**
 * Scenario: several jobs on one host start native builds at once.
 * Expected behaviour: the host's cap bounds how many hold a build slot at a
 * time, a build that cannot get one is refused when it asks not to wait, and
 * no Gradle daemon is left running from a tree after its build ends.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const script = path.join(__dirname, '../../../scripts/with-android-build-lock.sh');

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-build-cap-'));
}

function env(dir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const clean = { ...process.env };
  delete clean.VELOQ_ANDROID_BUILD_LOCK_HELD;
  return { ...clean, VELOQ_ANDROID_BUILD_LOCK: path.join(dir, 'lock'), ...extra };
}

function holder(dir: string, cap: string) {
  return spawn(
    script,
    ['sh', '-c', 'echo up > "$0"; sleep 30', path.join(dir, `up-${Math.random()}`)],
    {
      stdio: 'ignore',
      env: env(dir, { VELOQ_NATIVE_BUILD_CAP: cap }),
    }
  );
}

async function until(test: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !test(); i++) await new Promise((r) => setTimeout(r, 50));
}

describe('native build cap per host', () => {
  it('refuses a third concurrent build on a host capped at two', async () => {
    const dir = tempDir();
    const first = holder(dir, '2');
    const second = holder(dir, '2');
    try {
      await until(() => fs.readdirSync(dir).filter((f) => f.startsWith('up-')).length === 2);
      expect(fs.readdirSync(dir).filter((f) => f.startsWith('up-'))).toHaveLength(2);
      const third = spawnSync(script, ['true'], {
        env: env(dir, { VELOQ_NATIVE_BUILD_CAP: '2', VELOQ_NATIVE_BUILD_NOWAIT: '1' }),
        encoding: 'utf8',
      });
      expect(third.status).toBe(75);
      expect(third.stderr).toMatch(/2 native builds/);
    } finally {
      first.kill();
      second.kill();
      spawnSync('pkill', ['-f', path.join(dir, 'up-')]);
    }
  });

  it('admits a build once a slot is free again', async () => {
    const dir = tempDir();
    const first = holder(dir, '2');
    try {
      await until(() => fs.readdirSync(dir).some((f) => f.startsWith('up-')));
      const second = spawnSync(script, ['true'], {
        env: env(dir, { VELOQ_NATIVE_BUILD_CAP: '2', VELOQ_NATIVE_BUILD_NOWAIT: '1' }),
      });
      expect(second.status).toBe(0);
    } finally {
      first.kill();
    }
  });

  it('defaults to one build at a time', async () => {
    const dir = tempDir();
    const first = holder(dir, '1');
    try {
      await until(() => fs.readdirSync(dir).some((f) => f.startsWith('up-')));
      const second = spawnSync(script, ['true'], {
        env: env(dir, { VELOQ_NATIVE_BUILD_NOWAIT: '1' }),
      });
      expect(second.status).toBe(75);
    } finally {
      first.kill();
    }
  });

  it('stops the tree’s Gradle daemon when the build ends, and keeps its exit status', () => {
    const dir = tempDir();
    const android = path.join(dir, 'tree', 'android');
    fs.mkdirSync(android, { recursive: true });
    const record = path.join(dir, 'stopped');
    fs.writeFileSync(path.join(android, 'gradlew'), `#!/bin/sh\necho "$@" >> "${record}"\n`, {
      mode: 0o755,
    });
    const run = spawnSync(script, ['sh', '-c', 'exit 3'], {
      cwd: path.join(dir, 'tree'),
      env: env(dir),
    });
    expect(run.status).toBe(3);
    expect(fs.readFileSync(record, 'utf8').trim()).toBe('--stop');
  });
});
