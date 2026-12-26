/**
 * The scripts that drive a handset, run against a fake `adb` and a fake
 * `maestro` that log what they were asked to do, so nothing reaches a phone.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const REPO = path.resolve(__dirname, '../../..');

const TEST_HANDSET = '203.0.113.11:5555';
const OTHER_HANDSET = '203.0.113.12:5555';
const EMULATOR = 'emulator-5554';

type Run = { status: number | null; stdout: string; stderr: string; dir: string };

/**
 * A directory holding `adb` and `maestro` stand-ins and a no-op `sleep`.
 *
 * `adb` answers `devices` with `attached`, and the rest from files the test
 * writes into the directory: `focus` for `dumpsys window`, `installed` for the
 * package `am start` can resolve, `phase` for the counts `sqlite3` reports. Every
 * call is logged to `adb.log`, and the serial the device lock was taken for
 * beside it in `locked.log`. `maestro` logs its arguments to `maestro.log`,
 * and for a flow it also logs the `appId` the flow resolves to, with the `-e`
 * values substituted the way Maestro substitutes them.
 */
function fakes(attached: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-handset-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const listing = ['List of devices attached', ...attached.map((s) => `${s}\tdevice`)].join('\\n');
  fs.writeFileSync(
    path.join(bin, 'adb'),
    `#!/usr/bin/env bash
echo "$*" >> "${dir}/adb.log"
echo "\${VELOQ_DEVICE_SERIAL:-}" >> "${dir}/locked.log"
args=("$@")
[ "\${args[0]}" = "-s" ] && args=("\${args[@]:2}")
case "\${args[*]}" in
  devices*) printf '${listing}\\n' ;;
  "shell dumpsys window"*) cat "${dir}/focus" 2>/dev/null ;;
  "shell am start"*)
    last="\${args[\${#args[@]}-1]}"
    if [ "$last" != "$(cat "${dir}/installed" 2>/dev/null)" ]; then
      echo "Error: Activity not started, unable to resolve Intent { pkg=$last }"
    else
      echo "Starting: Intent { pkg=$last }"
    fi ;;
  "install -r"*) echo after > "${dir}/phase"; echo Success ;;
  shell\\ sqlite3*)
    if [ "$(cat "${dir}/phase" 2>/dev/null)" = after ]; then v=30; else v=12; fi
    printf 'user_version=%s\\nactivities=5\\nsections=3\\njunction=4\\nroutes=2\\n' "$v" ;;
  "shell ls"*) echo 0 ;;
esac
exit 0
`,
    { mode: 0o755 }
  );
  fs.writeFileSync(
    path.join(bin, 'maestro'),
    `#!/usr/bin/env bash
echo "$*" >> "${dir}/maestro.log"
envs=()
flow=""
prev=""
for arg in "$@"; do
  [ "$prev" = "-e" ] && envs+=("$arg")
  case "$arg" in *.yaml) flow="$arg" ;; esac
  prev="$arg"
done
if [ -n "$flow" ]; then
  app=$(sed -n 's/^appId: *//p' "$flow" | head -1)
  for kv in "\${envs[@]}"; do app="\${app//\\$\\{\${kv%%=*}\\}/\${kv#*=}}"; done
  echo "$app" >> "${dir}/appids.log"
fi
[ "$*" != "\${*%hierarchy}" ] && echo '<hierarchy text="veloq"/>'
exit 0
`,
    { mode: 0o755 }
  );
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return dir;
}

function run(dir: string, script: string, args: string[], env: Record<string, string>): Run {
  const base: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
    HOME: dir,
    TMPDIR: dir,
    VELOQ_DEVICE_LOCK: path.join(dir, 'device.lock'),
    VELOQ_DEVICE_LOCK_HELD: '',
    // The handset a case pins is the test handset, whatever the machine's allowlist says.
    VELOQ_TEST_HANDSETS: env.ANDROID_SERIAL ?? '',
  };
  delete base.VELOQ_ALLOW_HANDSET;
  delete base.ANDROID_SERIAL;
  delete base.DEVICE;
  delete base.VELOQ_DEVICE_SERIAL;
  const interpreter = script.endsWith('.py') ? 'python3' : 'bash';
  const result = spawnSync(interpreter, [path.join(REPO, script), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...base, ...env },
    timeout: 60000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, dir };
}

const lines = (dir: string, file: string): string[] => {
  const full = path.join(dir, file);
  return fs.existsSync(full)
    ? fs.readFileSync(full, 'utf8').trim().split('\n').filter(Boolean)
    : [];
};

/**
 * Scenario: the local upgrade run installs the dev build, `APP_ID` naming
 * `com.veloq.app.dev`, while a second handset is attached.
 *
 * Expected behaviour: both flows launch the application the script installed
 * and counted, and Maestro runs on the locked handset rather than whichever
 * transport it enumerates first. The flows used to name the release id and
 * Maestro ran bare, so the seed ran on another app, or another phone.
 */
