import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const ROOT = resolve(__dirname, '../../..');

const BUILDER = join(ROOT, 'modules/veloqrs/scripts/build-rust.js');

const { hashRustInputs } = require(join(ROOT, 'modules/veloqrs/scripts/rust-inputs.js'));

const { main } = require(BUILDER) as {
  main: (
    argv: string[],
    env: Record<string, string | undefined>,
    overrides: { moduleDir: string; log: (line: string) => void }
  ) => string;
};

const FAKE_FLAGS = `const fakeLog = path.join(__dirname, '..', 'calls.log');
const flagFile = path.join(__dirname, '..', 'fake-env.json');
const flags = { ...(fs.existsSync(flagFile) ? JSON.parse(fs.readFileSync(flagFile, 'utf8')) : {}), ...process.env };
`;

const FAKE_CARGO = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
${FAKE_FLAGS}const args = process.argv.slice(2);
if (args[0] === 'ndk' && args[1] === '--version') {
  console.log('cargo-ndk 4.1.2');
  process.exit(0);
}
fs.appendFileSync(fakeLog, 'cargo ' + args.join(' ') + '\\n');
if (flags.FAKE_LOG_ENV) {
  fs.appendFileSync(fakeLog, 'env CC=' + process.env.CC + ' SDKROOT=' + process.env.SDKROOT + ' LTO=' + process.env.CARGO_PROFILE_RELEASE_LTO + '\\n');
}
const lifecycle = (event) => {
  if (flags.FAKE_LOG_LIFECYCLE) {
    fs.appendFileSync(fakeLog, event + ' ' + args.filter((a, i) => args[i - 1] === '-t').join(',') +
      ' target=' + process.env.CARGO_TARGET_DIR + ' jobs=' + process.env.CARGO_BUILD_JOBS + '\\n');
  }
};
lifecycle('start');
if (flags.FAKE_CARGO_DELAY_MS) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(flags.FAKE_CARGO_DELAY_MS));
}
lifecycle('end');
if (flags.FAKE_CARGO_FAIL) process.exit(101);
if (flags.FAKE_CARGO_SIGNAL) process.kill(process.pid, 'SIGKILL');
if (flags.FAKE_EDIT) fs.appendFileSync(flags.FAKE_EDIT, '\\n// edited while compiling\\n');
const value = (flag) => { const i = args.indexOf(flag); return i < 0 ? '' : args[i + 1]; };
const features = value('--features');
const symbols = flags.FAKE_NO_SYMBOLS ? '' : 'uniffi_veloqrs_fn_init';
const machines = { 'arm64-v8a': 183, 'armeabi-v7a': 40, x86_64: 62, x86: 3 };
const crateType = value('--crate-type');
const lto = ' lto=' + (crateType && !crateType.split(',').includes('rlib') ? 'ran' : 'skipped');
if (args[0] === 'ndk') {
  const out = value('-o');
  args.forEach((arg, i) => {
    if (arg !== '-t') return;
    const abi = args[i + 1];
    const header = Buffer.alloc(20);
    header.write('\\x7fELF', 0, 'latin1');
    header[5] = 1;
    header.writeUInt16LE(flags.FAKE_WRONG_MACHINE ? 999 : machines[abi], 18);
    fs.mkdirSync(path.join(out, abi), { recursive: true });
    fs.writeFileSync(path.join(out, abi, 'libveloqrs.so'),
      Buffer.concat([header, Buffer.from(symbols + ' features=' + features + lto)]));
  });
} else if (args[0] === 'build' || args[0] === 'rustc') {
  const triple = value('--target');
  const profile = args.includes('--release') ? 'release' : 'debug';
  const dir = path.join(process.cwd(), 'target', triple, profile);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'libveloqrs.a');
  fs.writeFileSync(file, '!<arch>\\n' + symbols + ' triple=' + triple + ' features=' + features + lto);
  console.log(JSON.stringify({ reason: 'compiler-artifact', target: { name: 'veloqrs' }, filenames: [file] }));
  console.log(JSON.stringify({ reason: 'build-finished', success: true }));
}
`;

const FAKE_RUSTC = `#!/usr/bin/env node
console.log('rustc 1.95.0 (fake)\\nhost: x86_64-unknown-linux-gnu');
`;

const FAKE_XCODEBUILD = `#!/usr/bin/env node
console.log('Xcode 26.2\\nBuild version 17C52');
`;

const FAKE_XCRUN = `#!/usr/bin/env node
const args = process.argv.slice(2);
console.log(args[args.indexOf('--sdk') + 1] === 'iphonesimulator' ? '26.1' : '26.2');
`;

const FAKE_LIPO = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
${FAKE_FLAGS}const args = process.argv.slice(2);
fs.appendFileSync(fakeLog, 'lipo ' + args.join(' ') + '\\n');
const out = args[args.indexOf('-output') + 1];
const inputs = args.slice(1, args.indexOf('-output'));
const magic = Buffer.alloc(4);
magic.writeUInt32BE(0xcafebabe, 0);
fs.writeFileSync(out, Buffer.concat([magic, ...inputs.map((f) => fs.readFileSync(f))]));
`;

