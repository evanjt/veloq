import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const projectRoot = path.join(__dirname, '../../..');

const script = path.join(projectRoot, 'scripts/with-android-build-lock.sh');

function privateLock(): NodeJS.ProcessEnv {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-android-build-'));
  return { ...process.env, VELOQ_ANDROID_BUILD_LOCK: path.join(dir, 'lock') };
}

const scriptNativeBuildCap = path.join(__dirname, '../../../scripts/with-android-build-lock.sh');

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
    scriptNativeBuildCap,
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

/**
 * Scenario: two agent sessions build the Android app at the same moment, one
 * of them having forgotten to wrap the build in the lock by hand.
 *
 * Expected behaviour: the second waits. Every worktree shares the one
 * `android/` tree, because `android/` is almost entirely gitignored, so two
 * `assembleDebug` runs write the same `mergeDebugResources` directory. When
 * that happened the merge failed on five locale resource files that name
 * nothing about the collision, and thirteen minutes of build went with it.
 *
 * The lock is the build's own. Re-taking the one the guide tells an agent to
 * wrap a build in would deadlock the child against its own parent, so this
 * takes a second lock every build passes through either way.
 */

/**
 * A lock of this test's own, so nothing here waits on the fleet. Every case
 * that runs the script has to pass this: the script's default is the real
 * build lock, and a build holds that for a quarter of an hour. Taking it here
 * blocked one case for the build's whole duration and timed the other out,
 * which failed the suite on a machine that was only busy.
 */

describe('the Android build takes a lock of its own', () => {
  it('runs under an outer flock rather than waiting on itself', () => {
    // The shape the guide's recipe creates: an outer lock taken by hand, the
    // script's own taken inside it. Both stand in for the real ones.
    const outer = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-outer-')), 'lock');
    const run = spawnSync('flock', [outer, script, 'echo', 'nested'], {
      encoding: 'utf8',
      timeout: 15000,
      env: privateLock(),
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('nested');
  });

  it('passes the command through and keeps its exit code', () => {
    const env = privateLock();
    const ok = spawnSync(script, ['echo', 'built'], { encoding: 'utf8', env });
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('built');
    expect(spawnSync(script, ['false'], { encoding: 'utf8', env }).status).not.toBe(0);
  });

  it('serialises two runs rather than letting them interleave', async () => {
    const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-lock-')), 'order');
    const run = (tag: string) =>
      new Promise<void>((resolve) => {
        const child = spawn(
          script,
          ['sh', '-c', `echo ${tag}-in >> ${marker}; sleep 0.4; echo ${tag}-out >> ${marker}`],
          { stdio: 'ignore', env: { ...process.env, VELOQ_ANDROID_BUILD_LOCK: `${marker}.lock` } }
        );
        child.on('close', () => resolve());
      });

    await Promise.all([run('a'), run('b')]);

    const order = fs.readFileSync(marker, 'utf8').trim().split('\n');
    // Interleaved would be a-in, b-in, a-out, b-out. Serialised is one pair
    // then the other, whichever wins the lock.
    expect(order[0].replace(/-in$/, '')).toBe(order[1].replace(/-out$/, ''));
    expect(order[2].replace(/-in$/, '')).toBe(order[3].replace(/-out$/, ''));
  });
});

/**
 * Scenario: several jobs on one host start native builds at once.
 * Expected behaviour: the host's cap bounds how many hold a build slot at a
 * time, a build that cannot get one is refused when it asks not to wait, and
 * no Gradle daemon is left running from a tree after its build ends.
 */

describe('native build cap per host', () => {
  it('refuses a third concurrent build on a host capped at two', async () => {
    const dir = tempDir();
    const first = holder(dir, '2');
    const second = holder(dir, '2');
    try {
      await until(() => fs.readdirSync(dir).filter((f) => f.startsWith('up-')).length === 2);
      expect(fs.readdirSync(dir).filter((f) => f.startsWith('up-'))).toHaveLength(2);
      const third = spawnSync(scriptNativeBuildCap, ['true'], {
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
      const second = spawnSync(scriptNativeBuildCap, ['true'], {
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
      const second = spawnSync(scriptNativeBuildCap, ['true'], {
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
    const run = spawnSync(scriptNativeBuildCap, ['sh', '-c', 'exit 3'], {
      cwd: path.join(dir, 'tree'),
      env: env(dir),
    });
    expect(run.status).toBe(3);
    expect(fs.readFileSync(record, 'utf8').trim()).toBe('--stop');
  });

  it('leaves the Gradle daemon running while another build holds a slot', async () => {
    const dir = tempDir();
    const android = path.join(dir, 'tree', 'android');
    fs.mkdirSync(android, { recursive: true });
    const record = path.join(dir, 'stopped');
    fs.writeFileSync(path.join(android, 'gradlew'), `#!/bin/sh\necho "$@" >> "${record}"\n`, {
      mode: 0o755,
    });
    const first = holder(dir, '2');
    try {
      await until(() => fs.readdirSync(dir).some((f) => f.startsWith('up-')));
      const second = spawnSync(scriptNativeBuildCap, ['true'], {
        cwd: path.join(dir, 'tree'),
        env: env(dir, { VELOQ_NATIVE_BUILD_CAP: '2' }),
      });
      expect(second.status).toBe(0);
      expect(fs.existsSync(record)).toBe(false);
    } finally {
      first.kill();
    }
  });
});
