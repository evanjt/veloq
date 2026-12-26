import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { APK, build, checkout, write } from '../__shared__/apkFixture';
import { gitFreeEnv } from '../__shared__/gitFixture';
import * as os from 'os';

const record = require('../../../scripts/lib/build-record.js');

const debugBuild = (root: string, options: Parameters<typeof build>[1] = {}) =>
  build(root, { profile: 'release-dev', ...options });

const SCRIPTS = [
  'scripts/install-apk.sh',
  'scripts/build-record.js',
  'scripts/lib/app-identity.js',
  'scripts/lib/artifact-identity.js',
  'scripts/lib/release-surface.js',
  'scripts/lib/build-record.js',
  'scripts/lib/build-record-ios.js',
  'scripts/lib/ios-surface.js',
  'scripts/lib/build-stamp.js',
  'scripts/lib/dex-usb-calls.js',
  'scripts/compute-source-hash.js',
  'scripts/lint-android-bundle.mjs',
  'scripts/lib/guardArgs.mjs',
  'modules/veloqrs/scripts/rust-inputs.js',
];

function fixture(): string {
  const root = checkout(SCRIPTS);
  fs.chmodSync(path.join(root, 'scripts/install-apk.sh'), 0o755);
  return root;
}

function install(
  root: string,
  args: string[] = [],
  abis = 'arm64-v8a,armeabi-v7a',
  target = 'debug',
  cwd?: string,
  env: Record<string, string> = {}
) {
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, 'adb'),
    `#!/bin/sh\necho "$*" >> "${root}/adb.log"\n[ "$1" = shell ] && echo "${abis}"\nexit 0\n`,
    { mode: 0o755 }
  );
  const run = spawnSync(path.join(root, 'scripts/install-apk.sh'), [target, ...args], {
    encoding: 'utf8',
    cwd,
    env: {
      ...gitFreeEnv(),
      PATH: `${bin}:${process.env.PATH}`,
      // The handset lock is the caller's, as under `device-lock-shell.sh`.
      VELOQ_DEVICE_LOCK_HELD: '1',
      ...env,
    },
  });
  const log = path.join(root, 'adb.log');
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  return {
    status: run.status,
    stdout: run.stdout,
    stderr: run.stderr,
    installs: calls.filter((call) => !call.startsWith('shell getprop')),
  };
}

const cache = require('../../../scripts/lib/native-build-cache.js');

const { computeNativeFingerprint } = require('../../../scripts/compute-source-hash.js');

const SELECTION = { applicationId: 'com.veloq.app.dev', profile: 'release-dev', features: [] };

function tree(): string {
  const root = checkout(SCRIPTS);
  fs.chmodSync(path.join(root, 'scripts/install-apk.sh'), 0o755);
  return root;
}

function debugBuildNativeBuildCache(root: string, options: Parameters<typeof build>[1] = {}) {
  const apk = build(root, { profile: 'release-dev', ...options });
  record.writeRecord(root, apk, { variant: 'debug' });
  return apk;
}

function installNativeBuildCache(root: string, apk: string, args: string[] = []) {
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, 'adb'),
    `#!/bin/sh\necho "$*" >> "${root}/adb.log"\n[ "$1" = shell ] && echo arm64-v8a\nexit 0\n`,
    { mode: 0o755 }
  );
  const run = spawnSync(path.join(root, 'scripts/install-apk.sh'), [apk, ...args], {
    encoding: 'utf8',
    env: { ...gitFreeEnv(), PATH: `${bin}:${process.env.PATH}`, VELOQ_DEVICE_LOCK_HELD: '1' },
  });
  const log = path.join(root, 'adb.log');
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  return {
    status: run.status,
    stderr: run.stderr,
    installs: calls.filter((call) => !call.startsWith('shell getprop')),
  };
}

/**
 * Scenario: an APK outlives its checkout. One cut at 13:14 was installed at
 * 21:36, a merge later, and ran without the fix it had been installed to test.
 *
 * Expected behaviour: `install-apk.sh` installs only an APK whose build record
 * matches what the APK packages, the tree it is run from, and the identity,
 * Rust selection and handset asked for, unless `--stale` says the mismatch is
 * known. An install keeps the app's data, and a refusal reaches no handset
 * beyond asking which ABIs it runs.
 */

/** A debug APK as the debug recipes build it, with the local Rust profile. */

