import { ChildProcess, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const projectRoot = path.join(__dirname, '../../..');

const script = path.join(projectRoot, 'scripts/with-device-lock.sh');

const lockPath = path.join(projectRoot, 'scripts/device-lock-path.sh');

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

const machineLockDir = fs.existsSync(`/tmp/claude-${os.userInfo().uid}`)
  ? `/tmp/claude-${os.userInfo().uid}`
  : '/tmp';

const hasFlock = spawnSync('sh', ['-c', 'command -v flock']).status === 0;

let machineHold: ChildProcess | undefined;

const wrapper = path.join(projectRoot, 'scripts/with-device-lock.sh');

const shell = path.join(projectRoot, 'scripts/device-lock-shell.sh');

const handsetLock = path.join(projectRoot, 'scripts/device-lock-handset.sh');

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

  describe('the handset takes a lock of its own', () => {
    vaultIt('is not the build lock, which a build holds for a quarter of an hour', () => {
      const source = fs.readFileSync(lockPath, 'utf8');
      expect(source).toContain('veloq-device-');
      expect(source).not.toContain('veloq-android-build.lock');
      // A session-private temp directory would be a lock nobody else can see.
      expect(source).not.toContain('TMPDIR');
    });

    vaultIt('keys the lock on the serial, so a phone and an emulator do not queue', () => {
      const env: NodeJS.ProcessEnv = { ...isolated(), ANDROID_SERIAL: PINNED };
      const shown = spawnSync(script, ['sh', '-c', 'printf %s "$VELOQ_DEVICE_LOCK_PATH"'], {
        encoding: 'utf8',
        env,
        timeout: 10000,
      });
      expect(shown.status).toBe(0);
      expect(shown.stdout).toBe(path.join(env.VELOQ_DEVICE_LOCK_DIR!, PINNED_LOCK));
      // The colon cannot go into a filename, so the serial is sanitised into one.
      const source = fs.readFileSync(lockPath, 'utf8');
      expect(source).toContain('ANDROID_SERIAL');
      expect(source).toMatch(/tr -c '[^']+'/);
    });

    vaultIt('passes the command through and keeps its exit code', () => {
      const env = privateLock();
      const ok = spawnSync(script, ['echo', 'measured'], { encoding: 'utf8', env });
      expect(ok.status).toBe(0);
      expect(ok.stdout).toContain('measured');
      expect(spawnSync(script, ['false'], { encoding: 'utf8', env }).status).not.toBe(0);
    });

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

    vaultIt('locks the pinned handset when several are attached and one is named', () => {
      const env: NodeJS.ProcessEnv = { ...isolated([OTHER, PINNED]), ANDROID_SERIAL: PINNED };

      const run = spawnSync(
        path.join(projectRoot, 'scripts/with-device-lock.sh'),
        ['sh', '-c', 'echo "$VELOQ_DEVICE_LOCK_PATH"'],
        { encoding: 'utf8', env, timeout: 10000 }
      );
      expect(run.status).toBe(0);
      expect(run.stdout).toContain(PINNED_LOCK);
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
    /** An invented serial the allowlist cases list beside it. */
    const LISTED = '203.0.113.9:5555';
    const EMULATOR = 'emulator-5554';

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

    vaultIt('refuses through the hand-taken lock too', () => {
      expectRefused(take(unlisted(), 'scripts/device-lock-shell.sh'));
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

    vaultIt('runs on an emulator', () => {
      const run = take(unlisted([EMULATOR]));
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('ran');
    });

    vaultIt(
      'runs on an iOS simulator, whose UDID is a UUID, and not on a phone-shaped UDID',
      () => {
        const simulator = take({
          ...unlisted(),
          ANDROID_SERIAL: '00000000-0000-4000-8000-0000000000aa',
        });
        expect(simulator.status).toBe(0);
        expect(simulator.stdout).toContain('ran');
        expectRefused(
          take({ ...unlisted(), ANDROID_SERIAL: '00008110-000A1B2C3D4E5F60' }),
          '00008110-000A1B2C3D4E5F60'
        );
      }
    );

    vaultIt('runs on a serial listed in VELOQ_TEST_HANDSETS', () => {
      const run = take({ ...unlisted(), VELOQ_TEST_HANDSETS: `${LISTED} ${UNLISTED}` });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('ran');
    });

    vaultIt('runs on a serial listed in the allowlist file, ignoring comment lines', () => {
      const env = unlisted();
      delete env.VELOQ_TEST_HANDSETS;
      const file = path.join(env.XDG_CONFIG_HOME!, 'veloq/test-handsets');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `# the bench phone\n${LISTED}\n  ${UNLISTED}  \n`);
      const run = take(env);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('ran');

      fs.writeFileSync(file, `# ${UNLISTED}\n${LISTED}\n`);
      expectRefused(take(env));
    });

    vaultIt('runs when the run names the serial in VELOQ_ALLOW_HANDSET', () => {
      const run = take({ ...unlisted(), VELOQ_ALLOW_HANDSET: UNLISTED });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('ran');
    });

    vaultIt('still refuses when VELOQ_ALLOW_HANDSET names another serial', () => {
      expectRefused(take({ ...unlisted(), VELOQ_ALLOW_HANDSET: LISTED }));
    });

    vaultIt('refuses an unlisted ANDROID_SERIAL even with an emulator attached', () => {
      expectRefused(take({ ...unlisted([EMULATOR, UNLISTED]), ANDROID_SERIAL: UNLISTED }));
    });

    vaultIt('runs as before with nothing attached', () => {
      const run = take(unlisted([]));
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('ran');
    });
  });

  /**
   * Scenario: an agent drives `adb` by hand under the documented bare `flock`,
   * then reaches for a `scripts/` helper inside that shell.
   *
   * Expected behaviour: the helper runs. Under a bare `flock` it blocked on the
   * lock its own parent held and said "another session holds", so the natural
   * reading was a busy fleet rather than the caller being its own blocker.
   */
  /**
   * Scenario: a Maestro flow runs while another session measures on the same handset.
   *
   * Expected behaviour: the flow waits for the lock. `launchApp` issues `am force-stop`
   * and `clearState` wipes the app's data, so a flow does not share the handset, it
   * resets it. On 2026-09-19 one took the process out from under a CPU measurement
   * that was holding the lock, which cost that measurement.
   */

  describe('every npm script that reaches the handset', () => {
    const scripts: Record<string, string> = JSON.parse(
      fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')
    ).scripts;

    /**
     * Commands that start the app, install over it or drive its input. Maestro
     * counts whether it is reached bare or through `with-maestro.sh`, and
     * `lint-maestro-ids` does not: it reads the flow files off disk.
     */
    const REACHES_HANDSET = /maestro(\.sh)?\s+(test|--)|\badb\b|connectedDebugAndroidTest/;

    /** The two wrappers that take the lock: directly, or through the Maestro one. */
    const TAKES_THE_LOCK = /with-device-lock\.sh|with-maestro\.sh/;

    vaultIt('runs through the device lock', () => {
      const unlocked = Object.entries(scripts)
        .filter(([, command]) => REACHES_HANDSET.test(command))
        .filter(([, command]) => !TAKES_THE_LOCK.test(command))
        .map(([name]) => name);
      expect(unlocked).toEqual([]);
    });
  });

  describe('a hand-taken lock', () => {
    const shell = path.join(projectRoot, 'scripts/device-lock-shell.sh');

    vaultIt('marks itself taken, so a helper underneath runs rather than waiting', () => {
      const env = privateLock();
      const run = spawnSync(shell, ['sh', '-c', `${script} echo through`], {
        encoding: 'utf8',
        env,
        timeout: 10000,
      });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain('through');
    });

    vaultIt('derives the same lock path the wrapper does', () => {
      const env: NodeJS.ProcessEnv = { ...isolated(), ANDROID_SERIAL: PINNED };
      const show = (target: string) =>
        spawnSync(target, ['sh', '-c', 'printf %s "$VELOQ_DEVICE_LOCK_PATH"'], {
          encoding: 'utf8',
          env,
          timeout: 10000,
        });
      const held = show(shell);
      expect(held.status).toBe(0);
      expect(held.stdout).toBe(path.join(env.VELOQ_DEVICE_LOCK_DIR!, PINNED_LOCK));
      expect(show(script).stdout).toBe(held.stdout);
    });

    vaultIt('serialises against the wrapper, so two sessions still queue', async () => {
      const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-device-')), 'order');
      const run = (target: string, tag: string) =>
        new Promise<void>((resolve) => {
          const child = spawn(
            target,
            ['sh', '-c', `echo ${tag}-in >> ${marker}; sleep 0.4; echo ${tag}-out >> ${marker}`],
            {
              stdio: 'ignore',
              env: { ...isolated(), VELOQ_DEVICE_LOCK: `${marker}.lock` },
            }
          );
          child.on('close', () => resolve());
        });

      await Promise.all([run(shell, 'a'), run(script, 'b')]);

      const order = fs.readFileSync(marker, 'utf8').trim().split('\n');
      expect(order).toHaveLength(4);
      expect(order[1]).toBe(`${order[0].split('-')[0]}-out`);
    });

    vaultIt('is what the wrapper header tells an agent to take', () => {
      expect(fs.readFileSync(script, 'utf8')).toContain('device-lock-shell.sh');
      // The waiting line has to admit the caller may be its own blocker.
      expect(fs.readFileSync(script, 'utf8')).toMatch(/holds.*including you|you may be holding/i);
    });
  });

  /**
   * Scenario: one handset drops off the network and its transport stays in
   * `adb devices` as `offline`, while another is connected and healthy.
   *
   * Expected behaviour: the run refuses and names the offline entry. Maestro
   * enumerates every transport and answers "Device <the healthy one> was
   * requested, but it is not connected", which reads as the named handset having
   * dropped rather than an unrelated entry poisoning the enumeration. Seen on
   * Maestro 2.1.0: `--device`, `--udid`, `-p android` and
   * `ANDROID_SERIAL` all behaved the same way.
   */

  describe('the Maestro wrapper', () => {
    const wrapper = path.join(projectRoot, 'scripts/with-maestro.sh');

    /** A PATH holding stub `adb` and `maestro`, so nothing reaches a handset. */
    function stubbed(devices: string): { env: NodeJS.ProcessEnv; ran: string } {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-maestro-'));
      const ran = path.join(dir, 'ran');
      fs.writeFileSync(path.join(dir, 'adb'), `#!/bin/sh\ncat <<'EOF'\n${devices}\nEOF\n`, {
        mode: 0o755,
      });
      fs.writeFileSync(path.join(dir, 'maestro'), `#!/bin/sh\necho "$@" > ${ran}\n`, {
        mode: 0o755,
      });
      const stub: { env: NodeJS.ProcessEnv; ran: string } = {
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          VELOQ_DEVICE_LOCK: path.join(dir, 'lock'),
          VELOQ_DEVICE_LOCK_HELD: '',
          ANDROID_SERIAL: '203.0.113.11:5555',
          XDG_CONFIG_HOME: dir,
        },
        ran,
      };
      // The pinned handset is the test handset, whatever the machine's own allowlist says.
      stub.env.VELOQ_TEST_HANDSETS = stub.env.ANDROID_SERIAL;
      delete stub.env.VELOQ_ALLOW_HANDSET;
      return stub;
    }

    const HEALTHY = 'List of devices attached\n203.0.113.11:5555\tdevice';
    const WITH_OFFLINE = `${HEALTHY}\n203.0.113.12:5555\toffline`;

    vaultIt('refuses while a transport is offline, and names it', () => {
      const { env, ran } = stubbed(WITH_OFFLINE);

      const run = spawnSync(wrapper, ['test', '.maestro/'], { encoding: 'utf8', env });

      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain('203.0.113.12:5555');
      expect(fs.existsSync(ran)).toBe(false);
    });

    vaultIt('says Maestro refuses every device, not the one that dropped', () => {
      const { env } = stubbed(WITH_OFFLINE);

      const run = spawnSync(wrapper, ['test', '.maestro/'], { encoding: 'utf8', env });

      expect(run.stderr).toMatch(/every device|all devices/i);
      expect(run.stderr).toContain('adb disconnect');
    });

    vaultIt('runs Maestro with its arguments when every transport is healthy', () => {
      const { env, ran } = stubbed(HEALTHY);

      const run = spawnSync(wrapper, ['test', '.maestro/', '--include-tags=tier0'], {
        encoding: 'utf8',
        env,
      });

      expect(run.status).toBe(0);
      expect(fs.readFileSync(ran, 'utf8')).toContain(
        'test -e APP_ID=com.veloq.app.dev .maestro/ --include-tags=tier0'
      );
    });

    vaultIt('takes the device lock, so a flow does not reset another run', () => {
      const source = fs.readFileSync(wrapper, 'utf8');
      expect(source).toContain('with-device-lock.sh');
      expect(source).toContain('VELOQ_DEVICE_LOCK_HELD');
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
  /**
   * Scenario: a caller pipes its input into the wrapper, which runs the command
   * asynchronously. `adb shell` also reads stdin unless `-n` is given, so the
   * lock's own calls to the handset must not take the input before the command
   * starts.
   *
   * Expected behaviour: the wrapped command reads the piped input unchanged.
   */
  vaultIt('hands its piped input down to the wrapped command', () => {
    const { host } = fakeHandset();
    const run = spawnSync(handsetLock, ['cat'], {
      encoding: 'utf8',
      input: 'hi',
      env: host('alpha', { VELOQ_DEVICE_SERIAL: SERIAL }),
      timeout: 10000,
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('hi');
  });

  vaultIt('runs the wrapped command when its own input is closed', () => {
    const { host } = fakeHandset();
    const run = spawnSync('sh', ['-c', `${handsetLock} echo ran <&-`], {
      encoding: 'utf8',
      env: host('alpha', { VELOQ_DEVICE_SERIAL: SERIAL }),
      timeout: 10000,
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('ran\n');
  });

  vaultIt('runs a wrapped shell that reads its commands from the piped input', () => {
    const { host } = fakeHandset();
    const run = spawnSync(handsetLock, ['sh'], {
      encoding: 'utf8',
      input: 'echo one\n',
      env: host('alpha', { VELOQ_DEVICE_SERIAL: SERIAL }),
      timeout: 10000,
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('one\n');
  });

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

  vaultIt('refuses the hand-taken shell the same way', async () => {
    const { host, lockDir } = fakeHandset();
    const ready = path.join(path.dirname(lockDir), 'ready');
    const first = spawn(shell, ['sh', '-c', `touch ${ready}; sleep 3`], {
      stdio: 'ignore',
      env: host('alpha'),
    });
    for (let i = 0; i < 100 && !fs.existsSync(ready); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const second = spawnSync(shell, ['sh', '-c', 'echo ran'], {
      encoding: 'utf8',
      env: host('beta'),
      timeout: 10000,
    });
    first.kill();
    expect(second.stdout).not.toContain('ran');
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('alpha');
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

  vaultIt('takes it a second time for nobody underneath a hold', () => {
    const { host, lockDir } = fakeHandset();
    const run = spawnSync(
      shell,
      ['sh', '-c', `${wrapper} sh -c 'test -d ${lockDir} && echo through'`],
      { encoding: 'utf8', env: host('alpha'), timeout: 10000 }
    );
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('through');
  });

  vaultIt('refuses a hold whose directory is fresh and has no holder line yet', () => {
    const { host, lockDir } = fakeHandset();
    fs.mkdirSync(lockDir);
    const run = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env: host('beta') });
    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toContain('ran');
    expect(run.stderr).toContain('held');
    expect(run.stderr).not.toContain('taking over');
    expect(fs.existsSync(lockDir)).toBe(true);
  });

  vaultIt('refuses a hold whose holder line is still empty while it is being written', () => {
    const { host, lockDir } = fakeHandset();
    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, 'holder'), '');
    const run = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env: host('beta') });
    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toContain('ran');
    expect(run.stderr).toContain('held');
    expect(fs.existsSync(lockDir)).toBe(true);
  });

  vaultIt('takes over a hold with no holder line once its directory is past the grace', () => {
    const { host, lockDir } = fakeHandset();
    fs.mkdirSync(lockDir);
    fs.utimesSync(lockDir, 1000, 1000);
    const run = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env: host('beta') });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('ran');
    expect(run.stderr).toMatch(/taking over .* aged \d+s/);
  });

  vaultIt('takes over a holder older than the stated limit', () => {
    const { host, lockDir } = fakeHandset();
    fs.mkdirSync(lockDir);
    fs.writeFileSync(
      path.join(lockDir, 'holder'),
      `host=gone pid=1 item=old since=${nowSeconds() - 99999}\n`
    );
    const run = spawnSync(wrapper, ['echo', 'ran'], {
      encoding: 'utf8',
      env: host('beta', { VELOQ_DEVICE_LOCK_MAX_AGE: '3600' }),
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('ran');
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

  vaultIt('refuses a recent holder on another host even when its pid means nothing here', () => {
    const { host, lockDir } = fakeHandset();
    fs.mkdirSync(lockDir);
    fs.writeFileSync(
      path.join(lockDir, 'holder'),
      `host=alpha pid=2147483646 item=busy since=${nowSeconds()}\n`
    );
    const run = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env: host('beta') });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('busy');
  });

  vaultIt('takes nothing on the handset when no handset is attached to name', () => {
    const { host, root } = fakeHandset();
    const bin = path.join(root, 'empty');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'adb'), "#!/bin/sh\necho 'List of devices attached'\n", {
      mode: 0o755,
    });
    const env = host('alpha');
    delete env.ANDROID_SERIAL;
    env.PATH = `${bin}:${env.PATH}`;
    const run = spawnSync(wrapper, ['echo', 'ran'], { encoding: 'utf8', env });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('ran');
  });
});
