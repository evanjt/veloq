/**
 * Scenario: the nightly script runs the Rust vault lane.
 * Expected behaviour: it runs nextest with the vault profile over ignored tests, never stops at the
 * first failing binary, leaves out the two measurements, and runs the allocator test on its own.
 */
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { fileText } from '../__shared__/scriptFixture';

const ROOT = path.resolve(__dirname, '../../..');

/**
 * Runs nightly-suites.sh with every lane stubbed except the Rust vault lane, which logs the cargo
 * calls it makes. `lanes` lists the lane scripts it reached, in order.
 */
function runNightly(): { calls: string[]; lanes: string[]; npmCalls: string[] } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-suites-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'modules/veloqrs/rust'), { recursive: true });
  fs.mkdirSync(bin);
  for (const file of ['nightly-suites.sh', 'bounded-step.sh']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', file), path.join(dir, 'scripts', file));
  }
  const stub = (file: string, body: string) =>
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const log = path.join(dir, 'cargo.log');
  const lanesLog = path.join(dir, 'lanes.log');
  stub(path.join(bin, 'cargo'), `echo "$*" >> "${log}"`);
  stub(path.join(bin, 'npx'), 'exit 0');
  const npmLog = path.join(dir, 'npm.log');
  stub(path.join(bin, 'npm'), `echo "$*" >> "${npmLog}"`);
  stub(path.join(bin, 'node'), 'exit 0');
  for (const lane of ['release-smoke', 'egress', 'wipe-leftovers', 'restore-backup']) {
    const name = lane === 'release-smoke' ? 'nightly-release-smoke' : `nightly-${lane}`;
    stub(path.join(dir, 'scripts', `${name}.sh`), 'exit 0');
  }
  stub(
    path.join(dir, 'scripts', 'nightly-android-tests.sh'),
    `echo android-tests >> "${lanesLog}"`
  );
  spawnSync('sh', [path.join(dir, 'scripts/nightly-suites.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, VELOQ_NIGHTLY_ZONE: 'UTC' },
  });
  return {
    calls: fs.existsSync(log) ? fileText(log).trim().split('\n') : [],
    lanes: fs.existsSync(lanesLog) ? fileText(lanesLog).trim().split('\n') : [],
    npmCalls: fs.existsSync(npmLog) ? fileText(npmLog).trim().split('\n') : [],
  };
}

describe('nightly rust vault lane', () => {
  const { calls } = runNightly();

  it('runs the ignored vault tests under nextest without stopping at a failure', () => {
    const run = calls.find((c) => c.startsWith('nextest run'));
    expect(run).toBeDefined();
    expect(run).toContain('--features synthetic');
    expect(run).toContain('--profile vault');
    expect(run).toContain('--run-ignored ignored-only');
    expect(run).toContain('--no-fail-fast');
  });

  it('leaves out the two measurements that assert nothing', () => {
    const run = calls.find((c) => c.startsWith('nextest run')) ?? '';
    expect(run).toContain('sport_rungs_on_a_real_library');
    expect(run).toContain('detail_sections_measure');
  });

  it('runs the allocator test separately under the vault feature', () => {
    expect(
      calls.some((c) => /^test .*--features synthetic,vault.*original_keep_memory/.test(c))
    ).toBe(true);
  });
});

describe('nightly vault browser lane', () => {
  const scripts = (
    JSON.parse(fileText(path.join(ROOT, 'package.json'))) as {
      scripts: Record<string, string>;
    }
  ).scripts;

  it('runs an npm script that collects the browser suites with the browser and vault switches', () => {
    const run = runNightly().npmCalls.find((c) => c.startsWith('run test:'));
    expect(run).toBeDefined();
    const script = scripts[(run ?? '').replace('run ', '')];
    expect(script).toContain('VELOQ_BROWSER=1');
    expect(script).toContain('VELOQ_VAULT=1');
    expect(script).toContain('browser.test');
    expect(script).toContain('connect(Screenshots|Mockups)[.]browser');
  });
});

/**
 * Runs nightly-android-tests.sh in a fresh tree, with a stand-in `adb` that logs its arguments and
 * answers `am instrument` with `report`, and a stand-in build that writes the test APK. The
 * emulator stand-in boots `emulator-5554` unless `boots` is false.
 */
