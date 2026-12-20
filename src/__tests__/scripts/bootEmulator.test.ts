import { spawn, execFileSync } from 'child_process';
import fs, * as fsDeviceDriversGuard from 'fs';
import os, * as osDeviceDriversGuard from 'os';
import path, * as pathDeviceDriversGuard from 'path';
import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';

const SCRIPT = path.resolve(__dirname, '../../../scripts/boot-emulator.sh');

const SERIAL = 'emulator-5554';

const IMAGE = 'Quarry_Phone';

const OTHER_IMAGE = 'Orchard_Tablet';

function rig(running?: string, register = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boot-emulator-'));
  if (running) fs.writeFileSync(path.join(dir, 'running'), running);
  fs.writeFileSync(
    path.join(dir, 'adb'),
    [
      '#!/bin/sh',
      `state="${dir}/running"`,
      'if [ "$1" = "devices" ]; then',
      '  echo "List of devices attached"',
      `  [ ! -f "$state" ] || printf '${SERIAL}\\tdevice\\n'`,
      '  exit 0',
      'fi',
      `[ "$1" = "-s" ] && [ "$2" = "${SERIAL}" ] && [ -f "$state" ] || exit 1`,
      'shift 2',
      'case "$*" in',
      `  "emu avd name") cat "$state"; echo; echo OK ;;`,
      '  "shell getprop sys.boot_completed") echo 1 ;;',
      '  *) exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  fs.writeFileSync(
    path.join(dir, 'emulator'),
    [
      '#!/bin/sh',
      `printf '%s\\n' "$*" >> "${dir}/launches.log"`,
      'sleep 1',
      register
        ? [
            `if [ "$1" = "-avd" ]; then`,
            `  : > "${dir}/running.next"`,
            `  printf '%s' "$2" > "${dir}/running.next"`,
            `  mv "${dir}/running.next" "${dir}/running"`,
            'fi',
          ].join('\n')
        : 'exit 1',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  const env: NodeJS.ProcessEnv = {
    ...gitFreeEnv(),
    PATH: `${dir}:${process.env.PATH}`,
    VELOQ_DEVICE_LOCK_DIR: dir,
    VELOQ_EMULATOR_POLL: '0.1',
    VELOQ_EMULATOR_BOOT_TIMEOUT: '20',
    ANDROID_AVD_HOME: path.join(dir, 'avd'),
  };
  for (const name of [
    'ANDROID_SERIAL',
    'VELOQ_DEVICE_SERIAL',
    'VELOQ_DEVICE_LOCK',
    'VELOQ_DEVICE_LOCK_PATH',
    'VELOQ_DEVICE_LOCK_HELD',
    'VELOQ_EMULATOR_LOCK',
    'VELOQ_EMULATOR_LOCK_PATH',
    'VELOQ_EMULATOR_LOCK_HELD',
  ]) {
    delete env[name];
  }
  return { dir, env };
}

function boot(dir: string, env: NodeJS.ProcessEnv, image: string) {
  const child = spawn('sh', [SCRIPT, image], { cwd: dir, env: { ...gitFreeEnv(), ...env } });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (status) => resolve({ status, stdout: stdout.trim(), stderr }))
  );
}

/** An image's config.ini under the rig's AVD home, with `size` as its data partition line. */
function avdConfig(dir: string, image: string, size?: string): string {
  const avdDir = path.join(dir, 'avd', `${image}.avd`);
  fs.mkdirSync(avdDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'avd', `${image}.ini`), `path=${avdDir}\n`);
  const config = path.join(avdDir, 'config.ini');
  const lines = ['hw.ramSize = 4096'];
  if (size) lines.push(`disk.dataPartition.size = ${size}`);
  lines.push('sdcard.size = 512 MB', '');
  fs.writeFileSync(config, lines.join('\n'));
  return config;
}

function launches(dir: string): string[] {
  const log = path.join(dir, 'launches.log');
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
}

const GUARD = pathDeviceDriversGuard.resolve(__dirname, '../../../scripts/lint-device-drivers.mjs');

