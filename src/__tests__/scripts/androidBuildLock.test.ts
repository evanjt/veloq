import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const projectRoot = path.join(__dirname, '../../..');

const script = path.join(projectRoot, 'scripts/with-android-build-lock.sh');

const checkoutRoot = fs.realpathSync(projectRoot);

const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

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
  vaultIt('is what the build scripts run through', () => {
    expect(packageJson.scripts['android:debug']).toContain('with-android-build-lock.sh');
    expect(packageJson.scripts.android).toContain('run-android.sh dev metro');
    expect(packageJson.scripts['android:standalone']).toContain('run-android.sh dev standalone');
    expect(packageJson.scripts['android:prod']).toContain('run-android.sh production standalone');
  });

  vaultIt('leaves no rebuild alias beside the build commands', () => {
    const justfile = fs.readFileSync(path.join(projectRoot, 'justfile'), 'utf8');
    expect(Object.keys(packageJson.scripts).filter((n) => n.startsWith('rebuild:'))).toEqual([]);
    expect(justfile).not.toMatch(/^rebuild-/m);
    expect(justfile).not.toMatch(/npm run rebuild:/);
  });

  vaultIt('is the only path the justfile takes to Gradle', () => {
    const justfile = fs.readFileSync(path.join(projectRoot, 'justfile'), 'utf8');
    expect(justfile).not.toMatch(/expo run:android/);
    expect(justfile).toMatch(/^android:\n\s+npm run android$/m);
  });

  vaultIt('does not call the justfile check the pre-commit hook', () => {
    const justfile = fs.readFileSync(path.join(projectRoot, 'justfile'), 'utf8');
    const hook = fs.readFileSync(path.join(projectRoot, '.husky/pre-commit'), 'utf8');
    const check = justfile.match(/^# (.*)\ncheck:\n\s+(.*)$/m);
    expect(check).not.toBeNull();
    if (/pre-commit/.test(check![1])) {
      expect(check![2]).toContain('commit-gates.sh');
      expect(hook).toContain('commit-gates.sh');
    }
  });

  vaultIt('takes a lock of its own, so a hand-wrapped build cannot wait on itself', () => {
    const source = fs.readFileSync(script, 'utf8');
    expect(source).toContain('veloq-android-build.lock');
    expect(source).not.toContain('veloq-merge.lock');
    // Re-taking the lock the guide wraps a build in would deadlock the child
    // against its own parent.
    expect(source).not.toMatch(/lock="[^"]*veloq-build\.lock"/);
    // A session-private temp directory would be a lock nobody else can see.
    expect(source).not.toContain('TMPDIR');
  });

  vaultIt('never runs the script on the lock a real build holds', () => {
    // The script's default is the fleet's own lock, which a build holds for a
    // quarter of an hour. A case here that takes it fails on a machine that is
    // merely busy, and says nothing about the script.
    const source = fs.readFileSync(path.join(__dirname, 'androidBuildLock.test.ts'), 'utf8');
    const calls = source
      .split(/\bspawnSync?\(/)
      .slice(1)
      .filter((chunk) => chunk.slice(0, 120).includes('script'));
    expect(calls.length).toBeGreaterThan(0);
    // Each one hands the child an environment, and every environment this file
    // builds names a lock of its own.
    for (const call of calls) {
      expect(call.slice(0, 400)).toMatch(/\benv\b/);
    }
    for (const env of source.split(/\.\.\.process\.env/).slice(1)) {
      expect(env.slice(0, 120)).toContain('VELOQ_ANDROID_BUILD_LOCK');
    }
  });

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

  describe('hands CMake the compiler cache when one is installed', () => {
    /** What the wrapper runs, and nothing else from the system path. */
    const WRAPPER_TOOLS = ['sh', 'flock', 'id', 'true'];

    /**
     * A PATH that holds the wrapper's tools and, when asked, a stand-in `ccache`.
     * `/usr/bin` is never on it: a machine with the real ccache there would find
     * it in the case that says none is installed.
     */
    function pathWith(ccache: boolean): string {
      const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-ccache-bin-'));
      for (const tool of WRAPPER_TOOLS) {
        const found = spawnSync('sh', ['-c', `command -v ${tool}`], {
          encoding: 'utf8',
        }).stdout.trim();
        if (!found) {
          throw new Error(`${tool} is not on this machine's PATH`);
        }
        fs.symlinkSync(found, path.join(bin, tool));
      }
      if (ccache) {
        fs.writeFileSync(path.join(bin, 'ccache'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      }
      return bin;
    }

    function launchers(env: NodeJS.ProcessEnv): string {
      const run = spawnSync(
        script,
        ['sh', '-c', 'echo "$CMAKE_C_COMPILER_LAUNCHER|$CMAKE_CXX_COMPILER_LAUNCHER"'],
        { encoding: 'utf8', env }
      );
      expect(run.status).toBe(0);
      return run.stdout.trim();
    }

    /** The cache base and the hash switch, `unset` where the wrapper set neither. */
    function cacheBase(env: NodeJS.ProcessEnv, cwd?: string): string {
      const run = spawnSync(
        script,
        ['sh', '-c', 'echo "${CCACHE_BASEDIR-unset}|${CCACHE_NOHASHDIR-unset}"'],
        { encoding: 'utf8', env, cwd }
      );
      expect(run.status).toBe(0);
      return run.stdout.trim();
    }

    function clean(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
      delete env.CMAKE_C_COMPILER_LAUNCHER;
      delete env.CMAKE_CXX_COMPILER_LAUNCHER;
      delete env.CCACHE_BASEDIR;
      delete env.CCACHE_NOHASHDIR;
      return env;
    }

    vaultIt('sets both launchers when ccache is on the PATH', () => {
      const env = clean({ ...privateLock(), PATH: pathWith(true) });
      expect(launchers(env)).toBe('ccache|ccache');
    });

    vaultIt('sets neither when ccache is not installed', () => {
      const env = clean({ ...privateLock(), PATH: pathWith(false) });
      expect(launchers(env)).toBe('|');
    });

    vaultIt('keeps a launcher the caller already chose', () => {
      const env = clean({ ...privateLock(), PATH: pathWith(true) });
      env.CMAKE_C_COMPILER_LAUNCHER = 'sccache';
      env.CMAKE_CXX_COMPILER_LAUNCHER = 'sccache';
      expect(launchers(env)).toBe('sccache|sccache');
    });

    vaultIt(
      'bases the cache on the checkout root, so a worktree hits the main checkout objects',
      () => {
        const env = clean({ ...privateLock(), PATH: pathWith(true) });
        expect(cacheBase(env)).toBe(`${checkoutRoot}|1`);
      }
    );

    vaultIt('finds the root from the script, not from the directory the build starts in', () => {
      const env = clean({ ...privateLock(), PATH: pathWith(true) });
      expect(cacheBase(env, os.tmpdir())).toBe(`${checkoutRoot}|1`);
    });

    vaultIt('keeps a cache base the caller already chose', () => {
      const env = clean({ ...privateLock(), PATH: pathWith(true) });
      env.CCACHE_BASEDIR = '/elsewhere';
      expect(cacheBase(env)).toBe('/elsewhere|1');
    });

    vaultIt('sets no cache base when ccache is not installed', () => {
      const env = clean({ ...privateLock(), PATH: pathWith(false) });
      expect(cacheBase(env)).toBe('unset|unset');
    });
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
