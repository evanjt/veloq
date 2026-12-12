import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  copyFileSync,
  cpSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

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

function withoutCargo() {
  const bin = join(root, 'bin');
  rmSync(join(bin, 'cargo'));
  symlinkSync(process.execPath, join(bin, 'node'));
  return bin;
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

const {
  hashRustInputs: hashRustInputsRustInputs,
  rustInputFiles,
  parseFeatures,
} = require(SCRIPT) as {
  hashRustInputs: (rustDir: string, features?: string[]) => string;
  parseFeatures: (raw: string | undefined) => string[];
  rustInputFiles: (rustDir: string) => string[];
};

const yaml = require('js-yaml') as { load: (source: string) => unknown };

type Step = {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
};

type Workflow = { jobs: Record<string, { steps?: Step[] }> };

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

    vaultIt('reports the resolved compiler and cargo-ndk in the build output', () => {
      const lines: string[] = [];
      main(ARM, env, { moduleDir, log: (line: string) => lines.push(line) });
      const output = lines.join('\n');
      expect(output).toContain('rustc: rustc 1.95.0 (fake); host: x86_64-unknown-linux-gnu');
      expect(output).toContain('cargoNdk: cargo-ndk 4.1.2');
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

    vaultIt(
      'compiles each ABI in its own Cargo process, together, with its own target directory',
      () => {
        const out = build(['android', '--abi', 'x86_64', '--abi', 'arm64-v8a'], {
          FAKE_LOG_LIFECYCLE: '1',
          FAKE_CARGO_DELAY_MS: '600',
          CARGO_BUILD_JOBS: '8',
        });

        const events = calls().filter((line) => /^(start|end) /.test(line));
        expect(events.map((line) => line.split(' ')[0])).toEqual(['start', 'start', 'end', 'end']);
        const targets = events.slice(0, 2).map((line) => /target=(\S+)/.exec(line)![1]);
        expect(new Set(targets).size).toBe(2);
        expect(targets.every((dir) => dir !== 'undefined')).toBe(true);
        expect(events.slice(0, 2).map((line) => /jobs=(\S+)/.exec(line)![1])).toEqual(['4', '4']);
        expect(out).toBe(androidOut('release-arm64-v8a_x86_64'));
        expect(library('release-arm64-v8a_x86_64', 'arm64-v8a')).toContain('uniffi_veloqrs_');
        expect(library('release-arm64-v8a_x86_64', 'x86_64')).toContain('uniffi_veloqrs_');
      }
    );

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

    vaultIt('takes the feature set from the environment when none is passed, in any order', () => {
      build(ARM, { VELOQRS_CARGO_FEATURES: 'lock-trace' });
      build([...ARM, '--features', 'lock-trace']);
      expect(calls('cargo')).toHaveLength(1);
      expect(existsSync(androidOut('release-arm64-v8a-lock-trace'))).toBe(true);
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

    vaultIt('takes the profile from the environment and lets the flag override it', () => {
      build(ARM, { VELOQRS_RUST_PROFILE: 'release-dev' });
      build([...ARM, '--profile', 'release'], { VELOQRS_RUST_PROFILE: 'release-dev' });

      expect(calls('cargo')).toEqual([
        expect.stringContaining('rustc --profile release-dev -p veloqrs --lib --crate-type cdylib'),
        expect.stringContaining('rustc --release -p veloqrs --lib --crate-type cdylib'),
      ]);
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

    vaultIt('removes an earlier output when Cargo cannot start', () => {
      const out = build(ARM);
      write(join(moduleDir, 'rust/veloqrs/src/lib.rs'), 'pub fn changed() {}\n');
      const path = withoutCargo();

      expect(() => build(ARM, { PATH: path })).toThrow(/cargo could not start/);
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

    vaultIt(
      'treats a compile setting left empty as unset, which is how a Gradle daemon unsets one',
      () => {
        build(ARM);
        calls();

        build(ARM, { CARGO_PROFILE_RELEASE_LTO: '', RUSTFLAGS: '' });
        expect(calls('cargo')).toEqual([]);

        rmSync(androidOut('release-arm64-v8a'), { recursive: true });
        build(ARM, { CARGO_PROFILE_RELEASE_LTO: '', FAKE_LOG_ENV: '1' });
        expect(calls().filter((line) => line.startsWith('env '))).toEqual([
          'env CC=undefined SDKROOT=undefined LTO=undefined',
        ]);
      }
    );

    vaultIt(
      'hands cargo no empty build setting, which is how a Gradle daemon unsets CARGO_BUILD_JOBS',
      () => {
        build(ARM, { FAKE_LOG_LIFECYCLE: '1', CARGO_BUILD_JOBS: '' });

        const events = calls().filter((line) => /^(start|end) /.test(line));
        expect(events).toHaveLength(2);
        expect(events.every((line) => line.endsWith(' jobs=undefined'))).toBe(true);
      }
    );

    vaultIt('keeps a job count set in the environment and hands it to cargo', () => {
      build(ARM, { FAKE_LOG_LIFECYCLE: '1', CARGO_BUILD_JOBS: '4' });

      const events = calls().filter((line) => /^(start|end) /.test(line));
      expect(events).toHaveLength(2);
      expect(events.every((line) => line.endsWith(' jobs=4'))).toBe(true);
    });

    vaultIt('passes the NDK it fingerprinted to cargo-ndk', () => {
      const dir = ndk('27.1.12297006');
      write(
        join(root, 'bin/cargo'),
        FAKE_CARGO.replace(
          'const args =',
          "fs.appendFileSync(fakeLog, 'ndk-home ' + process.env.ANDROID_NDK_HOME + '\\n');\nconst args ="
        )
      );
      build([...ARM, '--ndk', dir]);
      expect(calls()).toContain(`ndk-home ${dir}`);
    });

    vaultIt('refuses an unknown ABI or profile before compiling', () => {
      expect(() => build(['android', '--abi', 'mips'])).toThrow(/unknown ABI mips/);
      expect(() => build([...ARM, '--profile', 'fast'])).toThrow(/unknown profile fast/);
      expect(calls('cargo')).toEqual([]);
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

    vaultIt('takes a local profile from the Xcode phase environment', () => {
      const linked = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
      build(phase(linked), { ...SIM_PHASE, VELOQRS_RUST_PROFILE: 'release-dev' });

      expect(calls('cargo')).toEqual([
        expect.stringContaining('rustc --profile release-dev --target aarch64-apple-ios-sim'),
      ]);
      expect(archive('release-dev-iphonesimulator-arm64')).toContain('uniffi_veloqrs_');
      expect(existsSync(join(linked, 'libveloqrs_ffi.a'))).toBe(true);
    });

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

    vaultIt('reports the resolved compiler, Xcode and each SDK in the build output', () => {
      const lines: string[] = [];
      main(BOTH, env, { moduleDir, log: (line: string) => lines.push(line) });
      const output = lines.join('\n');
      expect(output).toContain('rustc: rustc 1.95.0 (fake); host: x86_64-unknown-linux-gnu');
      expect(output).toContain('xcode: Xcode 26.2; Build version 17C52');
      expect(output).toContain('"iphoneos":"26.2"');
      expect(output).toContain('"iphonesimulator":"26.1"');
    });

    vaultIt('refuses to publish when Xcode cannot report its version', () => {
      expect(() => build(BOTH, { PATH: join(root, 'bin-without-xcode') })).toThrow();
      expect(existsSync(join(moduleDir, 'build/rust/ios/release-iphoneos-arm64'))).toBe(false);
    });

    vaultIt('judges a restored output current with no toolchain installed', () => {
      build(BOTH);
      calls();

      build(BOTH, { PATH: '/nonexistent' });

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

    vaultIt(
      'reuses a terminal build from an Xcode phase, whose environment carries every build setting',
      () => {
        const linked = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
        build(SIM);
        calls();

        build(phase(linked), {
          ...SIM_PHASE,
          CC: '/Xcode/usr/bin/clang',
          SDKROOT: '/Xcode/SDKs/iPhoneSimulator.sdk',
          IPHONEOS_DEPLOYMENT_TARGET: '15.1',
          CFLAGS: '-isysroot /Xcode/SDKs/iPhoneSimulator.sdk',
        });

        expect(calls('cargo')).toEqual([]);
        expect(existsSync(join(linked, 'libveloqrs_ffi.a'))).toBe(true);
      }
    );

    vaultIt('hands Cargo none of the Xcode build settings from a phase', () => {
      build(phase(join(root, 'out')), {
        ...SIM_PHASE,
        CC: '/Xcode/usr/bin/clang',
        SDKROOT: '/Xcode/SDKs/iPhoneSimulator.sdk',
        FAKE_LOG_ENV: '1',
      });

      expect(calls().filter((line) => line.startsWith('env '))).toEqual([
        'env CC=undefined SDKROOT=undefined LTO=undefined',
      ]);
    });

    vaultIt(
      'keeps the linked archive untouched when nothing changed, so Xcode does not relink',
      () => {
        const linked = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
        const file = join(linked, 'libveloqrs_ffi.a');
        build(phase(linked), SIM_PHASE);
        writeFileSync(join(root, 'marker'), '');
        const before = statSync(file).mtimeMs;
        const cpp = statSync(join(moduleDir, 'ios/cpp/generated/veloqrs.cpp')).mtimeMs;

        build(phase(linked), SIM_PHASE);

        expect(statSync(file).mtimeMs).toBe(before);
        expect(statSync(join(moduleDir, 'ios/cpp/generated/veloqrs.cpp')).mtimeMs).toBe(cpp);
      }
    );

    vaultIt(
      'leaves beside the linked archive the manifest of the selection it was copied from',
      () => {
        const linked = join(root, 'Build/Products/Debug-iphoneos/Veloqrs');
        build(phase(linked), DEVICE_PHASE);

        const record = JSON.parse(
          readFileSync(join(linked, 'libveloqrs_ffi.manifest.json'), 'utf8')
        );
        expect(record).toEqual(
          JSON.parse(
            readFileSync(
              join(moduleDir, 'build/rust/ios/release-iphoneos-arm64/manifest.json'),
              'utf8'
            )
          )
        );
        expect(record).toMatchObject({
          platform: 'ios',
          targets: ['iphoneos:arm64'],
          sources: hashRustInputs(join(moduleDir, 'rust')),
        });
        expect(record.files['libveloqrs_ffi.a']).toBe(
          createHash('sha256')
            .update(readFileSync(join(linked, 'libveloqrs_ffi.a')))
            .digest('hex')
        );

        write(join(moduleDir, 'rust/veloqrs/src/lib.rs'), 'pub fn changed() {}\n');
        build(phase(linked), DEVICE_PHASE);

        const rebuilt = JSON.parse(
          readFileSync(join(linked, 'libveloqrs_ffi.manifest.json'), 'utf8')
        );
        expect(rebuilt.sources).toBe(hashRustInputs(join(moduleDir, 'rust')));
        expect(rebuilt.sources).not.toBe(record.sources);
      }
    );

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

    vaultIt('removes an earlier archive and linked manifest when Cargo cannot start', () => {
      const linked = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
      build(phase(linked), SIM_PHASE);
      write(join(moduleDir, 'rust/veloqrs/src/lib.rs'), 'pub fn changed() {}\n');
      const path = withoutCargo();

      expect(() =>
        build(phase(linked), {
          ...SIM_PHASE,
          PATH: path,
        })
      ).toThrow(/cargo could not start/);
      expect(existsSync(join(linked, 'libveloqrs_ffi.a'))).toBe(false);
      expect(existsSync(join(linked, 'libveloqrs_ffi.manifest.json'))).toBe(false);
      expect(readdirSync(join(moduleDir, 'build/rust/ios'))).toEqual([]);
    });

    vaultIt('compiles only the SDK whose published library went missing', () => {
      build(BOTH);
      rmSync(join(moduleDir, 'build/rust/ios/release-iphoneos-arm64'), { recursive: true });
      calls();

      build(BOTH);
      expect(calls('cargo')).toEqual([expect.stringContaining('--target aarch64-apple-ios -p')]);
    });

    vaultIt('rebuilds every SDK after an Android build of a changed tree', () => {
      build(BOTH);
      write(join(moduleDir, 'rust/veloqrs/migrations/001_init.sql'), 'CREATE TABLE b (id);\n');
      build(['android', '--abi', 'arm64-v8a']);
      calls();

      build(SIM);
      expect(calls('cargo')).toEqual([expect.stringContaining('aarch64-apple-ios-sim')]);
    });

    vaultIt(
      'joins the architectures a phase names with lipo, and refuses a platform it does not build',
      () => {
        build(phase(join(root, 'out')), {
          PLATFORM_NAME: 'iphonesimulator',
          ARCHS: 'arm64 x86_64',
        });

        expect(calls()).toEqual([
          expect.stringContaining('cargo rustc --release --target aarch64-apple-ios-sim'),
          expect.stringContaining('cargo rustc --release --target x86_64-apple-ios'),
          expect.stringMatching(/^lipo -create /),
        ]);
        expect(() =>
          build(['ios', '--from-xcode'], { PLATFORM_NAME: 'macosx', ARCHS: 'arm64' })
        ).toThrow(/PLATFORM_NAME is macosx/);
      }
    );

    vaultIt('refuses to put two SDKs archives in one linked directory', () => {
      expect(() => build([...BOTH, '--out', join(root, 'out')])).toThrow(
        /--out takes one SDK's archive, not iphoneos and iphonesimulator/
      );
      expect(calls('cargo')).toEqual([]);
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

  describe('the environment of an Xcode phase', () => {
    vaultIt(
      'puts Cargo s own bin directory on PATH, which Xcode started from the Dock lacks',
      () => {
        const { terminalEnvironment } = require(BUILDER) as {
          terminalEnvironment: (env: Record<string, string>) => Record<string, string>;
        };
        mkdirSync(join(root, '.cargo/bin'), { recursive: true });

        const result = terminalEnvironment({ PATH: '/usr/bin:/bin', HOME: root, SDKROOT: '/sdk' });

        expect(result.PATH).toBe(`${join(root, '.cargo/bin')}:/usr/bin:/bin`);
        expect(result.SDKROOT).toBeUndefined();
      }
    );
  });

  describe('the command line', () => {
    function installBuilder() {
      const scripts = join(moduleDir, 'scripts');
      mkdirSync(scripts, { recursive: true });
      copyFileSync(BUILDER, join(scripts, 'build-rust.js'));
      copyFileSync(
        join(ROOT, 'modules/veloqrs/scripts/rust-inputs.js'),
        join(scripts, 'rust-inputs.js')
      );
      return join(scripts, 'build-rust.js');
    }

    function runPhase(builder: string, out: string) {
      return new Promise<number | null>((done) => {
        const child = spawn('node', [builder, 'ios', '--from-xcode', '--out', out], {
          env: { ...env, PLATFORM_NAME: 'iphonesimulator', ARCHS: 'arm64' },
          stdio: 'ignore',
        });
        child.on('exit', done);
      });
    }

    vaultIt('exits nonzero naming the failed compile', () => {
      const builder = installBuilder();

      const result = spawnSync('node', [builder, 'android', '--abi', 'arm64-v8a'], {
        env: { ...env, FAKE_CARGO_FAIL: '1' },
        encoding: 'utf8',
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/\[veloqrs\] cargo ndk .* exited with status 101/);
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(false);
    });

    vaultIt('exits nonzero naming Cargo when it cannot start', () => {
      const builder = installBuilder();
      const path = withoutCargo();

      const result = spawnSync(process.execPath, [builder, 'android', '--abi', 'arm64-v8a'], {
        env: { ...env, PATH: path },
        encoding: 'utf8',
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/\[veloqrs\] cargo could not start/);
      expect(existsSync(androidOut('release-arm64-v8a'))).toBe(false);
    });

    vaultIt(
      'compiles once when the pod and the extension phases ask for the same library at once',
      async () => {
        const builder = installBuilder();
        writeFileSync(join(root, 'fake-env.json'), JSON.stringify({ FAKE_CARGO_DELAY_MS: '1500' }));
        const pod = join(root, 'Build/Products/Debug-iphonesimulator/Veloqrs');
        const extension = join(root, 'Build/Intermediates/VeloqPushExtension.build/VeloqrsFFI');

        const codes = await Promise.all([runPhase(builder, pod), runPhase(builder, extension)]);

        expect(codes).toEqual([0, 0]);
        expect(calls('cargo')).toHaveLength(1);
        expect(readFileSync(join(pod, 'libveloqrs_ffi.a'), 'latin1')).toContain(
          'aarch64-apple-ios-sim'
        );
        expect(readFileSync(join(extension, 'libveloqrs_ffi.a'), 'latin1')).toContain(
          'aarch64-apple-ios-sim'
        );
      }
    );

    vaultIt(
      'waits for another phase copying the C++ bridge rather than deleting its half-written file',
      async () => {
        const builder = installBuilder();
        const lock = join(moduleDir, 'build/rust/ios/cpp.lock');
        write(join(lock, 'pid'), String(process.pid));
        const partial = join(moduleDir, `ios/cpp/generated/veloqrs.hpp.partial-${process.pid}`);
        write(partial, '// half written\n');

        const child = spawn('node', [builder, 'ios', '--sources-only'], {
          env,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const exited = new Promise<number | null>((done) => child.on('exit', done));
        const blocked = await new Promise<boolean>((done) => {
          child.stdout.on('data', (chunk: Buffer) => {
            if (chunk.toString().includes('Waiting for another build')) done(true);
          });
          exited.then(() => done(false));
        });

        expect(blocked).toBe(true);
        expect(existsSync(partial)).toBe(true);

        rmSync(partial);
        rmSync(lock, { recursive: true, force: true });

        expect(await exited).toBe(0);
        expect(readFileSync(join(moduleDir, 'ios/cpp/generated/veloqrs.hpp'), 'utf8')).toBe(
          '// bindings header\n'
        );
      }
    );

    vaultIt('takes over a lock its holder left when it died', async () => {
      const builder = installBuilder();
      const dead = spawnSync('node', ['-e', 'process.stdout.write(String(process.pid))'], {
        encoding: 'utf8',
      });
      const lock = join(moduleDir, 'build/rust/ios/release-iphonesimulator-arm64.lock');
      write(join(lock, 'pid'), dead.stdout);

      const code = await runPhase(builder, join(root, 'out'));

      expect(code).toBe(0);
      expect(existsSync(lock)).toBe(false);
      expect(existsSync(join(root, 'out/libveloqrs_ffi.a'))).toBe(true);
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

    vaultIt(
      'reads a feature list from comma or space separated text, sorted and without blanks',
      () => {
        expect(parseFeatures(undefined)).toEqual([]);
        expect(parseFeatures(' ')).toEqual([]);
        expect(parseFeatures('lock-trace, alpha,,alpha')).toEqual(['alpha', 'lock-trace']);
      }
    );

    vaultIt('is unchanged when nothing the crate compiles has changed', () => {
      const first = hashRustInputsRustInputs(rustDir);
      writeRustInputs('engine/README.md', 'notes');
      writeRustInputs('engine/target/release/libengine.so', 'built');
      writeRustInputs('engine/tests/fixtures/corpus.txt', 'not embedded');
      expect(hashRustInputsRustInputs(rustDir)).toBe(first);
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

    vaultIt('takes in a resource once a source starts embedding it', () => {
      writeRustInputs('engine/migrations/002_index.sql', 'CREATE INDEX a ON b (c);');
      const unreferenced = hashRustInputsRustInputs(rustDir);
      writeRustInputs('engine/migrations/002_index.sql', 'CREATE INDEX a ON b (d);');
      expect(hashRustInputsRustInputs(rustDir)).toBe(unreferenced);

      writeRustInputs(
        'engine/src/lib.rs',
        `${LIB}pub const NEXT: &str = include_str!("../migrations/002_index.sql");\n`
      );
      const referenced = hashRustInputsRustInputs(rustDir);
      writeRustInputs('engine/migrations/002_index.sql', 'CREATE INDEX a ON b (e);');
      expect(hashRustInputsRustInputs(rustDir)).not.toBe(referenced);
      expect(rustInputFiles(rustDir)).toContain(join(rustDir, 'engine/migrations/002_index.sql'));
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

    vaultIt('refuses an embedded resource that has been deleted, naming it and its reader', () => {
      rmSync(join(rustDir, 'engine/migrations/001_init.sql'));
      expect(() => hashRustInputsRustInputs(rustDir)).toThrow(
        /engine\/src\/lib\.rs:3 embeds \.\.\/migrations\/001_init\.sql, which does not exist/
      );
    });

    vaultIt('refuses an include whose path is not a literal it can resolve', () => {
      writeRustInputs(
        'engine/src/lib.rs',
        `${LIB}pub const X: &str = include_str!(concat!(env!("OUT_DIR"), "/x.sql"));\n`
      );
      expect(() => hashRustInputsRustInputs(rustDir)).toThrow(
        /engine\/src\/lib\.rs:5 .*literal path/
      );
    });

    vaultIt('refuses a build script, whose inputs cannot be read from its source', () => {
      writeRustInputs('engine/build.rs', 'fn main() {}\n');
      expect(() => hashRustInputsRustInputs(rustDir)).toThrow(/engine\/build\.rs/);
    });

    it('leaves out the unsealer crate, which the library never builds', () => {
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('veloq-unseal/Cargo.toml', '[package]\nname = "veloq-unseal"\n');
      writeRustInputs('veloq-unseal/build.rs', 'fn main() {}\n');
      writeRustInputs('veloq-unseal/src/main.rs', 'fn main() {}\n');
      expect(hashRustInputsRustInputs(rustDir)).toBe(before);
    });

    it('leaves out the command line crate, which only the library tests build', () => {
      const before = hashRustInputsRustInputs(rustDir);
      writeRustInputs('veloq-cli/Cargo.toml', '[package]\nname = "veloq-cli"\n');
      writeRustInputs('veloq-cli/build.rs', 'fn main() {}\n');
      writeRustInputs('veloq-cli/src/main.rs', 'fn main() {}\n');
      expect(hashRustInputsRustInputs(rustDir)).toBe(before);
    });
  });

  describe('the CI Rust library caches', () => {
    const caches = ['build', 'build-android', 'build-ios', 'e2e', 'e2e-gate'].flatMap((name) => {
      const workflow = yaml.load(
        readFileSync(join(ROOT, `.github/workflows/${name}.yml`), 'utf8')
      ) as Workflow;
      return Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) =>
        steps
          .filter(
            (step) =>
              step.uses?.startsWith('actions/cache/restore') &&
              /modules\/veloqrs\/build\/rust\//.test(step.with?.path ?? '')
          )
          .map((step) => ({ label: `${name} ${job}`, step, steps }))
      );
    });

    vaultIt('finds every Rust library cache', () => {
      expect(caches.map(({ label }) => label)).toEqual(['build-android build', 'build-ios build']);
    });

    // Runs the step that names the key in a copy of the script and a fixture tree,
    // so the key is the shared hash rather than a second list of file kinds.
    vaultIt.each(caches.map((cache) => [cache.label, cache]))(
      '%s keys on the Rust input hash',
      (_, cache) => {
        const match = /steps\.([\w-]+)\.outputs\.([\w-]+)/.exec(cache.step.with?.key ?? '');
        expect(match).not.toBeNull();
        const [, id, output] = match!;
        const keyStep = cache.steps.find((step) => step.id === id);
        expect(keyStep?.run).toBeDefined();
        expect(cache.steps.indexOf(keyStep!)).toBeLessThan(cache.steps.indexOf(cache.step));

        const repo = mkdtempSync(join(tmpdir(), 'rust-inputs-ci-'));
        const fixture = join(repo, 'modules/veloqrs/rust');
        cpSync(rustDir, fixture, { recursive: true });
        mkdirSync(join(repo, 'modules/veloqrs/scripts'), { recursive: true });
        cpSync(SCRIPT, join(repo, 'modules/veloqrs/scripts/rust-inputs.js'));

        const run = () => {
          const outputFile = join(repo, `output-${Math.random()}`);
          writeFileSync(outputFile, '');
          const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', keyStep!.run!], {
            cwd: repo,
            encoding: 'utf8',
            env: { ...process.env, GITHUB_OUTPUT: outputFile },
          });
          const line = readFileSync(outputFile, 'utf8')
            .split('\n')
            .find((entry) => entry.startsWith(`${output}=`));
          return { status: result.status, value: line?.slice(output.length + 1) };
        };

        const before = run();
        expect(before).toEqual({ status: 0, value: hashRustInputsRustInputs(fixture) });
        writeFileSync(join(fixture, 'engine/migrations/001_init.sql'), 'SELECT 2;');
        const after = run();
        expect(after.status).toBe(0);
        expect(after.value).not.toBe(before.value);
        rmSync(join(fixture, 'engine/migrations/001_init.sql'));
        expect(run().status).not.toBe(0);
      }
    );

    // The Android library takes nothing from the runner image: CI deletes the
    // image's NDK, Gradle installs the pinned one, and the builder's manifest
    // rebuilds a restored library whose NDK revision disagrees. The packaged app
    // does take the image's SDK pieces, so its key keeps the image.
    describe('across a runner image update', () => {
      const steps = caches.find(({ label }) => label === 'build-android build')!.steps;
      const rustCache = steps.find((step) => step.name === 'Restore Rust Android libraries')!;
      const appCache = steps.find((step) => step.name === 'Restore built APK/AAB')!;
      const native = steps.find((step) => step.id === 'native')!;

      // Runs the step with every expression fixed, once per image version.
      const outputs = (image: string) => {
        const outputFile = join(mkdtempSync(join(tmpdir(), 'native-inputs-')), 'output');
        writeFileSync(outputFile, '');
        const result = spawnSync(
          'bash',
          ['-e', '-o', 'pipefail', '-c', native.run!.replace(/\$\{\{[^}]*\}\}/g, 'fixed')],
          {
            encoding: 'utf8',
            env: { ...process.env, GITHUB_OUTPUT: outputFile, ImageVersion: image },
          }
        );
        expect(result.status).toBe(0);
        return Object.fromEntries(
          readFileSync(outputFile, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => line.split(/=(.*)/s, 2))
        );
      };
      const before = outputs('20261004.327.1');
      const after = outputs('20261012.334.1');
      const named = (key: string | undefined) =>
        [...(key ?? '').matchAll(/steps\.native\.outputs\.([\w-]+)/g)].map(([, name]) => name);

      vaultIt('restores the Rust library on the same key', () => {
        const names = named(rustCache.with?.key);
        expect(names).not.toEqual([]);
        for (const name of names) expect(after[name]).toBe(before[name]);
      });

      vaultIt('builds the app again', () => {
        const names = named(appCache.with?.key);
        expect(names.some((name) => after[name] !== before[name])).toBe(true);
      });
    });

    vaultIt(
      'names every bundled floor tile in the real crate, so a tile change moves the hash',
      () => {
        const realRust = join(ROOT, 'modules/veloqrs/rust');
        const floor = join(realRust, 'veloqrs/floor');
        const files = rustInputFiles(realRust);
        const tiles = [
          'openmaptiles/0/0/0.pbf',
          'openmaptiles/1/0/0.pbf',
          'openmaptiles/1/0/1.pbf',
          'openmaptiles/1/1/0.pbf',
          'openmaptiles/1/1/1.pbf',
          'ne2_shaded/0/0/0.png',
          'ne2_shaded/1/0/0.png',
          'ne2_shaded/1/0/1.png',
          'ne2_shaded/1/1/0.png',
          'ne2_shaded/1/1/1.png',
        ].map((t) => join(floor, t));
        expect(files).toEqual(expect.arrayContaining(tiles));
      }
    );
  });
});