const LOCKED = [
  'if [ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ]; then',
  '  exec "$(dirname "$0")/with-device-lock.sh" "$0" "$@"',
  'fi',
].join('\n');

const SIMULATOR_LOCKED = [
  'if [ -z "${VELOQ_SIM_LOCK_HELD:-}" ]; then',
  '  exec "$(dirname "$0")/with-simulator-lock.sh" "$udid" "$0" "$@"',
  'fi',
].join('\n');

function guard(files: Record<string, string>) {
  const root = fsDeviceDriversGuard.mkdtempSync(
    pathDeviceDriversGuard.join(osDeviceDriversGuard.tmpdir(), 'veloq-drivers-')
  );
  for (const [file, body] of Object.entries(files)) {
    fsDeviceDriversGuard.mkdirSync(
      pathDeviceDriversGuard.dirname(pathDeviceDriversGuard.join(root, file)),
      { recursive: true }
    );
    fsDeviceDriversGuard.writeFileSync(pathDeviceDriversGuard.join(root, file), body);
  }
  initFixtureRepo(root);
  try {
    const out = execFileSync('node', [GUARD, '--root', root], {
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  } finally {
    fsDeviceDriversGuard.rmSync(root, { recursive: true, force: true });
  }
}

describe('bootEmulator', () => {
  /**
   * Scenario: two jobs on one host each want an Android emulator and each boot
   * their own. Two emulators beside a native build push the host into swap.
   *
   * Expected behaviour: booting goes through one host-wide emulator lock. The
   * first boot launches the emulator and holds the lock until it has booted; a
   * second boot started at the same moment waits, names who holds the lock, and
   * then reuses the running emulator rather than launching another. A request
   * for a different image while one is running is refused, naming what runs.
   */

  /** The serial the stub emulator registers as, and invented image names. */

  /**
   * Stub `adb` and `emulator` in a directory of their own. The emulator logs its
   * launch, waits a moment as a boot does, then registers by writing `running`
   * with its image name; `adb` lists it from that file and answers its image
   * name and its boot property. `register: false` makes an emulator that exits
   * without ever registering, as one does on a broken image.
   */

  describe('booting an emulator on a shared host', () => {
    it('launches one emulator for two boots started together', async () => {
      const { dir, env } = rig();

      const results = await Promise.all([boot(dir, env, IMAGE), boot(dir, env, IMAGE)]);

      expect(results.map((r) => r.status)).toEqual([0, 0]);
      expect(results.map((r) => r.stdout)).toEqual([SERIAL, SERIAL]);
      expect(launches(dir)).toHaveLength(1);
      expect(launches(dir)[0]).toContain(`-avd ${IMAGE}`);
    });

    vaultIt('names the boot that holds the host while another waits', async () => {
      const { dir, env } = rig();

      const first = boot(dir, env, IMAGE);
      for (let i = 0; i < 250 && launches(dir).length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const second = await boot(dir, env, IMAGE);
      await first;

      expect(second.status).toBe(0);
      expect(second.stdout).toBe(SERIAL);
      expect(second.stderr).toContain('boot-emulator: another session holds the emulator lock');
      expect(second.stderr).toContain(`avd=${IMAGE}`);
    });

    vaultIt('reuses an emulator already running the image asked for', async () => {
      const { dir, env } = rig(IMAGE);

      const result = await boot(dir, env, IMAGE);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(SERIAL);
      expect(launches(dir)).toEqual([]);
    });

    vaultIt('reuses whatever runs when no image is named', async () => {
      const { dir, env } = rig(OTHER_IMAGE);

      const result = await boot(dir, env, '');

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(SERIAL);
      expect(launches(dir)).toEqual([]);
    });

    vaultIt('refuses a second image while one runs, naming it', async () => {
      const { dir, env } = rig(OTHER_IMAGE);

      const result = await boot(dir, env, IMAGE);

      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(`${SERIAL} is running ${OTHER_IMAGE}`);
      expect(launches(dir)).toEqual([]);
    });

    vaultIt('refuses a boot that names no image when none runs', async () => {
      const { dir, env } = rig();

      const result = await boot(dir, env, '');

      expect(result.status).not.toBe(0);
      expect(launches(dir)).toEqual([]);
    });

    it('fails an emulator that exits unregistered, and frees the lock for the next', async () => {
      const { dir, env } = rig(undefined, false);

      const failed = await boot(dir, env, IMAGE);

      expect(failed.status).not.toBe(0);
      expect(failed.stderr).toContain('boot-emulator: the emulator exited before it booted');

      fs.writeFileSync(path.join(dir, 'running'), IMAGE);
      const next = await boot(dir, env, IMAGE);
      expect(next.status).toBe(0);
      expect(next.stdout).toBe(SERIAL);
    });
  });

  /**
   * Scenario: every device pass installs a fresh debug build, and a 6 GB data
   * partition filled until an install was refused for lack of storage.
   *
   * Expected behaviour: a boot raises an image's data partition to the floor in
   * its config.ini and wipes its data for that one launch, since an existing
   * data image keeps the size it was made at. An image already at the floor is
   * left as it is and its data kept.
   */

  describe('the data partition floor', () => {
    const SIX_GB = '6442450944';
    const TWELVE_GB = '12884901888';

    it('raises a 6 GB image to 12 GB and wipes it for that launch', async () => {
      const { dir, env } = rig();
      const config = avdConfig(dir, IMAGE, SIX_GB);

      const result = await boot(dir, env, IMAGE);

      expect(result.status).toBe(0);
      expect(fs.readFileSync(config, 'utf8')).toContain(`disk.dataPartition.size = ${TWELVE_GB}`);
      expect(fs.readFileSync(config, 'utf8')).toContain('hw.ramSize = 4096');
      expect(launches(dir)[0]).toContain('-wipe-data');
    });

    it('boots an image already at the floor without wiping it', async () => {
      const { dir, env } = rig();
      const config = avdConfig(dir, IMAGE, TWELVE_GB);
      const before = fs.readFileSync(config, 'utf8');

      const result = await boot(dir, env, IMAGE);

      expect(result.status).toBe(0);
      expect(fs.readFileSync(config, 'utf8')).toBe(before);
      expect(launches(dir)[0]).not.toContain('-wipe-data');
    });

    vaultIt('reads the M and G suffixes the emulator accepts', async () => {
      const small = rig();
      const smallConfig = avdConfig(small.dir, IMAGE, '6144M');
      await boot(small.dir, small.env, IMAGE);
      expect(fs.readFileSync(smallConfig, 'utf8')).toContain(`size = ${TWELVE_GB}`);

      const large = rig();
      const largeConfig = avdConfig(large.dir, IMAGE, '16G');
      await boot(large.dir, large.env, IMAGE);
      expect(fs.readFileSync(largeConfig, 'utf8')).toContain('size = 16G');
      expect(launches(large.dir)[0]).not.toContain('-wipe-data');
    });

    vaultIt('adds the size to an image that names none, once', async () => {
      const { dir, env } = rig();
      const config = avdConfig(dir, IMAGE);

      await boot(dir, env, IMAGE);
      fs.rmSync(path.join(dir, 'running'));
      await boot(dir, env, IMAGE);

      expect(fs.readFileSync(config, 'utf8')).toContain(`disk.dataPartition.size = ${TWELVE_GB}`);
      expect(launches(dir).map((l) => l.includes('-wipe-data'))).toEqual([true, false]);
    });

    vaultIt('leaves an image with no config.ini to the emulator', async () => {
      const { dir, env } = rig();

      const result = await boot(dir, env, IMAGE);

      expect(result.status).toBe(0);
      expect(launches(dir)[0]).not.toContain('-wipe-data');
    });
  });

  /**
   * Scenario: a host with memory for several emulators sets
   * VELOQ_EMULATORS_PER_HOST, so device passes need not queue on one serial.
   *
   * Expected behaviour: a boot reuses a running emulator of the image whose
   * device lock is free, else launches a read-only instance of the image on the
   * first free port, and refuses once the limit is reached, naming the emulators
   * and the image each runs. With the setting unset a host runs one, as before.
   */

  describe('booting several emulators on one host', () => {
    /** Stub `adb` and `emulator` keeping one file per running serial under `running/`. */
    function multiRig(running: Record<string, string>, limit?: string) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boot-emulator-multi-'));
      fs.mkdirSync(path.join(dir, 'running'));
      for (const [serial, image] of Object.entries(running)) {
        fs.writeFileSync(path.join(dir, 'running', serial), image);
      }
      fs.writeFileSync(
        path.join(dir, 'adb'),
        [
          '#!/bin/sh',
          `state="${dir}/running"`,
          'if [ "$1" = "devices" ]; then',
          '  echo "List of devices attached"',
          '  for f in "$state"/*; do [ -f "$f" ] && printf "%s\\tdevice\\n" "$(basename "$f")"; done',
          '  exit 0',
          'fi',
          '[ "$1" = "-s" ] && [ -f "$state/$2" ] || exit 1',
          'serial=$2',
          'shift 2',
          'case "$*" in',
          '  "emu avd name") cat "$state/$serial"; echo; echo OK ;;',
          '  "shell getprop sys.boot_completed") echo 1 ;;',
          '  *) exit 1 ;;',
          'esac',
          '',
        ].join('\n'),
        { mode: 0o755 }
      );
      fs.writeFileSync(
        path.join(dir, 'emulator'),
        [
          '#!/bin/sh',
          `printf '%s\\n' "$*" >> "${dir}/launches.log"`,
          'while [ $# -gt 0 ]; do',
          '  case "$1" in -avd) avd=$2 ;; -port) port=$2 ;; esac',
          '  shift',
          'done',
          `printf '%s' "$avd" > "${dir}/running/emulator-\${port:-5554}"`,
          '',
        ].join('\n'),
        { mode: 0o755 }
      );
      const env: NodeJS.ProcessEnv = {
        ...gitFreeEnv(),
        PATH: `${dir}:${process.env.PATH}`,
        VELOQ_DEVICE_LOCK_DIR: dir,
        VELOQ_EMULATOR_POLL: '0.1',
        VELOQ_EMULATOR_BOOT_TIMEOUT: '20',
      };
      if (limit) env.VELOQ_EMULATORS_PER_HOST = limit;
      else delete env.VELOQ_EMULATORS_PER_HOST;
      for (const name of [
        'ANDROID_SERIAL',
        'VELOQ_DEVICE_SERIAL',
        'VELOQ_DEVICE_LOCK',
        'VELOQ_DEVICE_LOCK_PATH',
        'VELOQ_DEVICE_LOCK_HELD',
        'VELOQ_EMULATOR_LOCK',
        'VELOQ_EMULATOR_LOCK_PATH',
        'VELOQ_EMULATOR_LOCK_HELD',
      ]) {
        delete env[name];
      }
      return { dir, env };
    }

    /** Hold the device lock of a serial, as a job driving it does. */
    function hold(dir: string, serial: string) {
      return spawn('flock', [path.join(dir, `veloq-device-${serial}.lock`), 'sleep', '60'], {
        env: gitFreeEnv(),
      });
    }

    async function withHeld(dir: string, serials: string[], run: () => Promise<void>) {
      const holders = serials.map((s) => hold(dir, s));
      await new Promise((resolve) => setTimeout(resolve, 300));
      try {
        await run();
      } finally {
        holders.forEach((h) => h.kill());
      }
    }

    it('boots a third emulator on a free port while two are held', async () => {
      const { dir, env } = multiRig({ 'emulator-5554': IMAGE, 'emulator-5556': IMAGE }, '3');

      await withHeld(dir, ['emulator-5554', 'emulator-5556'], async () => {
        const result = await boot(dir, env, IMAGE);

        expect(result.status).toBe(0);
        expect(result.stdout).toBe('emulator-5558');
        expect(launches(dir)).toHaveLength(1);
        expect(launches(dir)[0]).toContain(`-avd ${IMAGE}`);
        expect(launches(dir)[0]).toContain('-port 5558');
        expect(launches(dir)[0]).toContain('-read-only');
      });
    });

    it('reuses an idle emulator of the image before booting another', async () => {
      const { dir, env } = multiRig({ 'emulator-5554': IMAGE, 'emulator-5556': IMAGE }, '3');

      await withHeld(dir, ['emulator-5554'], async () => {
        const result = await boot(dir, env, IMAGE);

        expect(result.status).toBe(0);
        expect(result.stdout).toBe('emulator-5556');
        expect(launches(dir)).toEqual([]);
      });
    });

    it('refuses at the limit, naming the emulators that run', async () => {
      const { dir, env } = multiRig(
        { 'emulator-5554': IMAGE, 'emulator-5556': IMAGE, 'emulator-5558': IMAGE },
        '3'
      );

      await withHeld(dir, ['emulator-5554', 'emulator-5556', 'emulator-5558'], async () => {
        const result = await boot(dir, env, IMAGE);

        expect(result.status).not.toBe(0);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain(`emulator-5554 is running ${IMAGE}`);
        expect(result.stderr).toContain(`emulator-5558 is running ${IMAGE}`);
        expect(launches(dir)).toEqual([]);
      });
    });

    it('keeps one emulator per host when the limit is unset', async () => {
      const { dir, env } = multiRig({ 'emulator-5554': IMAGE });

      await withHeld(dir, ['emulator-5554'], async () => {
        const result = await boot(dir, env, IMAGE);

        expect(result.status).toBe(0);
        expect(result.stdout).toBe('emulator-5554');
        expect(launches(dir)).toEqual([]);
      });
    });

    describe('an image of its own', () => {
      const own = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
        ...env,
        VELOQ_EMULATOR_DEDICATED: '1',
      });

      it('boots a writable instance on a free port beside the shared emulator', async () => {
        const { dir, env } = multiRig({ 'emulator-5554': IMAGE });

        const result = await boot(dir, own(env), OTHER_IMAGE);

        expect(result.status).toBe(0);
        expect(result.stdout).toBe('emulator-5562');
        expect(launches(dir)).toHaveLength(1);
        expect(launches(dir)[0]).toContain(`-avd ${OTHER_IMAGE}`);
        expect(launches(dir)[0]).toContain('-port 5562');
        expect(launches(dir)[0]).not.toContain('-read-only');
        expect(launches(dir)[0]).not.toContain('-wipe-data');
      });

      it('takes the next free port pair when the first is in use', async () => {
        const { dir, env } = multiRig({ 'emulator-5554': IMAGE, 'emulator-5562': IMAGE });

        const result = await boot(dir, own(env), OTHER_IMAGE);

        expect(result.stdout).toBe('emulator-5564');
        expect(launches(dir)[0]).toContain('-port 5564');
      });

      it('reuses the instance of its image that already runs', async () => {
        const { dir, env } = multiRig({ 'emulator-5554': IMAGE, 'emulator-5562': OTHER_IMAGE });

        const result = await boot(dir, own(env), OTHER_IMAGE);

        expect(result.status).toBe(0);
        expect(result.stdout).toBe('emulator-5562');
        expect(launches(dir)).toEqual([]);
      });

      it('leaves its data partition as the image made it', async () => {
        const { dir, env } = multiRig({ 'emulator-5554': IMAGE });
        env.ANDROID_AVD_HOME = path.join(dir, 'avd');
        const config = avdConfig(dir, OTHER_IMAGE, '8589934592');

        const result = await boot(dir, own(env), OTHER_IMAGE);

        expect(result.status).toBe(0);
        expect(launches(dir)[0]).not.toContain('-wipe-data');
        expect(fs.readFileSync(config, 'utf8')).toContain('disk.dataPartition.size = 8589934592');
      });

      it('refuses with no image named', async () => {
        const { dir, env } = multiRig({ 'emulator-5554': IMAGE });

        const result = await boot(dir, own(env), '');

        expect(result.status).not.toBe(0);
        expect(launches(dir)).toEqual([]);
      });
    });
  });
});

