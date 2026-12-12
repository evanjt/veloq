import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { APK, RELEASE_APK, build, checkout, write } from '../__shared__/apkFixture';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';
import * as os from 'os';

const record = require('../../../scripts/lib/build-record.js');

const debugBuild = (root: string, options: Parameters<typeof build>[1] = {}) =>
  build(root, { profile: 'release-dev', ...options });

const { sourceIdentity } = require('../../../scripts/lib/build-stamp.js');

const SCRIPTS = [
  'scripts/install-apk.sh',
  'scripts/build-record.js',
  'scripts/lib/app-identity.js',
  'scripts/lib/artifact-identity.js',
  'scripts/lib/build-record.js',
  'scripts/lib/build-record-ios.js',
  'scripts/lib/build-stamp.js',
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

  vaultIt('refuses a build whose dirty source changed since, and reaches no handset', () => {
    write(root, 'src/app.ts', 'export const greeting = "edited";\n');
    record.writeRecord(root, debugBuild(root), { variant: 'debug' });
    write(root, 'src/app.ts', 'export const greeting = "edited again";\n');

    const result = install(root);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toContain('--stale');
  });

  vaultIt('installs an unverified build once when --stale is passed', () => {
    record.writeRecord(root, debugBuild(root), { variant: 'debug' });
    write(root, 'src/app.ts', 'export const greeting = "edited";\n');

    const result = install(root, ['--stale']);

    expect(result.status).toBe(0);
    expect(result.installs).toEqual([`install -r ${APK}`]);
  });

  vaultIt('refuses an APK with no build record', () => {
    debugBuild(root);

    const result = install(root);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toContain('no build record');
  });

  it('refuses a build with no library the handset can load', () => {
    record.writeRecord(root, debugBuild(root, { abis: ['x86_64'] }), { variant: 'debug' });

    const result = install(root);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toContain('the handset runs arm64-v8a, armeabi-v7a');
  });

  vaultIt('installs a build with the features it is asked for, and refuses it without them', () => {
    record.writeRecord(root, debugBuild(root, { features: ['lock-trace'] }), { variant: 'debug' });

    expect(install(root).status).toBe(1);
    const result = install(root, ['--features', 'lock-trace']);
    expect(result.status).toBe(0);
    expect(result.installs).toEqual([`install -r ${APK}`]);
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

  describe('a named APK file', () => {
    function named(): string {
      const dir = path.join(root, 'old');
      fs.mkdirSync(dir);
      const file = path.join(dir, 'before.apk');
      fs.copyFileSync(path.join(root, APK), file);
      fs.copyFileSync(`${path.join(root, APK)}.build.json`, `${file}.build.json`);
      return file;
    }

    vaultIt(
      'installs it when it is the build of the tree, reading a relative path from where the caller stood',
      () => {
        record.writeRecord(root, debugBuild(root), { variant: 'debug' });
        named();

        const result = install(root, [], undefined, 'before.apk', path.join(root, 'old'));

        expect(result.status).toBe(0);
        expect(result.installs).toEqual([`install -r ${path.join(root, 'old/before.apk')}`]);
      }
    );

    vaultIt(
      'refuses one cut from other inputs, prints its stamp beside the tree, and reaches no handset',
      () => {
        record.writeRecord(root, debugBuild(root), { variant: 'debug' });
        const file = named();
        write(root, 'src/app.ts', 'export const greeting = "later";\n');

        const result = install(root, [], undefined, file);

        expect(result.status).toBe(1);
        expect(result.installs).toEqual([]);
        expect(result.stdout).toMatch(/stamped .*, the tree is /);
        expect(result.stderr).toContain('--stale');
      }
    );

    vaultIt('installs a stale one under --stale', () => {
      record.writeRecord(root, debugBuild(root), { variant: 'debug' });
      const file = named();
      write(root, 'src/app.ts', 'export const greeting = "later";\n');

      const result = install(root, ['--stale'], undefined, file);

      expect(result.status).toBe(0);
      expect(result.installs).toEqual([`install -r ${file}`]);
      expect(result.stdout).toMatch(/stamped .*, the tree is /);
    });

    vaultIt('refuses a missing file naming the path', () => {
      const result = install(root, [], undefined, path.join(root, 'nope.apk'));

      expect(result.status).toBe(1);
      expect(result.installs).toEqual([]);
      expect(result.stderr).toContain('nope.apk');
    });
  });

  describe('the identity', () => {
    const release = (applicationId: string) => {
      const snapshot = sourceIdentity(root);
      const apk = build(root, { applicationId, gradleBundle: true });
      record.writeRecord(root, apk, { variant: 'release', snapshot });
    };

    vaultIt.each([
      ['dev', 'com.veloq.app.dev', 'com.veloq.app'],
      ['production', 'com.veloq.app', 'com.veloq.app.dev'],
    ])(
      'installs a %s release asked for by --identity and refuses the other',
      (identity, own, other) => {
        release(own);
        const asked = install(root, ['--identity', identity], undefined, 'release');
        expect(asked.status).toBe(0);
        expect(asked.installs).toEqual([`install -r ${RELEASE_APK}`]);

        release(other);
        fs.rmSync(path.join(root, 'adb.log'));
        const refused = install(root, ['--identity', identity], undefined, 'release');
        expect(refused.status).toBe(1);
        expect(refused.installs).toEqual([]);
        expect(refused.stderr).toContain(`the install asked for ${own}`);
      }
    );

    vaultIt(
      'installs the recorded identity when none is asked for, whatever APP_VARIANT holds',
      () => {
        release('com.veloq.app.dev');

        const result = install(root, [], undefined, 'release', undefined, {
          APP_VARIANT: 'production',
        });

        expect(result.status).toBe(0);
        expect(result.installs).toEqual([`install -r ${RELEASE_APK}`]);
      }
    );

    vaultIt('refuses an identity it does not know, and reaches no handset', () => {
      release('com.veloq.app.dev');

      for (const args of [
        ['--identity', 'staging'],
        ['--identity', 'staging', '--stale'],
      ]) {
        const result = install(root, args, undefined, 'release');

        expect(result.status).toBe(2);
        expect(result.installs).toEqual([]);
        expect(result.stderr).toContain('--identity staging names no identity');
      }
    });

    vaultIt('names the standalone build when it refuses a release APK', () => {
      release('com.veloq.app.dev');
      write(root, 'src/app.ts', 'export const greeting = "later";\n');

      const result = install(root, [], undefined, 'release');

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('npm run android:standalone');
      expect(result.stderr).not.toContain('android:debug');
    });
  });

  vaultIt('refuses an unknown argument before anything else', () => {
    record.writeRecord(root, debugBuild(root), { variant: 'debug' });

    const result = install(root, ['--force']);

    expect(result.status).toBe(2);
    expect(result.installs).toEqual([]);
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

  vaultIt('misses when the handset runs an ABI the stored build does not carry', () => {
    cache.storeBuild(first, path.join(first, APK), { dir: store });

    expect(cache.fetchBuild(second, SELECTION, { dir: store, abi: 'x86_64' })).toBeNull();
  });

  vaultIt('keeps only the newest builds on the host', () => {
    for (const code of ['one', 'two', 'three']) {
      write(first, 'modules/veloqrs/rust/veloqrs/src/lib.rs', `pub fn ${code}() {}\n`);
      debugBuildNativeBuildCache(first, { rustCode: code });
      cache.storeBuild(first, path.join(first, APK), { dir: store, keep: 2 });
    }

    expect(fs.readdirSync(store).filter((name) => !name.startsWith('.'))).toHaveLength(2);
    expect(cache.fetchBuild(first, SELECTION, { dir: store, abi: 'arm64-v8a' })).not.toBeNull();
  });

  vaultIt('counts a lockfile change only when the package carries native code', () => {
    const lock = (packages: Record<string, unknown>) =>
      write(first, 'package-lock.json', JSON.stringify({ lockfileVersion: 3, packages }));
    write(first, 'node_modules/left-pad/package.json', '{}');
    write(first, 'node_modules/map-native/package.json', '{}');
    write(first, 'node_modules/map-native/android/build.gradle', '');
    lock({
      'node_modules/left-pad': { version: '1.0.0' },
      'node_modules/map-native': { version: '1.0.0' },
    });
    runGit(['add', 'package-lock.json'], first);
    const before = computeNativeFingerprint(first, SELECTION);

    lock({
      'node_modules/left-pad': { version: '1.1.0' },
      'node_modules/map-native': { version: '1.0.0' },
    });
    expect(computeNativeFingerprint(first, SELECTION)).toBe(before);

    lock({
      'node_modules/left-pad': { version: '1.1.0' },
      'node_modules/map-native': { version: '2.0.0' },
    });
    expect(computeNativeFingerprint(first, SELECTION)).not.toBe(before);
  });

  vaultIt('refuses to store a build whose tree moved since it was recorded', () => {
    write(first, 'modules/veloqrs/rust/veloqrs/src/lib.rs', 'pub fn moved() {}\n');

    expect(() => cache.storeBuild(first, path.join(first, APK), { dir: store })).toThrow(
      /native fingerprint/
    );
  });
});
