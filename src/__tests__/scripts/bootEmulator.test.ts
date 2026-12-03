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
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT = path.resolve(__dirname, '../../../scripts/boot-emulator.sh');

/** The serial the stub emulator registers as, and invented image names. */
const SERIAL = 'emulator-5554';
const IMAGE = 'Quarry_Phone';
const OTHER_IMAGE = 'Orchard_Tablet';

/**
 * Stub `adb` and `emulator` in a directory of their own. The emulator logs its
 * launch, waits a moment as a boot does, then registers by writing `running`
 * with its image name; `adb` lists it from that file and answers its image
 * name and its boot property. `register: false` makes an emulator that exits
 * without ever registering, as one does on a broken image.
 */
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
      register ? `[ "$1" = "-avd" ] && printf '%s' "$2" > "${dir}/running"` : 'exit 1',
      '',
    ].join('\n'),
    { mode: 0o755 }
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    VELOQ_DEVICE_LOCK_DIR: dir,
    VELOQ_EMULATOR_POLL: '0.1',
    VELOQ_EMULATOR_BOOT_TIMEOUT: '20',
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
  const child = spawn('sh', [SCRIPT, image], { cwd: dir, env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (status) => resolve({ status, stdout: stdout.trim(), stderr }))
  );
}

function launches(dir: string): string[] {
  const log = path.join(dir, 'launches.log');
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
}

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
      ...process.env,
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
    return spawn('flock', [path.join(dir, `veloq-device-${serial}.lock`), 'sleep', '60']);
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
});