describe('upgrade-test.sh', () => {
  function upgrade(appId: string) {
    const dir = fakes([OTHER_HANDSET, TEST_HANDSET]);
    const sdk = path.join(dir, 'sdk/platform-tools');
    fs.mkdirSync(sdk, { recursive: true });
    fs.copyFileSync(path.join(dir, 'bin/adb'), path.join(sdk, 'adb'));
    fs.chmodSync(path.join(sdk, 'adb'), 0o755);
    return run(dir, 'scripts/upgrade-test.sh', [], {
      ANDROID_SERIAL: TEST_HANDSET,
      ANDROID_HOME: path.join(dir, 'sdk'),
      APP_ID: appId,
      FROM_APK: path.join(dir, 'old.apk'),
      NEW_APK: path.join(dir, 'new.apk'),
      WORK: path.join(dir, 'work'),
    });
  }

  it('runs both flows on the locked handset', () => {
    const result = upgrade('com.veloq.app.dev');

    const calls = lines(result.dir, 'maestro.log');
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).toContain(`--device ${TEST_HANDSET}`);
      expect(call).not.toContain(OTHER_HANDSET);
    }
  });
});

/**
 * Scenario: `ANDROID_SERIAL` names the emulator, as the device lock asks, and
 * the jank rig is run with `DEVICE` unset, or set to another phone.
 *
 * Expected behaviour: the rig drives the handset the lock was taken on. It used
 * to drive `DEVICE`, which defaulted to the TEST_HANDSET, so it installed, relaunched and
 * reset `gfxinfo` on a phone it held no lock for.
 */
describe('measure-feed-jank.sh', () => {
  function jank(env: Record<string, string>) {
    const dir = fakes([TEST_HANDSET, EMULATOR]);
    const staging = path.join(dir, 'staging/assets');
    fs.mkdirSync(staging, { recursive: true });
    fs.copyFileSync(
      path.join(REPO, 'src/i18n/locales/en-AU.json'),
      path.join(staging, 'index.android.bundle')
    );
    fs.writeFileSync(
      path.join(staging, 'app.config'),
      JSON.stringify({ extra: { buildCommit: 'deadbee' } })
    );
    spawnSync('zip', ['-q', '-r', path.join(dir, 'build.apk'), 'assets'], {
      cwd: path.join(dir, 'staging'),
    });
    return run(dir, 'scripts/measure-feed-jank.sh', ['after', 'build.apk', '1'], env);
  }

  const targets = (dir: string) =>
    lines(dir, 'adb.log')
      .filter((call) => call.startsWith('-s '))
      .map((call) => call.split(' ')[1]);

  it('drives the handset ANDROID_SERIAL names', () => {
    const result = jank({ ANDROID_SERIAL: EMULATOR });

    expect(targets(result.dir).length).toBeGreaterThan(0);
    expect(new Set(targets(result.dir))).toEqual(new Set([EMULATOR]));
    for (const call of lines(result.dir, 'maestro.log')) expect(call).toContain(EMULATOR);
  });

  it('refuses when DEVICE and ANDROID_SERIAL name different handsets', () => {
    const result = jank({ ANDROID_SERIAL: EMULATOR, DEVICE: TEST_HANDSET });

    expect(result.status).not.toBe(0);
    expect(targets(result.dir)).toEqual([]);
    expect(result.stderr).toContain(EMULATOR);
    expect(result.stderr).toContain(TEST_HANDSET);
  });
});

describe('serve-tree-js.sh', () => {
  function serve(serial: string, port: string) {
    const dir = fakes([serial]);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-serve-'));
    fs.mkdirSync(path.join(root, 'scripts'));
    fs.copyFileSync(
      path.join(REPO, 'scripts/serve-tree-js.sh'),
      path.join(root, 'scripts/serve-tree-js.sh')
    );
    fs.copyFileSync(
      path.join(REPO, 'scripts/device-lock-path.sh'),
      path.join(root, 'scripts/device-lock-path.sh')
    );
    fs.writeFileSync(path.join(root, 'scripts/check-native-tree.mjs'), '');
    fs.writeFileSync(path.join(dir, 'bin/npx'), `#!/bin/sh\necho "$*" >> "${dir}/npx.log"\n`, {
      mode: 0o755,
    });
    const result = spawnSync('bash', [path.join(root, 'scripts/serve-tree-js.sh'), port], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        ANDROID_SERIAL: serial,
        VELOQ_DEVICE_LOCK_HELD: '1',
      },
    });
    const log = (name: string) =>
      fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8') : '';
    return { ...result, adb: log('adb.log'), npx: log('npx.log') };
  }

  it('refuses a port an emulator never asks for', () => {
    const result = serve(EMULATOR, '9000');

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('8081');
    expect(result.npx).toBe('');
  });

  it('serves an emulator on 8081', () => {
    const result = serve(EMULATOR, '8081');

    expect(result.status).toBe(0);
    expect(result.npx).toContain('--port 8081');
  });

  it('maps a handset to the chosen port', () => {
    const result = serve(TEST_HANDSET, '9000');

    expect(result.status).toBe(0);
    expect(result.adb).toContain('reverse tcp:8081 tcp:9000');
    expect(result.npx).toContain('--port 9000');
  });
});

