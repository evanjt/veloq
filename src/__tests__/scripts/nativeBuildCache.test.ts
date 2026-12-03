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
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { APK, build, checkout, write } from '../__shared__/apkFixture';
import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const record = require('../../../scripts/lib/build-record.js');
const cache = require('../../../scripts/lib/native-build-cache.js');
const { computeNativeFingerprint } = require('../../../scripts/compute-source-hash.js');

const SELECTION = { applicationId: 'com.veloq.app.dev', profile: 'release-dev', features: [] };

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
  'modules/veloqrs/scripts/rust-inputs.js',
];

function tree(): string {
  const root = checkout(SCRIPTS);
  fs.chmodSync(path.join(root, 'scripts/install-apk.sh'), 0o755);
  return root;
}

function debugBuild(root: string, options: Parameters<typeof build>[1] = {}) {
  const apk = build(root, { profile: 'release-dev', ...options });
  record.writeRecord(root, apk, { variant: 'debug' });
  return apk;
}

function install(root: string, apk: string, args: string[] = []) {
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

describe('the native build cache', () => {
  let first: string;
  let second: string;
  let store: string;
  beforeEach(() => {
    first = tree();
    second = tree();
    store = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-native-store-'));
    debugBuild(first);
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
    const result = install(second, fetched, ['--native']);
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

    const result = install(second, fetched, ['--native']);

    expect(result.status).toBe(1);
    expect(result.installs).toEqual([]);
    expect(result.stderr).toMatch(/native fingerprint/);
  });

  it('still refuses a cached build without --native, since its JavaScript is another tree', () => {
    write(second, 'src/app.ts', 'export const greeting = "another screen";\n');
    cache.storeBuild(first, path.join(first, APK), { dir: store });
    const fetched = cache.fetchBuild(second, SELECTION, { dir: store, abi: 'arm64-v8a' });

    expect(install(second, fetched).status).toBe(1);
  });

  vaultIt('misses when the handset runs an ABI the stored build does not carry', () => {
    cache.storeBuild(first, path.join(first, APK), { dir: store });

    expect(cache.fetchBuild(second, SELECTION, { dir: store, abi: 'x86_64' })).toBeNull();
  });

  vaultIt('keeps only the newest builds on the host', () => {
    for (const code of ['one', 'two', 'three']) {
      write(first, 'modules/veloqrs/rust/veloqrs/src/lib.rs', `pub fn ${code}() {}\n`);
      debugBuild(first, { rustCode: code });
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
