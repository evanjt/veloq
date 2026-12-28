import { ChildProcess, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const projectRoot = path.join(__dirname, '../../..');

const script = path.join(projectRoot, 'scripts/with-device-lock.sh');

const PINNED = '198.51.100.7:5555';

const OTHER = '198.51.100.8:5555';

const PINNED_LOCK = 'veloq-device-198.51.100.7_5555.lock';

function isolated(attached: string[] = []): NodeJS.ProcessEnv {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-device-'));
  const listing = attached.map((serial) => `${serial}\\tdevice\\n`).join('');
  fs.writeFileSync(
    path.join(dir, 'adb'),
    `#!/bin/sh\nprintf 'List of devices attached\\n${listing}'\n`,
    { mode: 0o755 }
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    VELOQ_DEVICE_LOCK_DIR: dir,
    VELOQ_DEVICE_LOCK_HANDSET: '0',
    // The suite's own test handsets, so no allowlist on the machine running it applies.
    VELOQ_TEST_HANDSETS: `${PINNED} ${OTHER}`,
    XDG_CONFIG_HOME: dir,
  };
  for (const name of [
    'VELOQ_ALLOW_HANDSET',
    'ANDROID_SERIAL',
    'VELOQ_DEVICE_SERIAL',
    'VELOQ_DEVICE_LOCK',
    'VELOQ_DEVICE_LOCK_PATH',
    'VELOQ_DEVICE_LOCK_HELD',
    'VELOQ_DEVICE_LOCK_AMBIGUOUS',
  ]) {
    delete env[name];
  }
  return env;
}

function privateLock(): NodeJS.ProcessEnv {
  const env = isolated();
  return { ...env, VELOQ_DEVICE_LOCK: path.join(env.VELOQ_DEVICE_LOCK_DIR!, 'lock') };
}

/** A directory of links to every system command except `flock`, so `command -v flock` fails. */
function withoutFlockBin(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-noflock-'));
  const linked = new Set<string>();
  for (const source of ['/usr/local/bin', '/usr/bin', '/bin']) {
    if (!fs.existsSync(source)) continue;
    for (const name of fs.readdirSync(source)) {
      if (name === 'flock' || linked.has(name)) continue;
      linked.add(name);
      fs.symlinkSync(path.join(source, name), path.join(dir, name));
    }
  }
  return dir;
}

const machineLockDir = fs.existsSync(`/tmp/claude-${os.userInfo().uid}`)
  ? `/tmp/claude-${os.userInfo().uid}`
  : '/tmp';

const hasFlock = spawnSync('sh', ['-c', 'command -v flock']).status === 0;

let machineHold: ChildProcess | undefined;

const wrapper = path.join(projectRoot, 'scripts/with-device-lock.sh');

const nowSeconds = () => Number(spawnSync('date', ['+%s'], { encoding: 'utf8' }).stdout.trim());

const SERIAL = '192.0.2.7:5555';

function fakeHandset() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-handset-'));
  const bin = path.join(root, 'bin');
  const handset = path.join(root, 'handset');
  fs.mkdirSync(bin);
  fs.mkdirSync(handset);
  fs.writeFileSync(
    path.join(bin, 'adb'),
    `#!/bin/sh
[ "$1" = "-s" ] && shift 2
case "$1" in
  devices) printf 'List of devices attached\\n${SERIAL}\\tdevice\\n'; exit 0 ;;
  shell) shift; cat >/dev/null; cmd=$(printf '%s' "$*" | sed "s#/data/local/tmp#${handset}#g"); exec sh -c "$cmd" ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  const lockDir = path.join(handset, 'veloq-device-lock');
  /** One run's environment: its own local lock file, so it stands in for its own host. */
  const host = (name: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    ANDROID_SERIAL: SERIAL,
    VELOQ_TEST_HANDSETS: SERIAL,
    VELOQ_ALLOW_HANDSET: '',
    VELOQ_DEVICE_LOCK: path.join(root, `${name}.lock`),
    VELOQ_DEVICE_LOCK_HELD: '',
    VELOQ_DEVICE_LOCK_HANDSET: '1',
    VELOQ_DEVICE_LOCK_WAIT: '0',
    VELOQ_DEVICE_HOST: name,
    VELOQ_DEVICE_ITEM: `item-${name}`,
    ...extra,
  });
  return { root, lockDir, host };
}

describe('deviceLock', () => {
  /**
   * Scenario: two agent sessions measure on the one handset at the same moment.
   * Claiming a task locks the task, not the hardware, and two tasks can need the
   * same phone.
   *
   * Expected behaviour: the second waits. Two sessions measuring at once can have
   * one reset `gfxinfo` and read a frame histogram back that carries the other's
   * map load, and nothing in either run says so.
   */

  /** Sourced by both takers of the lock, so the path is derived in one place. */

  /** Invented serials, so a lock derived from one names no handset anybody drives. */

  /**
   * An environment whose lock directory and `adb` are this test's own, so a taker
   * that derives its lock path from the serial derives it under a temporary
   * directory and reads the attached handsets from a stub rather than the machine.
   */

  /** A lock of this test's own, so nothing here waits on the fleet's handset. */

  /**
   * Scenario: a session holds the machine's lock for a handset while this suite
   * runs, which is the ordinary state of a machine where jobs drive phones.
   *
   * Expected behaviour: nothing here waits on it. The suite holds the machine's
   * lock for the serial it pins for its whole run, so a taker that derives its
   * path outside its temporary directory blocks and times out rather than
   * passing on a quiet machine.
   */

  beforeAll(async () => {
    if (!hasFlock) return;
    const held = path.join(machineLockDir, PINNED_LOCK);
    // The holder execs into the sleep, so killing it closes the descriptor the lock is on.
    machineHold = spawn('sh', ['-c', 'exec 9>"$1" && flock 9 && exec sleep 3600', 'sh', held], {
      stdio: 'ignore',
    });
    for (let i = 0; i < 100; i++) {
      if (spawnSync('flock', ['-n', held, 'true']).status !== 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`could not hold ${held}`);
  });

  afterAll(() => {
    machineHold?.kill();
  });

  // Which scripts drive the handset, and that each takes this lock, is
  // `scripts/lint-device-drivers.mjs`, which finds them rather than listing them.

  describe('the PIN library sourced by a driver', () => {
    const pin = (env: NodeJS.ProcessEnv) =>
      spawnSync(
        'sh',
        [
          '-c',
          `. ${path.join(projectRoot, 'scripts/lib/device-pin.sh')}; veloq_pin_set emulator-5554`,
        ],
        { encoding: 'utf8', env }
      );

    it('sets no PIN and fails when the caller does not hold the lock', () => {
      const env = isolated();
      delete env.CI;
      const run = pin(env);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('device lock is not held');
    });

    it('goes on to the emulator when the lock is held', () => {
      const run = pin({ ...isolated(), VELOQ_DEVICE_LOCK_HELD: '1' });
      expect(run.stderr).not.toContain('device lock is not held');
    });

    it('sets the PIN on CI, whose suite runner takes no lock for its one emulator', () => {
      const run = pin({ ...isolated(), CI: 'true' });
      expect(run.status).toBe(0);
      expect(run.stderr).not.toContain('device lock is not held');
    });
  });

  describe('the handset takes a lock of its own', () => {
    it('takes nothing when it is already held, so a run cannot wait on itself', () => {
      // B624 one layer down: a flock is held per open file description, so a
      // second take blocks the child against its own parent.
      const env = { ...privateLock(), VELOQ_DEVICE_LOCK_HELD: '1' };
      const run = spawnSync(script, ['sh', '-c', 'echo through'], {
        encoding: 'utf8',
        env,
        timeout: 10000,
      });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('through');
    });

    /**
     * Scenario: both handsets are attached and the run pins one of them inside
     * the shell the wrapper started, which is how every hand-driven measurement
     * reaches a named device.
     *
     * Expected behaviour: the wrapper refuses rather than guessing. Guessing takes
     * one handset's lock for a session that drives the other, so two sessions
     * can hold different locks and drive the one phone, which is the
     * collision the lock exists to stop.
     */
    it('refuses to guess a serial when several handsets are attached', () => {
      const env = isolated([OTHER, PINNED]);

      for (const taker of ['scripts/with-device-lock.sh', 'scripts/device-lock-shell.sh']) {
        const run = spawnSync(path.join(projectRoot, taker), ['sh', '-c', 'echo ran'], {
          encoding: 'utf8',
          env,
          timeout: 10000,
        });
        expect(run.stdout).not.toContain('ran');
        expect(run.status).not.toBe(0);
        expect(run.stderr).toContain(OTHER);
        expect(run.stderr).toContain(PINNED);
        expect(run.stderr).toContain('ANDROID_SERIAL');
      }
    });

    it('serialises two runs rather than letting them interleave', async () => {
      const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-device-')), 'order');
      const run = (tag: string) =>
        new Promise<void>((resolve) => {
          const child = spawn(
            script,
            ['sh', '-c', `echo ${tag}-in >> ${marker}; sleep 0.4; echo ${tag}-out >> ${marker}`],
            {
              stdio: 'ignore',
              env: { ...isolated(), VELOQ_DEVICE_LOCK: `${marker}.lock` },
            }
          );
          child.on('close', () => resolve());
        });

      await Promise.all([run('a'), run('b')]);

      const order = fs.readFileSync(marker, 'utf8').trim().split('\n');
      expect(order).toHaveLength(4);
      expect(order[1]).toBe(`${order[0].split('-')[0]}-out`);
    });
  });

  describe('a machine without flock', () => {
    /**
     * Scenario: a machine has no `flock` on its path. The wrapper runs its command
     * without the local lock, and that command is `with-maestro.sh`, which
     * re-enters the wrapper for as long as the held marker is unset.
     *
     * Expected behaviour: the command runs once. The no-flock branch marks the
     * lock held as the flock branch does, so the re-entry takes nothing further.
     */
    it('runs the command once when the command re-enters the wrapper', () => {
      const env = isolated();
      const dir = env.VELOQ_DEVICE_LOCK_DIR!;
      env.PATH = `${dir}:${withoutFlockBin()}`;
      const log = path.join(dir, 'ran');
      const command = path.join(dir, 'reenter');
      fs.writeFileSync(
        command,
        `#!/bin/sh\nif [ -z "\${VELOQ_DEVICE_LOCK_HELD:-}" ]; then exec '${wrapper}' "$0" "$@"; fi\necho ran >> '${log}'\n`,
        { mode: 0o755 }
      );

      const run = spawnSync(wrapper, [command], { encoding: 'utf8', env, timeout: 10000 });

      expect(run.status).toBe(0);
      expect(fs.readFileSync(log, 'utf8')).toBe('ran\n');
    });
  });

  /**
   * Scenario: a headless run resolves the lock to a phone nobody designated for
   * testing, such as someone's own handset left connected to the machine.
   *
   * Expected behaviour: the lock refuses before anything reaches the phone. The
   * rigs behind it uninstall the app or clear its data, so a run that lands on
   * the wrong handset wipes a real library. Emulators, an allowlisted serial and
   * a run that names the serial in `VELOQ_ALLOW_HANDSET` pass.
   */

  describe('a handset that is not a test handset', () => {
    /** An invented serial on no allowlist. */
    const UNLISTED = '192.0.2.40:5555';

    /** One attached handset, no allowlist anywhere, and a lock of the test's own. */
    function unlisted(attached: string[] = [UNLISTED]): NodeJS.ProcessEnv {
      const env = isolated(attached);
      return {
        ...env,
        VELOQ_TEST_HANDSETS: '',
        VELOQ_DEVICE_LOCK: path.join(env.VELOQ_DEVICE_LOCK_DIR!, 'lock'),
      };
    }

    function take(env: NodeJS.ProcessEnv, taker = 'scripts/with-device-lock.sh') {
      return spawnSync(path.join(projectRoot, taker), ['sh', '-c', 'echo ran'], {
        encoding: 'utf8',
        env,
        timeout: 10000,
      });
    }

    function expectRefused(run: ReturnType<typeof take>, serial = UNLISTED) {
      expect(run.stdout).not.toContain('ran');
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain(serial);
      expect(run.stderr).toContain('VELOQ_ALLOW_HANDSET');
    }

    it('refuses an attached handset on no allowlist', () => {
      expectRefused(take(unlisted()));
    });

    it('sends the refused handset nothing', () => {
      const env = unlisted();
      const calls = path.join(env.VELOQ_DEVICE_LOCK_DIR!, 'adb-calls');
      fs.writeFileSync(
        path.join(env.VELOQ_DEVICE_LOCK_DIR!, 'adb'),
        `#!/bin/sh\necho "$*" >> ${calls}\nprintf 'List of devices attached\\n${UNLISTED}\\tdevice\\n'\n`,
        { mode: 0o755 }
      );
      expectRefused(take({ ...env, VELOQ_DEVICE_LOCK_HANDSET: '1' }));
      expect(fs.readFileSync(calls, 'utf8').trim().split('\n')).toEqual(['devices']);
    });
  });
});