let root: string;

let moduleDir: string;

let log: string;

let env: NodeJS.ProcessEnv;

function write(file: string, contents: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function tool(bin: string, name: string, source: string) {
  write(join(bin, name), source);
  chmodSync(join(bin, name), 0o755);
}

function ndk(revision: string) {
  const dir = join(root, `ndk-${revision}`);
  write(join(dir, 'source.properties'), `Pkg.Desc = Android NDK\nPkg.Revision = ${revision}\n`);
  return dir;
}

function build(argv: string[], extraEnv: Record<string, string | undefined> = {}) {
  const flags = Object.entries(extraEnv).filter(([name]) => name.startsWith('FAKE_'));
  writeFileSync(join(root, 'fake-env.json'), JSON.stringify(Object.fromEntries(flags)));
  return main(argv, { ...env, ...extraEnv }, { moduleDir, log: () => {} });
}

function calls(tool?: string) {
  const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  writeFileSync(log, '');
  return tool ? lines.filter((line) => line.startsWith(`${tool} `)) : lines;
}

function androidOut(selection: string) {
  return join(moduleDir, 'build/rust/android', selection);
}

function library(selection: string, abi: string) {
  return readFileSync(join(androidOut(selection), 'jniLibs', abi, 'libveloqrs.so'), 'latin1');
}

const SCRIPT = join(ROOT, 'modules/veloqrs/scripts/rust-inputs.js');

const { hashRustInputs: hashRustInputsRustInputs, rustInputFiles } = require(SCRIPT) as {
  hashRustInputs: (rustDir: string, features?: string[]) => string;
  parseFeatures: (raw: string | undefined) => string[];
  rustInputFiles: (rustDir: string) => string[];
};

const LIB = `pub mod store;
pub fn schema() -> &'static str {
    include_str!("../migrations/001_init.sql")
}
`;

const STORE = `// include_str!("../no/such/file.sql") is how the store would read it.
pub fn seed() -> &'static [u8] {
    include_bytes!(
        "seed.bin"
    )
}
`;

let rustDir: string;

function writeRustInputs(file: string, contents: string) {
  const full = join(rustDir, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, contents);
}

describe('rustBuild', () => {
  /**
   * Scenario: Gradle, the Xcode build phases and CI build the Rust library
   * through one builder, and the app packages whatever that builder last
   * published. A
   * library that survives a failed compile, or one built for other ABIs, another
   * profile or another feature set, ships code the checkout does not hold.
   * Expected behaviour: each selection publishes its own validated output once
   * Cargo succeeded, reuses it only while every declared input is unchanged, and
   * leaves nothing to package when the compile or the validation fails.
   */

  // The fakes log beside their own directory and read their switches from a
  // file as well as the environment, because the builder hands Cargo only a
  // terminal's environment when an Xcode phase calls it.

  // Writes what cargo-ndk and `cargo build` or `cargo rustc` would, and logs
  // each call. The ELF header carries the machine for the ABI, and the body the
  // UniFFI symbol prefix, the feature list and whether the profile's LTO ran, so
  // a test can read which build it holds. Cargo compiles a library once for all
  // its crate types and an rlib cannot take LTO, so it runs only when
  // `--crate-type` names the one type without the crate's default rlib.

  // Report their versions the way the real tools do, `-version` over two lines.

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'rust-build-'));
    moduleDir = join(root, 'modules/veloqrs');
    log = join(root, 'calls.log');
    const bin = join(root, 'bin');
    tool(bin, 'cargo', FAKE_CARGO);
    tool(bin, 'lipo', FAKE_LIPO);
    tool(bin, 'rustc', FAKE_RUSTC);
    tool(bin, 'xcodebuild', FAKE_XCODEBUILD);
    tool(bin, 'xcrun', FAKE_XCRUN);
    write(join(root, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.95.0"\n');
    write(join(moduleDir, 'rust/Cargo.toml'), '[workspace]\nmembers = ["veloqrs"]\n');
    write(join(moduleDir, 'rust/Cargo.lock'), 'version = 4\n');
    write(join(moduleDir, 'rust/veloqrs/Cargo.toml'), '[package]\nname = "veloqrs"\n');
    write(
      join(moduleDir, 'rust/veloqrs/src/lib.rs'),
      'pub const SCHEMA: &str = include_str!("../migrations/001_init.sql");\n'
    );
    write(join(moduleDir, 'rust/veloqrs/migrations/001_init.sql'), 'CREATE TABLE a (id);\n');
    write(join(moduleDir, 'cpp/veloqrs.h'), '// header\n');
    write(join(moduleDir, 'cpp/veloqrs.cpp'), '// wrapper\n');
    write(join(moduleDir, 'cpp/generated/veloqrs.hpp'), '// bindings header\n');
    write(join(moduleDir, 'cpp/generated/veloqrs.cpp'), '// bindings\n');
    env = {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: root,
      CARGO_HOME: join(root, 'cargo-home'),
      NODE_ENV: 'test',
    };
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe('the Android build', () => {
    const ARM = ['android', '--abi', 'arm64-v8a'];

    it('publishes a validated library with its manifest, then reuses it with no compile', () => {
      const out = build(ARM);

      expect(out).toBe(androidOut('release-arm64-v8a'));
      expect(calls('cargo')).toEqual([
        expect.stringMatching(
          /^cargo ndk -t arm64-v8a --platform 24 -o \S+ rustc --release -p veloqrs --lib --crate-type cdylib$/
        ),
      ]);
      expect(library('release-arm64-v8a', 'arm64-v8a')).toContain('uniffi_veloqrs_');
      expect(library('release-arm64-v8a', 'arm64-v8a')).toContain('lto=ran');
      const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
      expect(manifest).toMatchObject({
        platform: 'android',
        targets: ['arm64-v8a'],
        profile: 'release',
      });
      expect(Object.keys(manifest.files)).toEqual(['jniLibs/arm64-v8a/libveloqrs.so']);
      expect(manifest.toolchain).toEqual({
        rustc: 'rustc 1.95.0 (fake)\nhost: x86_64-unknown-linux-gnu',
        cargoNdk: 'cargo-ndk 4.1.2',
      });

      build(ARM);
      expect(calls('cargo')).toEqual([]);
    });

    it('records the Rust sources hash it compiled from in the manifest', () => {
      const out = build(ARM);
      const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
      expect(manifest.sources).toBe(hashRustInputs(join(moduleDir, 'rust')));
    });

    it('publishes nothing when a source changes while Cargo runs', () => {
      expect(() => build(ARM, { FAKE_EDIT: join(moduleDir, 'rust/veloqrs/src/lib.rs') })).toThrow(
        /changed while/
      );
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(false);
      calls();

      build(ARM);
      expect(calls('cargo')).toHaveLength(1);
    });

    it('compiles again after a source edit and after a change to embedded SQL alone', () => {
      build(ARM);
      calls();

      write(
        join(moduleDir, 'rust/veloqrs/src/lib.rs'),
        'pub const SCHEMA: &str = include_str!("../migrations/001_init.sql");\npub fn f() {}\n'
      );
      build(ARM);
      expect(calls('cargo')).toHaveLength(1);

      write(
        join(moduleDir, 'rust/veloqrs/migrations/001_init.sql'),
        'CREATE TABLE a (id, name);\n'
      );
      build(ARM);
      expect(calls('cargo')).toHaveLength(1);
    });

    it('publishes neither ABI when one of the concurrent compiles fails', () => {
      expect(() =>
        build(['android', '--abi', 'x86_64', '--abi', 'arm64-v8a'], { FAKE_CARGO_FAIL: '1' })
      ).toThrow(/cargo ndk -t \S+ .* exited with status 101/);
      expect(readdirSync(join(moduleDir, 'build/rust/android'))).toEqual([]);
    });

    it('gives each ABI set, profile and feature set its own output, and switching back compiles nothing', () => {
      build(ARM);
      build(['android', '--abi', 'x86_64', '--abi', 'arm64-v8a']);
      build([...ARM, '--profile', 'debug']);
      build([...ARM, '--features', 'lock-trace']);
      const compiles = calls('cargo');
      expect(compiles).toHaveLength(5);
      expect(compiles[0]).toContain('-t arm64-v8a --platform');
      expect(compiles.slice(1, 3).sort()).toEqual([
        expect.stringContaining('-t arm64-v8a --platform'),
        expect.stringContaining('-t x86_64 --platform'),
      ]);
      expect(compiles[3]).not.toContain('--release');
      expect(compiles[4]).toContain('--features lock-trace');

      expect(readdirSync(join(moduleDir, 'build/rust/android')).sort()).toEqual([
        'debug-arm64-v8a',
        'release-arm64-v8a',
        'release-arm64-v8a-lock-trace',
        'release-arm64-v8a_x86_64',
      ]);
      expect(library('release-arm64-v8a', 'arm64-v8a')).not.toContain('lock-trace');
      expect(library('release-arm64-v8a-lock-trace', 'arm64-v8a')).toContain('features=lock-trace');

      build(ARM);
      build([...ARM, '--features', 'lock-trace']);
      expect(calls('cargo')).toEqual([]);
    });

    it('keeps local iteration separate from the release library and fingerprints its overrides', () => {
      build(ARM);
      build([...ARM, '--profile', 'release-dev']);
      expect(calls('cargo')).toEqual([
        expect.stringContaining('rustc --release -p veloqrs --lib --crate-type cdylib'),
        expect.stringContaining('rustc --profile release-dev -p veloqrs --lib --crate-type cdylib'),
      ]);
      expect(library('release-arm64-v8a', 'arm64-v8a')).toContain('uniffi_veloqrs_');
      expect(existsSync(androidOut('release-dev-arm64-v8a'))).toBe(true);

      build([...ARM, '--profile', 'release-dev'], { CARGO_PROFILE_RELEASE_DEV_LTO: 'true' });
      expect(calls('cargo')).toHaveLength(1);
      build([...ARM, '--profile', 'release-dev'], { CARGO_PROFILE_RELEASE_DEV_LTO: '' });
      expect(calls('cargo')).toHaveLength(1);
    });

    it('keeps production on release even when a local profile is selected', () => {
      expect(() =>
        build([...ARM, '--profile', 'release-dev'], { APP_VARIANT: 'production' })
      ).toThrow(/production and release builds require release/);
      build(ARM, { APP_VARIANT: 'production', VELOQRS_RUST_PROFILE: 'release-dev' });
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(true);
    });

    it('compiles a production build with the selected profile only when it is marked non-shipping', () => {
      build(ARM, {
        APP_VARIANT: 'production',
        VELOQRS_RUST_PROFILE: 'release-dev',
        VELOQRS_NON_SHIPPING: '1',
      });
      expect(calls('cargo')).toEqual([
        expect.stringContaining('rustc --profile release-dev -p veloqrs --lib --crate-type cdylib'),
      ]);
      expect(existsSync(androidOut('release-dev-arm64-v8a'))).toBe(true);
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(false);
    });

    it('keeps production on release for any marker value but 1', () => {
      for (const marker of ['', '0', 'false', 'true']) {
        expect(() =>
          build([...ARM, '--profile', 'release-dev'], {
            APP_VARIANT: 'production',
            VELOQRS_NON_SHIPPING: marker,
          })
        ).toThrow(/production and release builds require release/);
      }
    });

    it('compiles again when a published library is deleted or altered', () => {
      const out = build(ARM);
      calls();

      rmSync(join(out, 'jniLibs/arm64-v8a/libveloqrs.so'));
      build(ARM);
      expect(calls('cargo')).toHaveLength(1);

      writeFileSync(join(out, 'jniLibs/arm64-v8a/libveloqrs.so'), 'an older library');
      build(ARM);
      expect(calls('cargo')).toHaveLength(1);
    });

    it('leaves no library to package when the compile fails after an earlier success', () => {
      const out = build(ARM);
      write(join(moduleDir, 'rust/veloqrs/src/lib.rs'), 'pub fn broken(\n');
      calls();

      expect(() => build(ARM, { FAKE_CARGO_FAIL: '1' })).toThrow(
        /cargo ndk .* exited with status 101/
      );
      expect(existsSync(out)).toBe(false);
      expect(readdirSync(join(moduleDir, 'build/rust/android'))).toEqual([]);
    });

    it('publishes nothing when Cargo dies from a signal', () => {
      expect(() => build(ARM, { FAKE_CARGO_SIGNAL: '1' })).toThrow(/exited with signal SIGKILL/);
      expect(readdirSync(join(moduleDir, 'build/rust/android'))).toEqual([]);
    });

    it('refuses a library that is built for another ABI or exports no UniFFI symbols', () => {
      expect(() => build(ARM, { FAKE_WRONG_MACHINE: '1' })).toThrow(
        /ELF machine 999, not arm64-v8a/
      );
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(false);

      expect(() => build(ARM, { FAKE_NO_SYMBOLS: '1' })).toThrow(/exports no uniffi_veloqrs_/);
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(false);
    });

    it('compiles again when the NDK, the toolchain pin or compile flags change, and not for build-only settings', () => {
      build([...ARM, '--ndk', ndk('27.1.12297006')]);
      build([...ARM, '--ndk', ndk('27.1.12297006')], {
        CARGO_INCREMENTAL: '0',
        CARGO_PROFILE_DEV_DEBUG: '0',
      });
      expect(calls('cargo')).toHaveLength(1);

      build([...ARM, '--ndk', ndk('28.0.13004108')]);
      expect(calls('cargo')).toHaveLength(1);

      build([...ARM, '--ndk', ndk('28.0.13004108')], { RUSTFLAGS: '-C target-cpu=native' });
      expect(calls('cargo')).toHaveLength(1);

      build([...ARM, '--ndk', ndk('28.0.13004108')], { CARGO_PROFILE_RELEASE_LTO: 'false' });
      expect(calls('cargo')).toHaveLength(1);

      write(join(root, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.96.0"\n');
      build([...ARM, '--ndk', ndk('28.0.13004108')]);
      expect(calls('cargo')).toHaveLength(1);
    });
  });

  describe('the iOS build', () => {
    const BOTH = ['ios', '--slice', 'iphoneos:arm64', '--slice', 'iphonesimulator:arm64'];
    const SIM = ['ios', '--slice', 'iphonesimulator:arm64'];
    const SIM_PHASE = { PLATFORM_NAME: 'iphonesimulator', ARCHS: 'arm64' };
    const DEVICE_PHASE = { PLATFORM_NAME: 'iphoneos', ARCHS: 'arm64' };
    const archive = (selection: string) =>
      readFileSync(join(moduleDir, 'build/rust/ios', selection, 'libveloqrs_ffi.a'), 'latin1');
    const phase = (out: string) => ['ios', '--from-xcode', '--out', out];

    it('keeps an Xcode release configuration on release', () => {
      const linked = join(root, 'Build/Products/Release-iphoneos/Veloqrs');
      build(phase(linked), {
        ...DEVICE_PHASE,
        CONFIGURATION: 'Release',
        VELOQRS_RUST_PROFILE: 'release-dev',
      });

      expect(calls('cargo')).toEqual([expect.stringContaining('rustc --release --target')]);
      expect(archive('release-iphoneos-arm64')).toContain('uniffi_veloqrs_');
    });

    it('keeps an Xcode Release configuration on release unless marked non-shipping', () => {
      const linked = join(root, 'Build/Products/Release-iphoneos/Veloqrs');
      build(phase(linked), {
        ...DEVICE_PHASE,
        CONFIGURATION: 'Release',
        VELOQRS_RUST_PROFILE: 'release-dev',
        VELOQRS_NON_SHIPPING: '1',
      });
      expect(calls('cargo')).toEqual([
        expect.stringContaining('rustc --profile release-dev --target'),
      ]);
      expect(archive('release-dev-iphoneos-arm64')).toContain('uniffi_veloqrs_');
    });

    it('builds each SDK into its own output, then reuses both with no compile', () => {
      build(BOTH);

      expect(calls('cargo')).toEqual([
        expect.stringContaining(
          '--target aarch64-apple-ios -p veloqrs --lib --crate-type staticlib'
        ),
        expect.stringContaining(
          '--target aarch64-apple-ios-sim -p veloqrs --lib --crate-type staticlib'
        ),
      ]);
      expect(archive('release-iphoneos-arm64')).toContain('triple=aarch64-apple-ios ');
      expect(archive('release-iphoneos-arm64')).toContain('lto=ran');
      expect(archive('release-iphonesimulator-arm64')).toContain('triple=aarch64-apple-ios-sim ');
      expect(readFileSync(join(moduleDir, 'ios/cpp/generated/veloqrs.cpp'), 'utf8')).toBe(
        '// bindings\n'
      );
      expect(readFileSync(join(moduleDir, 'ios/cpp/veloqrs.h'), 'utf8')).toBe('// header\n');

      const manifest = JSON.parse(
        readFileSync(join(moduleDir, 'build/rust/ios/release-iphoneos-arm64/manifest.json'), 'utf8')
      );
      expect(manifest.toolchain).toEqual({
        rustc: 'rustc 1.95.0 (fake)\nhost: x86_64-unknown-linux-gnu',
        xcode: 'Xcode 26.2\nBuild version 17C52',
        sdks: { iphoneos: '26.2' },
      });

      build(BOTH);
      expect(calls()).toEqual([]);
    });

    it('links the device archive in a device build that follows a simulator build', () => {
      const linked = join(root, 'Build/Products/Debug-iphoneos/Veloqrs');
      build(SIM);
      calls();

      build(phase(linked), DEVICE_PHASE);

      expect(calls('cargo')).toEqual([expect.stringContaining('--target aarch64-apple-ios -p')]);
      expect(readFileSync(join(linked, 'libveloqrs_ffi.a'), 'latin1')).toContain(
        'triple=aarch64-apple-ios '
      );
    });

    it('gives the simulator and device phases their own archives, and switching back compiles nothing', () => {
      const simulator = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
      const device = join(root, 'Build/Products/Debug-iphoneos/Veloqrs');
      build(phase(simulator), SIM_PHASE);
      build(phase(device), DEVICE_PHASE);
      calls();

      build(phase(simulator), SIM_PHASE);
      build(phase(device), DEVICE_PHASE);

      expect(calls('cargo')).toEqual([]);
      expect(readFileSync(join(simulator, 'libveloqrs_ffi.a'), 'latin1')).toContain(
        'triple=aarch64-apple-ios-sim '
      );
      expect(readFileSync(join(device, 'libveloqrs_ffi.a'), 'latin1')).toContain(
        'triple=aarch64-apple-ios '
      );
    });

    it('leaves nothing to link when the compile fails after an earlier success', () => {
      const linked = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
      build(phase(linked), SIM_PHASE);
      write(join(moduleDir, 'rust/veloqrs/src/lib.rs'), 'pub fn broken(\n');

      expect(() => build(phase(linked), { ...SIM_PHASE, FAKE_CARGO_FAIL: '1' })).toThrow(
        /exited with status 101/
      );
      expect(existsSync(join(linked, 'libveloqrs_ffi.a'))).toBe(false);
      expect(existsSync(join(linked, 'libveloqrs_ffi.manifest.json'))).toBe(false);
      expect(existsSync(join(moduleDir, 'build/rust/ios/release-iphonesimulator-arm64'))).toBe(
        false
      );
    });

    it('copies the C++ bridge for the pod with no compile, and drops a file the bindings no longer have', () => {
      write(join(moduleDir, 'ios/cpp/generated/removed.hpp'), '// old\n');

      build(['ios', '--sources-only']);

      expect(calls('cargo')).toEqual([]);
      expect(readFileSync(join(moduleDir, 'ios/cpp/generated/veloqrs.hpp'), 'utf8')).toBe(
        '// bindings header\n'
      );
      expect(existsSync(join(moduleDir, 'ios/cpp/generated/removed.hpp'))).toBe(false);
    });
  });
});

describe('rustInputs', () => {
  /**
   * Scenario: the native builds skip Cargo when a hash of the Rust tree is
   * unchanged, and CI restores a cached library on the same identity. A file the
   * crate embeds with `include_str!` (a migration's SQL) is compiled into the
   * library, so a hash that leaves it out ships an older schema after a SQL-only
   * change.
   * Expected behaviour: every file the crate compiles or embeds moves the hash,
   * nothing else does, and an embed that cannot be resolved stops the build.
   */

  beforeEach(() => {
    rustDir = mkdtempSync(join(tmpdir(), 'rust-inputs-'));
    writeRustInputs('Cargo.toml', '[workspace]\nmembers = ["engine"]\n');
    writeRustInputs('Cargo.lock', 'version = 4\n');
    writeRustInputs('.cargo/config.toml', '[build]\n');
    writeRustInputs('engine/Cargo.toml', '[package]\nname = "engine"\n');
    writeRustInputs('engine/src/lib.rs', LIB);
    writeRustInputs('engine/src/store.rs', STORE);
    writeRustInputs('engine/src/seed.bin', 'seed');
    writeRustInputs('engine/migrations/001_init.sql', 'SELECT 1;');
  });

  afterEach(() => rmSync(rustDir, { recursive: true, force: true }));

  describe('a crate with a build script', () => {
    it('hashes the Swift sources beside it, and moves when one changes', () => {
      writeRustInputs('bridge/build.rs', 'fn main() {}\n');
      writeRustInputs('bridge/swift/Bridge.swift', 'let a = 1\n');
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('bridge/swift/Bridge.swift', 'let a = 2\n');
      expect(hashRustInputsRustInputs(rustDir)).not.toBe(before);
    });

    it('refuses a build script with no Swift directory beside it', () => {
      writeRustInputs('bridge/build.rs', 'fn main() {}\n');
      expect(() => rustInputFiles(rustDir)).toThrow('is a build script');
    });
  });

  describe('the Rust input hash', () => {
    it('moves with the Cargo features, in both directions, whatever order they are named', () => {
      const plain = hashRustInputsRustInputs(rustDir);
      const traced = hashRustInputsRustInputs(rustDir, ['lock-trace']);
      expect(traced).not.toBe(plain);
      expect(hashRustInputsRustInputs(rustDir, ['lock-trace'])).toBe(traced);
      expect(hashRustInputsRustInputs(rustDir, [])).toBe(plain);
      expect(hashRustInputsRustInputs(rustDir, ['b', 'a'])).toBe(
        hashRustInputsRustInputs(rustDir, ['a', 'b'])
      );
      expect(hashRustInputsRustInputs(rustDir, ['a', 'b'])).not.toBe(
        hashRustInputsRustInputs(rustDir, ['a'])
      );
    });

    it('moves when only embedded migration SQL changes', () => {
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('engine/migrations/001_init.sql', 'SELECT 2;');
      expect(hashRustInputsRustInputs(rustDir)).not.toBe(before);
    });

    it('moves when a multi-line include_bytes resource changes, resolved beside its file', () => {
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('engine/src/seed.bin', 'reseeded');
      expect(hashRustInputsRustInputs(rustDir)).not.toBe(before);
    });

    it('reads includes past literals that look like comments, and none inside comments', () => {
      writeRustInputs('engine/late.sql', 'SELECT 3;');
      writeRustInputs(
        'engine/src/lib.rs',
        `${LIB}pub const GLOB: &str = "src/**/*.rs";
pub const QUOTE: char = '"';
pub fn first<'a>(x: &'a str) -> &'a str { x }
/* outer /* nested */ include_str!("../gone.sql") */
pub const RAW: &[u8] = br#"a "quoted" // not a comment"#;
pub const LATE: &str = include_str!("../late.sql");
`
      );
      expect(rustInputFiles(rustDir)).toContain(join(rustDir, 'engine/late.sql'));
    });

    it('names the files a macro lists by literal, and skips the metavariable it forwards', () => {
      writeRustInputs('engine/one.sql', 'SELECT 1;');
      writeRustInputs(
        'engine/src/lib.rs',
        `${LIB}macro_rules! list {
    ($(include_str!($path:literal)),*) => { &[$(include_str!($path)),*] };
}
pub const ALL: &[&str] = list!(include_str!("../one.sql"));
`
      );
      expect(rustInputFiles(rustDir)).toContain(join(rustDir, 'engine/one.sql'));
    });

    it('leaves out the unsealer crate, which the library never builds', () => {
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('veloq-unseal/Cargo.toml', '[package]\nname = "veloq-unseal"\n');
      writeRustInputs('veloq-unseal/build.rs', 'fn main() {}\n');
      writeRustInputs('veloq-unseal/src/main.rs', 'fn main() {}\n');
      expect(hashRustInputsRustInputs(rustDir)).toBe(before);
    });

    it('names every embed in the checked-in Rust tree, so every native build can hash it', () => {
      const tree = join(ROOT, 'modules/veloqrs/rust');
      expect(() => rustInputFiles(tree)).not.toThrow();
      expect(rustInputFiles(tree)).toContain(join(tree, 'veloqrs/src/lib.rs'));
    });

    it('leaves out the command line crate, which only the library tests build', () => {
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('veloq-cli/Cargo.toml', '[package]\nname = "veloq-cli"\n');
      writeRustInputs('veloq-cli/build.rs', 'fn main() {}\n');
      writeRustInputs('veloq-cli/src/main.rs', 'fn main() {}\n');
      expect(hashRustInputsRustInputs(rustDir)).toBe(before);
    });
  });
});

describe('check:rust-embeds', () => {
  /**
   * Scenario: a vendored crate ships its source without the test fixtures that
   * its `#[cfg(test)]` module embeds, so the hasher cannot name one of its inputs
   * and every native build stops before Cargo runs.
   * Expected behaviour: the guard passes when every embed in the Rust tree
   * resolves and fails, naming the embed, when one does not.
   */

  const GUARD = join(ROOT, 'scripts/check-rust-embeds.mjs');
  const CRATE = 'modules/veloqrs/rust/vendor/crate';
  const CRATE_SOURCE = `pub fn t() -> &'static str {
    include_str!("../tests/fixtures/data.txt")
}
`;

  afterAll(() => removeTrees());

  it('passes when every embed in the tree resolves', () => {
    const root = writeTree(
      {
        [`${CRATE}/src/lib.rs`]: CRATE_SOURCE,
        [`${CRATE}/tests/fixtures/data.txt`]: 'fixture\n',
      },
      { repo: false }
    );
    const run = runScript(GUARD, ['--root', root]);
    expect(run.status).toBe(0);
  });

  it('fails, naming the embed, when a vendored crate embeds a file the tree lacks', () => {
    const root = writeTree({ [`${CRATE}/src/lib.rs`]: CRATE_SOURCE }, { repo: false });
    const run = runScript(GUARD, ['--root', root]);
    expect(run.status).toBe(1);
    expect(run.output).toContain('../tests/fixtures/data.txt, which does not exist');
  });
});