describe('deviceDriversGuard', () => {
  /**
   * Scenario: a new script under `scripts/` drives the handset, with `adb shell
   * am force-stop` or a Maestro flow, and takes no lock, or takes the lock and
   * then runs Maestro bare, which picks a transport of its own and can drive the
   * other phone. The drivers used to be a list kept by hand, so a script nobody
   * added to it passed whatever it did.
   *
   * Expected behaviour: the guard finds every script that invokes `adb` or
   * Maestro, refuses one that does not take the device lock, and refuses a
   * Maestro call that does not go through `with-maestro.sh`. A mention in a
   * comment or a message is not an invocation, and the lock machinery itself is
   * not a driver.
   */

  describe('a script that drives the handset', () => {
    it('is refused when it runs adb without the lock', () => {
      const result = guard({
        'scripts/foo.sh': '#!/bin/sh\nadb shell am force-stop com.veloq.app.dev\n',
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('scripts/foo.sh');
    });

    vaultIt('is refused when it reaches adb through a variable without the lock', () => {
      const result = guard({
        'scripts/foo.sh': '#!/bin/sh\nADB=adb\n"$ADB" install -r app.apk\n',
      });

      expect(result.code).not.toBe(0);
    });

    vaultIt('is refused when a Node script shells out to adb without the lock', () => {
      const result = guard({
        'scripts/foo.mjs':
          "import { execSync } from 'node:child_process';\nexecSync(`adb shell input tap 1 1`);\n",
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('scripts/foo.mjs');
    });

    vaultIt('passes when it takes the lock', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${LOCKED}\nadb shell am force-stop com.veloq.app.dev\n`,
      });

      expect(result.code).toBe(0);
    });

    it('is refused when it runs Maestro bare, even inside the lock', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${LOCKED}\nmaestro test .maestro/upgrade/seed.yaml --no-ansi\n`,
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('with-maestro.sh');
    });

    vaultIt('is refused for a bare maestro hierarchy too', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${LOCKED}\nmaestro hierarchy 2>/dev/null | cat\n`,
      });

      expect(result.code).not.toBe(0);
    });

    vaultIt('is refused when a variable names the Maestro binary', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${LOCKED}\nMAESTRO="$HOME/.maestro/bin/maestro"\n"$MAESTRO" test flow.yaml\n`,
      });

      expect(result.code).not.toBe(0);
    });

    vaultIt('passes when a variable names the wrapper', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${LOCKED}\nMAESTRO="$(dirname "$0")/with-maestro.sh"\n"$MAESTRO" test flow.yaml\n`,
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes when it runs Maestro on a simulator it holds the simulator lock for', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${SIMULATOR_LOCKED}\nmaestro --device "$udid" test flow.yaml\n`,
      });

      expect(result.code).toBe(0);
    });

    vaultIt('is refused when it holds the simulator lock but Maestro names no device', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${SIMULATOR_LOCKED}\nmaestro test flow.yaml\n`,
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('scripts/foo.sh');
    });

    vaultIt('is refused when it holds only the simulator lock and runs adb', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${SIMULATOR_LOCKED}\nadb shell am force-stop com.veloq.app.dev\n`,
      });

      expect(result.code).not.toBe(0);
    });

    vaultIt('passes when Maestro goes through the wrapper', () => {
      const result = guard({
        'scripts/foo.sh': `#!/bin/sh\n${LOCKED}\n"$(dirname "$0")/with-maestro.sh" test flow.yaml\n`,
      });

      expect(result.code).toBe(0);
    });
  });

  describe('a shell script under .maestro', () => {
    it('is refused when it runs adb without the lock', () => {
      const result = guard({
        '.maestro/suite.sh': '#!/bin/sh\nadb kill-server\n',
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('.maestro/suite.sh');
    });

    vaultIt('passes when it takes the lock', () => {
      const result = guard({
        '.maestro/suite.sh': `#!/bin/sh\n${LOCKED}\nadb kill-server\n`,
      });

      expect(result.code).toBe(0);
    });
  });

  describe('what is not a driver', () => {
    vaultIt('passes a comment or a message that names adb', () => {
      const result = guard({
        'scripts/foo.sh':
          '#!/bin/sh\n# Read it with adb logcat -s veloqrs.\necho "clear it with adb disconnect"\n',
        'scripts/bar.mjs': '// which is why `adb logcat -s veloqrs` shows nothing\nexport {};\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes a Node message that starts with the word', () => {
      const result = guard({
        'scripts/foo.mjs': 'console.log(`maestro id guard: 3 ids asserted`);\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes the lock machinery, which reads adb to choose the lock', () => {
      const result = guard({
        'scripts/device-lock-path.sh': 'attached=$(adb devices | awk \'$2 == "device"\')\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('is refused when it boots an emulator itself', () => {
      const result = guard({
        'scripts/foo.sh':
          '#!/bin/sh\n"$ANDROID_HOME/emulator/emulator" -no-window -avd Quarry_Phone &\n',
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('scripts/foo.sh');
      expect(result.out).toContain('boot-emulator.sh');
    });

    vaultIt('is refused when a Node script spawns an emulator itself', () => {
      const result = guard({
        'scripts/foo.mjs':
          "import { spawn } from 'node:child_process';\nspawn('emulator', ['@Quarry_Phone']);\n",
      });

      expect(result.code).not.toBe(0);
      expect(result.out).toContain('scripts/foo.mjs');
    });

    vaultIt('passes a script that boots through the emulator lock or only lists the images', () => {
      const result = guard({
        'scripts/foo.sh':
          '#!/bin/sh\nemulator -list-avds\nserial=$(scripts/boot-emulator.sh Quarry_Phone)\n',
        'scripts/boot-emulator.sh':
          '#!/bin/sh\nadb devices\nsh -c \'emulator "$@"\' x -avd "$avd" &\nemulator -avd "$avd"\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes a check that only asks whether the tool is installed', () => {
      const result = guard({
        'scripts/foo.sh':
          '#!/bin/sh\ncommand -v maestro >/dev/null || exit 1\ncommand -v adb >/dev/null 2>&1\n',
      });

      expect(result.code).toBe(0);
    });
  });

  describe('a script that drives a shared simulator', () => {
    vaultIt(
      'is refused when it installs on the booted simulator without the simulator lock',
      () => {
        const result = guard({
          'scripts/foo.sh': '#!/bin/sh\nxcrun simctl install booted Foo.app\n',
        });

        expect(result.code).not.toBe(0);
        expect(result.out).toContain('scripts/foo.sh');
        expect(result.out).toContain('with-simulator-lock.sh');
      }
    );

    vaultIt('passes when the command goes through the simulator lock', () => {
      const result = guard({
        'scripts/foo.sh':
          '#!/bin/sh\n"$(dirname "$0")/with-simulator-lock.sh" booted xcrun simctl install booted Foo.app\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes one that only lists the simulators', () => {
      const result = guard({
        'scripts/foo.sh': '#!/bin/sh\nxcrun simctl list devices booted -j\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes one that creates a simulator of its own and drives only that', () => {
      const result = guard({
        'scripts/foo.sh':
          '#!/bin/sh\nUDID=$(xcrun simctl create probe "iPhone 17")\nxcrun simctl boot "$UDID"\nxcrun simctl install "$UDID" Foo.app\n',
      });

      expect(result.code).toBe(0);
    });

    vaultIt('passes a message that names simctl', () => {
      const result = guard({
        'scripts/foo.sh': '#!/bin/sh\necho "install it with xcrun simctl install booted"\n',
      });

      expect(result.code).toBe(0);
    });
  });
});