/**
 * Scenario: a long run starts a collector and an emulator that must outlive the
 * job that started them, on a host that kills a whole job scope when the kernel
 * kills one process in it.
 *
 * Expected behaviour: each is launched through `systemd-run --user` as a unit of
 * its own, which a kill of the other leaves running. `setsid nohup` leaves the
 * session and not the cgroup, so it is only the fallback for a host with no
 * systemd-run.
 */
describe('detached-unit.sh', () => {
  const detach = (withSystemd: boolean) => {
    const dir = fakes([EMULATOR]);
    const bin = path.join(dir, 'bin');
    if (withSystemd) {
      fs.writeFileSync(
        path.join(bin, 'systemd-run'),
        `#!/usr/bin/env bash\necho "$*" >> "${dir}/systemd-run.log"\nexit 0\n`,
        { mode: 0o755 }
      );
      fs.writeFileSync(path.join(bin, 'systemctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    }
    fs.writeFileSync(
      path.join(bin, 'setsid'),
      `#!/usr/bin/env bash\necho "$*" >> "${dir}/setsid.log"\nexit 0\n`,
      { mode: 0o755 }
    );
    const script = `. ${path.join(REPO, 'scripts/lib/detached-unit.sh')}
veloq_detach veloq-test-unit ${dir}/out.log true one two
wait
echo "$VELOQ_DETACH_MODE" > ${dir}/mode`;
    // Without systemd the PATH is the fake bin alone: the host's real systemd-run must not be found.
    const searchPath = process.env.PATH ?? '';
    if (!withSystemd) {
      for (const tool of ['bash', 'env', 'nohup', 'true']) {
        const real = searchPath
          .split(':')
          .map((d) => path.join(d, tool))
          .find((f) => fs.existsSync(f));
        if (real) fs.symlinkSync(real, path.join(bin, tool));
      }
    }
    spawnSync(withSystemd ? 'bash' : path.join(bin, 'bash'), ['-c', script], {
      env: { ...process.env, PATH: withSystemd ? `${bin}:${searchPath}` : bin },
      encoding: 'utf8',
    });
    return dir;
  };

  it('launches the process as a user unit of its own', () => {
    const dir = detach(true);

    expect(lines(dir, 'systemd-run.log')).toHaveLength(1);
    expect(lines(dir, 'systemd-run.log')[0]).toContain('--user');
    expect(lines(dir, 'systemd-run.log')[0]).toContain('--unit=veloq-test-unit');
    expect(lines(dir, 'systemd-run.log')[0]).toContain('true one two');
    expect(lines(dir, 'setsid.log')).toEqual([]);
    expect(lines(dir, 'mode')).toEqual(['unit']);
  });

  it('falls back to its own session when the host has no systemd-run', () => {
    const dir = detach(false);

    expect(lines(dir, 'setsid.log')).toEqual(['nohup true one two']);
    expect(lines(dir, 'mode')).toEqual(['session']);
  });
});

describe('measure-garmin-background.sh', () => {
  it('starts its collector and emulator through the unit launcher, not a bare setsid', () => {
    const source = fs.readFileSync(path.join(REPO, 'scripts/measure-garmin-background.sh'), 'utf8');
    const boot = fs.readFileSync(path.join(REPO, 'scripts/boot-emulator.sh'), 'utf8');

    expect(source).toContain('veloq_detach');
    expect(source).not.toMatch(/setsid nohup/);
    expect(boot).toContain('veloq_detach');
    expect(boot).not.toMatch(/nohup \$detach/);
  });

  it('records a heartbeat at each wake so status names when the collector stopped', () => {
    const dir = fakes([EMULATOR]);
    const state = path.join(dir, 'state');
    fs.mkdirSync(state);
    fs.writeFileSync(
      path.join(state, 'run.env'),
      `start_ms=${Date.now() - 1000}\ndue_ms=${Date.now() + 1000}\nserial=${EMULATOR}\ncollector_pid=1\nemulator_pid=1\n`
    );
    fs.writeFileSync(path.join(state, 'heartbeat'), `${Date.UTC(2026, 11, 21, 2, 0, 0)}\n`);

    const result = run(dir, 'scripts/measure-garmin-background.sh', ['status'], {
      GARMIN_BG_DIR: state,
    });

    expect(result.stdout).toContain('collector last woke 2026-12-21T02:00:00Z');
  });
});