function runAndroidLane(options: { report?: string; boots?: boolean } = {}) {
  const report = options.report ?? 'OK (4 tests)';
  const boots = options.boots ?? true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-android-tests-'));
  const bin = path.join(dir, 'bin');
  const scripts = path.join(dir, 'scripts');
  fs.mkdirSync(bin);
  fs.mkdirSync(scripts);
  fs.copyFileSync(
    path.join(ROOT, 'scripts', 'nightly-android-tests.sh'),
    path.join(scripts, 'nightly-android-tests.sh')
  );
  const stub = (file: string, body: string) =>
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const adbLog = path.join(dir, 'adb.log');
  const gradleLog = path.join(dir, 'gradle.log');
  const apk = path.join(
    dir,
    'modules/veloqrs/android/build/outputs/apk/androidTest/debug/veloqrs-debug-androidTest.apk'
  );
  stub(path.join(scripts, 'boot-emulator.sh'), boots ? 'echo emulator-5554' : 'exit 1');
  stub(
    path.join(scripts, 'with-device-lock.sh'),
    'VELOQ_DEVICE_LOCK_HELD=1\nexport VELOQ_DEVICE_LOCK_HELD\nexec "$@"'
  );
  stub(path.join(scripts, 'with-android-build-lock.sh'), 'exec "$@"');
  stub(path.join(scripts, 'android-device-abi.sh'), 'echo x86_64');
  stub(
    path.join(scripts, 'android-gradle.sh'),
    `echo "$*" >> "${gradleLog}"\nmkdir -p "$(dirname "${apk}")"\ntouch "${apk}"`
  );
  stub(
    path.join(bin, 'adb'),
    `echo "$*" >> "${adbLog}"\ncase "$*" in *"am instrument"*) echo "${report}" ;; esac`
  );
  const base: NodeJS.ProcessEnv = { ...process.env };
  delete base.VELOQ_DEVICE_LOCK_HELD;
  delete base.ANDROID_SERIAL;
  const result = spawnSync('sh', [path.join(scripts, 'nightly-android-tests.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...base, PATH: `${bin}:${process.env.PATH}` },
  });
  const lines = (file: string) =>
    fs.existsSync(file) ? fileText(file).trim().split('\n').filter(Boolean) : [];
  return { status: result.status, adb: lines(adbLog), gradle: lines(gradleLog) };
}

/**
 * Scenario: the nightly suites reach the Android instrumented tests, which no lane otherwise runs.
 * Expected behaviour: the suites call the lane once, the lane builds the engine module's test APK
 * for the emulator's ABI, installs it, and runs exactly the three classes the capture lane leaves
 * out, reading the verdict from the `am instrument` report since its exit code is always 0.
 */
describe('nightly android instrumentation lane', () => {
  it('is reached from the nightly suites', () => {
    expect(runNightly().lanes).toEqual(['android-tests']);
  });

  it('builds the test APK for the ABI the emulator runs', () => {
    expect(runAndroidLane().gradle).toEqual([
      ':veloqrs:assembleDebugAndroidTest -PreactNativeArchitectures=x86_64',
    ]);
  });

  it('installs the test APK before running it', () => {
    expect(runAndroidLane().adb.some((c) => c.startsWith('install -r -t '))).toBe(true);
  });

  it('runs the three classes the capture lane leaves out, and not the capture class', () => {
    expect(runAndroidLane().adb).toContain(
      'shell am instrument -w -e class ' +
        'com.veloq.SecureStoreReaderTest,com.veloq.widget.WidgetSnapshotNullTextTest,' +
        'com.veloq.ActivityNotificationPosterTest ' +
        'com.veloq.test/androidx.test.runner.AndroidJUnitRunner'
    );
  });

  it('passes when the report carries its OK line', () => {
    expect(runAndroidLane({ report: 'OK (4 tests)' }).status).toBe(0);
  });

  it('fails when the report carries a failure, whatever the exit code', () => {
    expect(runAndroidLane({ report: 'FAILURES!!!' }).status).toBe(1);
  });

  it('fails by name and runs nothing when no emulator boots', () => {
    const run = runAndroidLane({ boots: false });
    expect(run.status).toBe(1);
    expect(run.adb).toEqual([]);
    expect(run.gradle).toEqual([]);
  });
});