/**
 * Scenario: two hosts drive one network-attached handset. Each host has its own
 * local lock file, so a flock on it serialises nobody on the other host.
 *
 * Expected behaviour: the lock is also taken on the handset, so the second taker
 * refuses while the first holds and names the first's host, item and age.
 */

/** The shell's clock: the suite's own `Date` is frozen. */

/** A handset directory shared by every run, behind a stub `adb` that maps `/data/local/tmp` onto it. */

describe('the lock held on the handset', () => {
  it('refuses a second host while the first holds, naming the holder', async () => {
    const { host, lockDir } = fakeHandset();
    const ready = path.join(path.dirname(lockDir), 'ready');
    const first = spawn(wrapper, ['sh', '-c', `touch ${ready}; sleep 3`], {
      stdio: 'ignore',
      env: host('alpha'),
    });
    for (let i = 0; i < 100 && !fs.existsSync(ready); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(fs.existsSync(lockDir)).toBe(true);

    const second = spawnSync(wrapper, ['sh', '-c', 'echo ran'], {
      encoding: 'utf8',
      env: host('beta'),
      timeout: 10000,
    });
    first.kill();

    expect(second.stdout).not.toContain('ran');
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('alpha');
    expect(second.stderr).toContain('item-alpha');
  });

  it('releases on exit, keeping the command exit code, so the next host can take it', () => {
    const { host, lockDir } = fakeHandset();
    const failed = spawnSync(wrapper, ['sh', '-c', 'exit 7'], { env: host('alpha') });
    expect(failed.status).toBe(7);
    expect(fs.existsSync(lockDir)).toBe(false);

    const next = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env: host('beta') });
    expect(next.status).toBe(0);
    expect(next.stdout).toContain('ran');
  });

  it('takes over a holder on this host whose process is dead', () => {
    const { host, lockDir } = fakeHandset();
    fs.mkdirSync(lockDir);
    fs.writeFileSync(
      path.join(lockDir, 'holder'),
      `host=alpha pid=2147483646 item=old since=${nowSeconds()}\n`
    );
    const run = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env: host('alpha') });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('ran');
  });

  /**
   * Scenario: the holder line names a pid that no longer runs here (a process in
   * another pid namespace, or a launcher that exited while its command lives on),
   * yet a process of the same serial still holds the handset.
   *
   * Expected behaviour: the hold is refused and its directory stays.
   */
  it('refuses a dead-pid holder line while a live process still holds the serial', async () => {
    const { host, lockDir, root } = fakeHandset();
    fs.mkdirSync(lockDir);
    fs.writeFileSync(
      path.join(lockDir, 'holder'),
      `host=alpha pid=2147483646 item=busy since=${nowSeconds()}\n`
    );
    const live = spawn('flock', [path.join(root, 'alpha.lock.handset'), 'sleep', '5'], {
      stdio: 'ignore',
    });
    await new Promise((r) => setTimeout(r, 300));
    const run = spawnSync(wrapper, ['echo', 'ran'], {
      encoding: 'utf8',
      env: host('alpha'),
      timeout: 10000,
    });
    live.kill();
    expect(run.status).toBe(75);
    expect(run.stdout).not.toContain('ran');
    expect(run.stderr).not.toContain('taking over');
    expect(fs.existsSync(lockDir)).toBe(true);
  });
});