describe('install-apk.sh', () => {
  let root: string;
  beforeEach(() => {
    root = fixture();
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('installs the recorded build of the tree, keeping the app data', () => {
    record.writeRecord(root, debugBuild(root), { variant: 'debug' });

    const result = install(root);

    expect(result.status).toBe(0);
    expect(result.installs).toEqual([`install -r ${APK}`]);
    expect(result.stdout).toMatch(/com\.veloq\.app\.dev debug, Rust release-dev arm64-v8a/);
  });

  it('refuses a build with no library the handset can load', () => {
    record.writeRecord(root, debugBuild(root, { abis: ['x86_64'] }), { variant: 'debug' });

    const result = install(root);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toContain('the handset runs arm64-v8a, armeabi-v7a');
  });

  it('refuses a stub bundle even when its record matches, and reaches no handset', () => {
    write(
      root,
      'src/i18n/locales/en-AU.json',
      JSON.stringify({
        a: 'A phrase long enough to identify the app bundle',
        b: 'Another phrase the app ships in its locale file',
        c: 'A third phrase that a stub bundle cannot contain',
      })
    );
    record.writeRecord(root, debugBuild(root, { bundle: 'var __BUNDLE_START_TIME__;' }), {
      variant: 'debug',
    });

    const result = install(root);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toContain('does not carry the app');
  });
});

/**
 * Scenario: every device job builds its own debug APK, though most change only
 * TypeScript and so package the native half the job before them built. Four
 * such builds at once push the host into swap.
 *
 * Expected behaviour: a debug build records a native fingerprint (everything
 * the native half is built from, and the identity and Rust selection), a
 * host-wide store keeps the newest few builds under it, and a tree whose native
 * fingerprint matches gets the stored APK instead of building. The installer
 * accepts a stored build only while its native fingerprint is the tree's.
 */

describe('the native build cache', () => {
  let first: string;
  let second: string;
  let store: string;
  beforeEach(() => {
    first = tree();
    second = tree();
    store = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-native-store-'));
    debugBuildNativeBuildCache(first);
  });
  afterEach(() => {
    for (const dir of [first, second, store]) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('gives two trees that differ only in TypeScript one cached build', () => {
    write(second, 'src/app.ts', 'export const greeting = "a screen under test";\n');
    expect(computeNativeFingerprint(second, SELECTION)).toBe(
      computeNativeFingerprint(first, SELECTION)
    );

    cache.storeBuild(first, path.join(first, APK), { dir: store });
    const fetched = cache.fetchBuild(second, SELECTION, { dir: store, abi: 'arm64-v8a' });

    expect(fetched).not.toBeNull();
    const result = installNativeBuildCache(second, fetched, ['--native']);
    expect(result.status).toBe(0);
    expect(result.installs).toEqual([`install -r ${fetched}`]);
  });

  it('misses after a Rust source changes', () => {
    cache.storeBuild(first, path.join(first, APK), { dir: store });
    write(second, 'modules/veloqrs/rust/veloqrs/src/lib.rs', 'pub fn init() { let _ = 1; }\n');

    expect(cache.fetchBuild(second, SELECTION, { dir: store, abi: 'arm64-v8a' })).toBeNull();
  });

  it('misses for another Rust feature selection', () => {
    cache.storeBuild(first, path.join(first, APK), { dir: store });

    expect(
      cache.fetchBuild(second, { ...SELECTION, features: ['lock-trace'] }, { dir: store })
    ).toBeNull();
  });

  it('refuses to install a cached build whose native fingerprint is not the tree', () => {
    cache.storeBuild(first, path.join(first, APK), { dir: store });
    const fetched = cache.fetchBuild(second, SELECTION, { dir: store, abi: 'arm64-v8a' });
    write(second, 'modules/veloqrs/rust/veloqrs/src/lib.rs', 'pub fn init() { let _ = 2; }\n');

    const result = installNativeBuildCache(second, fetched, ['--native']);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toMatch(/native fingerprint/);
  });

  it('still refuses a cached build without --native, since its JavaScript is another tree', () => {
    write(second, 'src/app.ts', 'export const greeting = "another screen";\n');
    cache.storeBuild(first, path.join(first, APK), { dir: store });
    const fetched = cache.fetchBuild(second, SELECTION, { dir: store, abi: 'arm64-v8a' });

    expect(installNativeBuildCache(second, fetched).status).toBe(1);
  });
});
