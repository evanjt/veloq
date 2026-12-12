import { spawn, ChildProcess, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const projectRoot = path.join(__dirname, '../../..');

const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Fixture {
  cwd: string;
  env: NodeJS.ProcessEnv;
  log: string;
  lock: string;
}

function fixture(): Fixture {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-recipe-'));
  const bin = path.join(cwd, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(cwd, 'android'));
  fs.symlinkSync(path.join(projectRoot, 'scripts'), path.join(cwd, 'scripts'));
  const log = path.join(cwd, 'writers.log');
  const spy = (name: string, body: string) => {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  };
  spy(
    'node',
    `case "$*" in *check-native-tree*) exit 0;; *app-identity*) exec "${process.execPath}" "$@";; esac\necho "node $*" >> "${log}"\ncase "$*" in *bundle-android*) exit 23;; esac`
  );
  spy('npx', `echo "npx $*" >> "${log}"`);
  // No handset answers, so a device build compiles for the fallback ABI.
  spy('adb', 'exit 1');
  spy(
    'npm',
    `if [ "$2" = "bundle:android" ]; then exec sh -c '${packageJson.scripts['bundle:android']}'; fi\nexit 0`
  );
  fs.writeFileSync(
    path.join(cwd, 'android/gradlew'),
    `#!/bin/sh\necho "gradlew $*" >> "${log}"\nexit 23\n`,
    {
      mode: 0o755,
    }
  );
  const lock = path.join(cwd, 'build.lock');
  return {
    cwd,
    log,
    lock,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      ANDROID_SERIAL: 'emulator-5554',
      VELOQ_ANDROID_BUILD_LOCK: lock,
    },
  };
}

function hold(lock: string): ChildProcess {
  return spawn('flock', [lock, 'sh', '-c', 'echo held; cat'], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
}

async function held(lock: string): Promise<ChildProcess> {
  const holder = hold(lock);
  await new Promise<void>((resolve) => holder.stdout!.once('data', () => resolve()));
  return holder;
}

function writers(log: string): string[] {
  // Stopping the tree's Gradle daemon after the build writes nothing.
  return fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .filter((line) => !line.startsWith('gradlew --stop'))
    : [];
}

async function runWhileHeld(script: string) {
  const f = fixture();
  const holder = await held(f.lock);
  const recipe = spawn('sh', ['-c', packageJson.scripts[script]], {
    cwd: f.cwd,
    env: f.env,
    stdio: 'ignore',
  });
  const done = new Promise<number | null>((resolve) => recipe.on('close', resolve));
  await sleep(700);
  const whileHeld = writers(f.log);
  holder.stdin!.end();
  const status = await Promise.race([
    done,
    sleep(15000).then(() => {
      recipe.kill();
      return 'deadlock' as const;
    }),
  ]);
  return { whileHeld, afterRelease: writers(f.log), status };
}

const root = path.join(__dirname, '../../..');

let tree: string;

const PBX = [
  '\\t\\tT1 = {',
  '\\t\\t\\tisa = PBXNativeTarget;',
  '\\t\\t\\tbuildConfigurationList = L1;',
  '\\t\\t\\tproductType = "com.apple.product-type.application";',
  '\\t\\t};',
  '\\t\\tL1 = {',
  '\\t\\t\\tisa = XCConfigurationList;',
  '\\t\\t\\tbuildConfigurations = (C1,);',
  '\\t\\t};',
  '\\t\\tC1 = {',
  '\\t\\t\\tisa = XCBuildConfiguration;',
  '\\t\\t\\tPRODUCT_BUNDLE_IDENTIFIER = %s;',
  '\\t\\t};',
  '',
].join('\\n');

function write(file: string, contents: string) {
  fs.mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
  fs.writeFileSync(path.join(tree, file), contents);
}

const read = (file: string) =>
  fs.existsSync(path.join(tree, file)) ? fs.readFileSync(path.join(tree, file), 'utf8') : null;

function prepare(platform: string, variant?: string, extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${path.join(tree, 'bin')}:${process.env.PATH}`,
    ...extra,
  };
  delete env.APP_VARIANT;
  delete env.CI;
  if (variant !== undefined) env.APP_VARIANT = variant;
  const result = spawnSync(
    process.execPath,
    ['scripts/prepare-native.mjs', '--platform', platform],
    { cwd: tree, encoding: 'utf8', env }
  );
  const calls = read('calls')?.trim().split('\n') ?? [];
  return { result, calls };
}

const devGradle = "applicationId 'com.veloq.app.dev'\n";

const SIGNING = {
  'android/keystore.properties': 'storeFile=release.keystore\n',
  'android/app/release.keystore': 'orchard-key',
};

function signing() {
  for (const [file, contents] of Object.entries(SIGNING)) write(file, contents);
}

const kept = () => Object.fromEntries(Object.keys(SIGNING).map((file) => [file, read(file)]));

function generated(platform = 'android', variant?: string) {
  const { result } = prepare(platform, variant);
  expect(result.status).toBe(0);
  fs.rmSync(path.join(tree, 'calls'));
}

const GENERATE_ANDROID = 'npx expo prebuild --platform android --clean --no-install CI=1';

function executable(file: string, source: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source, { mode: 0o755 });
}

const GRADLEW =
  '#!/bin/sh\n[ "$VELOQ_ANDROID_BUILD_LOCK_HELD" = 1 ] || exit 42\n[ -z "${VELOQ_DEVICE_LOCK_HELD:-}" ] || exit 43\necho "gradlew $* APP_VARIANT=${APP_VARIANT:-}" >> "$TEST_LOG"\n[ "$1" != --stop ] || exit 0\necho "gradlew rust profile ${VELOQRS_RUST_PROFILE:-unset}" >> "$TEST_LOG"\n[ "${TEST_FAIL_BUILD:-}" != 1 ]\n';

function gradle(appId: string) {
  return `android {\n    namespace '${appId}'\n    defaultConfig {\n        applicationId '${appId}'\n    }\n}\n`;
}

interface Options {
  serial?: string;
  failBuild?: boolean;
  /** What the handset answers for its primary ABI, empty for no answer. */
  abi?: string;
  /** The package the generated project builds, or null for no project at all. */
  tree?: string | null;
  /** The Rust profile the caller exported, if any. */
  rustProfile?: string;
}

interface FixtureRunAndroid {
  dir: string;
  bin: string;
  log: string;
}

function recordGeneration(dir: string, appId: string) {
  const source =
    "import { writeFileSync } from 'node:fs';" +
    "import { RECORD, configurationHash } from './scripts/prepare-native.mjs';" +
    'const [appId] = process.argv.slice(1);' +
    "const record = { appId, configuration: configurationHash('.', 'android') };" +
    'writeFileSync(`android/${RECORD}`, JSON.stringify(record));';
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source, appId], {
    cwd: dir,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr);
}

function fixtureRunAndroid(tree: string | null): FixtureRunAndroid {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'android-run-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dir, 'scripts/lib'), { recursive: true });
  for (const name of [
    'run-android.sh',
    'android-gradle.sh',
    'install-and-launch-android.sh',
    'with-android-build-lock.sh',
    'with-device-lock.sh',
    'device-lock-path.sh',
    'device-lock-handset.sh',
    'prepare-native.mjs',
    'lib/app-identity.js',
    'android-device-abi.sh',
  ]) {
    const target = path.join(dir, 'scripts', name);
    fs.copyFileSync(path.join(root, 'scripts', name), target);
    fs.chmodSync(target, 0o755);
  }
  if (tree !== null) {
    executable(path.join(dir, 'android/app/build.gradle'), gradle(tree));
    for (const [file, contents] of Object.entries(SIGNING)) {
      fs.writeFileSync(path.join(dir, file), contents);
    }
    recordGeneration(dir, tree);
  }
  executable(
    path.join(dir, 'scripts/install-apk.sh'),
    '#!/bin/sh\n[ "$VELOQ_DEVICE_LOCK_HELD" = 1 ] || exit 41\necho "install-apk $*" >> "$TEST_LOG"\nadb install -r "android/app/build/outputs/apk/$1/app-$1.apk"\n'
  );
  executable(path.join(dir, 'android/gradlew'), GRADLEW);
  executable(path.join(dir, 'gradlew.template'), GRADLEW);
  // The identity scripts run for real, every other node script is a spy.
  executable(
    path.join(bin, 'node'),
    `#!/bin/sh\ncase "$1" in scripts/prepare-native.mjs|scripts/lib/app-identity.js) exec "${process.execPath}" "$@";; esac\necho "node $*" >> "$TEST_LOG"\n`
  );
  executable(path.join(bin, 'npm'), '#!/bin/sh\necho "npm $*" >> "$TEST_LOG"\n');
  // A generation with --clean replaces android/ whole with the identity the build selects.
  executable(
    path.join(bin, 'npx'),
    '#!/bin/sh\necho "npx $*" >> "$TEST_LOG"\n' +
      '[ "$1 $2" = "expo prebuild" ] || exit 0\n' +
      '[ "$CI" = 1 ] || exit 48\n' +
      'case "$APP_VARIANT" in production) id=com.veloq.app ;; *) id=com.veloq.app.dev ;; esac\n' +
      'echo "generated $id" >> "$TEST_LOG"\n' +
      'rm -rf android && mkdir -p android/app\n' +
      `printf "android {\\n    defaultConfig {\\n        applicationId '%s'\\n    }\\n}\\n" "$id" > android/app/build.gradle\n` +
      'cp gradlew.template android/gradlew\n'
  );
  executable(
    path.join(bin, 'adb'),
    '#!/bin/sh\n' +
      'if [ "$1" = devices ]; then printf "List of devices attached\\n"; [ "${TEST_NO_DEVICE:-}" = 1 ] || printf "emulator-5554\\tdevice\\n"; exit 0; fi\n' +
      // The ABI query is read-only and answered before any lock is taken.
      'if [ "$*" = "shell getprop ro.product.cpu.abi" ]; then echo "adb $* serial=$ANDROID_SERIAL" >> "$TEST_LOG"; [ -z "${VELOQ_ANDROID_BUILD_LOCK_HELD:-}" ] || exit 45; printf "%s\\r\\n" "${TEST_ABI:-}"; exit 0; fi\n' +
      '[ "$ANDROID_SERIAL" = emulator-5554 ] || exit 44\n' +
      '[ -z "${VELOQ_ANDROID_BUILD_LOCK_HELD:-}" ] || exit 45\n' +
      '[ "$VELOQ_DEVICE_LOCK_HELD" = 1 ] || exit 46\n' +
      'flock -n "$VELOQ_ANDROID_BUILD_LOCK" true || exit 47\n' +
      'echo "adb $*" >> "$TEST_LOG"\n'
  );
  return { dir, bin, log: path.join(dir, 'calls') };
}

function invoke(
  f: FixtureRunAndroid,
  args: string[],
  {
    serial = 'emulator-5554',
    failBuild = false,
    abi = 'arm64-v8a',
    rustProfile,
  }: Omit<Options, 'tree'> = {}
) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.VELOQRS_RUST_PROFILE;
  if (rustProfile !== undefined) env.VELOQRS_RUST_PROFILE = rustProfile;
  // No allowlist from the machine running the suite, so only the emulator is a test handset.
  delete env.VELOQ_TEST_HANDSETS;
  delete env.VELOQ_ALLOW_HANDSET;
  const result = spawnSync(path.join(f.dir, 'scripts/run-android.sh'), args, {
    cwd: f.dir,
    encoding: 'utf8',
    env: {
      ...env,
      XDG_CONFIG_HOME: f.dir,
      PATH: `${f.bin}:${process.env.PATH}`,
      ANDROID_SERIAL: serial,
      // The caller's own selection, which the arguments override.
      APP_VARIANT: args[0] === 'production' ? 'dev' : 'production',
      VELOQ_ANDROID_BUILD_LOCK: path.join(f.dir, 'build.lock'),
      VELOQ_DEVICE_LOCK: path.join(f.dir, 'device.lock'),
      TEST_LOG: f.log,
      TEST_NO_DEVICE: serial ? '0' : '1',
      TEST_FAIL_BUILD: failBuild ? '1' : '0',
      TEST_ABI: abi,
    },
  });
  const calls = fs.existsSync(f.log) ? fs.readFileSync(f.log, 'utf8').trim().split('\n') : [];
  fs.rmSync(f.log, { force: true });
  const built = fs.existsSync(path.join(f.dir, 'android/app/build.gradle'))
    ? fs.readFileSync(path.join(f.dir, 'android/app/build.gradle'), 'utf8')
    : '';
  return { result, calls, built };
}

function run(args: string[], { tree = 'com.veloq.app.dev', ...options }: Options = {}) {
  const f = fixtureRunAndroid(tree);
  const outcome = invoke(f, args, options);
  const kept = Object.fromEntries(
    Object.keys(SIGNING).map((file) => {
      const full = path.join(f.dir, file);
      return [file, fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null];
    })
  );
  fs.rmSync(f.dir, { recursive: true, force: true });
  return { ...outcome, kept };
}

const DEV_METRO = ['dev', 'metro'];

const DEV_STANDALONE = ['dev', 'standalone'];

const PRODUCTION = ['production', 'standalone'];

const assembles = (calls: string[]) => calls.filter((call) => call.startsWith('gradlew assemble'));

const rustProfiles = (calls: string[]) =>
  calls.filter((call) => call.startsWith('gradlew rust profile '));

const at = (calls: string[], prefix: string) => calls.findIndex((call) => call.startsWith(prefix));

describe('androidBuildLockRecipes', () => {
  /**
   * Scenario: another session's Android build holds the build lock while this
   * one runs an npm recipe that writes the bundle, the native library or the APK.
   *
   * Expected behaviour: no artifact writer starts until the holder releases the
   * lock, each then runs once, the recipe keeps its exit status, and the debug
   * recipe, which bundles inside its own lock, does not wait on itself.
   */

  /**
   * A working directory whose `node`, `npx`, `npm` and `gradlew` are spies that
   * log their arguments, except the identity reader, which runs for real since it
   * writes nothing. `npm run bundle:android` re-enters the real recipe, so
   * the nested lock path is the one under test. The spy for the exporter exits
   * with a sentinel status.
   */

  describe('Android artifact recipes wait for the build lock', () => {
    it.each([
      [
        'android',
        23,
        [
          'node scripts/prepare-native.mjs --platform android',
          'node scripts/check-toolchain.mjs --platform android --print-java-home',
          'node scripts/sync-android-widgets.mjs',
          'node scripts/bundle-android.mjs',
        ],
      ],
      [
        'android:standalone',
        23,
        [
          'node scripts/prepare-native.mjs --platform android',
          'node scripts/check-toolchain.mjs --platform android --print-java-home',
          'node scripts/sync-android-widgets.mjs',
          'node scripts/build-record.js snapshot android release',
          'gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a ' +
            '-Pandroid.enableMinifyInReleaseBuilds=false ' +
            '-Pandroid.enableShrinkResourcesInReleaseBuilds=false ' +
            '-Pandroid.enablePngCrunchInReleaseBuilds=false',
        ],
      ],
      [
        'android:prod',
        23,
        [
          'node scripts/prepare-native.mjs --platform android',
          'node scripts/check-toolchain.mjs --platform android --print-java-home',
          'node scripts/sync-android-widgets.mjs',
          'node scripts/build-record.js snapshot android release',
          'gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a',
        ],
      ],
      ['bundle:android', 23, ['node scripts/bundle-android.mjs']],
      [
        'android:debug',
        23,
        [
          'node scripts/prepare-native.mjs --platform android',
          'node scripts/check-toolchain.mjs --platform android --print-java-home',
          'node scripts/sync-android-widgets.mjs',
          'node scripts/bundle-android.mjs',
        ],
      ],
    ])(
      '%s starts no writer while the lock is held',
      async (script, status, expected) => {
        const run = await runWhileHeld(script);
        expect(run.whileHeld).toEqual([]);
        expect(run.afterRelease).toEqual(expected);
        expect(run.status).toBe(status);
      },
      30000
    );
  });

  describe('The debug recipe compiles the engine with the local Rust profile', () => {
    async function debugBuildProfile(
      callerProfile?: string,
      callerEnv: Record<string, string> = {}
    ) {
      const f = fixture();
      try {
        fs.writeFileSync(
          path.join(f.cwd, 'bin/node'),
          `#!/bin/sh\ncase "$*" in *app-identity*) exec "${process.execPath}" "$@";; esac\nexit 0\n`,
          { mode: 0o755 }
        );
        fs.writeFileSync(
          path.join(f.cwd, 'android/gradlew'),
          `#!/bin/sh\necho "gradlew $* \${VELOQRS_RUST_PROFILE:-unset}" >> "${f.log}"\n`,
          { mode: 0o755 }
        );
        const env = { ...f.env };
        delete env.VELOQRS_RUST_PROFILE;
        if (callerProfile !== undefined) env.VELOQRS_RUST_PROFILE = callerProfile;
        Object.assign(env, callerEnv);
        const recipe = spawn('sh', ['-c', packageJson.scripts['android:debug']], {
          cwd: f.cwd,
          env,
          stdio: 'ignore',
        });
        const status = await new Promise<number | null>((resolve) => recipe.on('close', resolve));
        return { status, calls: writers(f.log) };
      } finally {
        fs.rmSync(f.cwd, { recursive: true, force: true });
      }
    }

    it('selects release-dev when the caller selects nothing', async () => {
      const { status, calls } = await debugBuildProfile();
      expect(status).toBe(0);
      expect(calls).toEqual([
        'gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a release-dev',
      ]);
    }, 30000);

    it('keeps the profile the caller exported', async () => {
      const { status, calls } = await debugBuildProfile('release');
      expect(status).toBe(0);
      expect(calls).toEqual(['gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a release']);
    }, 30000);

    it('builds for the ABI the caller chose, where the handset cannot be asked', async () => {
      const { status, calls } = await debugBuildProfile(undefined, { VELOQ_BUILD_ABI: 'x86_64' });
      expect(status).toBe(0);
      expect(calls).toEqual([
        'gradlew assembleDebug -PreactNativeArchitectures=x86_64 release-dev',
      ]);
    }, 30000);
  });
});

describe('prepareNative', () => {
  /**
   * Scenario: the generated native projects are untracked, so the identity one
   * builds is whatever was selected when it was last generated, and a build
   * compiles that tree as it stands.
   *
   * Expected behaviour: a project that builds the other identity, or none, is
   * regenerated from clean before the build and keeps its release signing files;
   * so is one generated from other native configuration (app config, plugins,
   * the plugin packages and the sources they copy), or with no record of what it
   * was generated from. A project generated from the current configuration for
   * the selected identity is left alone. An APP_VARIANT that names no identity is
   * refused before anything is generated.
   */

  // One application target whose single configuration carries the identifier.

  beforeEach(() => {
    tree = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-native-'));
    fs.mkdirSync(path.join(tree, 'scripts/lib'), { recursive: true });
    fs.mkdirSync(path.join(tree, 'bin'));
    for (const name of ['prepare-native.mjs', 'lib/app-identity.js']) {
      fs.copyFileSync(path.join(root, 'scripts', name), path.join(tree, 'scripts', name));
    }
    // The generator stub replaces the platform directory with an empty project
    // for the selected identity, or fails when asked to.
    fs.writeFileSync(
      path.join(tree, 'bin/npx'),
      '#!/bin/sh\n' +
        'echo "npx $* CI=$CI" >> calls\n' +
        '[ "${TEST_FAIL_GENERATE:-}" = 1 ] && { rm -rf "$4"; exit 9; }\n' +
        'case "$APP_VARIANT" in production) id=com.veloq.app ;; *) id=com.veloq.app.dev ;; esac\n' +
        'rm -rf "$4"\n' +
        'if [ "$4" = ios ]; then\n' +
        '  mkdir -p ios/Orchard.xcodeproj\n' +
        `  printf '${PBX}' "$id" > ios/Orchard.xcodeproj/project.pbxproj\n` +
        'else\n' +
        '  mkdir -p "$4/app" && echo "applicationId \'$id\'" > "$4/app/build.gradle"\n' +
        'fi\n',
      { mode: 0o755 }
    );
  });

  afterEach(() => {
    fs.rmSync(tree, { recursive: true, force: true });
  });

  /** Generate a project for the selected identity, then forget the call. */

  describe('prepare-native', () => {
    it('regenerates a Dev Android project for a production build and keeps the signing files', () => {
      write('android/app/build.gradle', devGradle);
      signing();
      const { result, calls } = prepare('android', 'production');
      expect(result.status).toBe(0);
      expect(calls).toEqual(['npx expo prebuild --platform android --clean --no-install CI=1']);
      expect(result.stderr).toContain('builds com.veloq.app.dev, regenerating it for Veloq');
      expect(kept()).toEqual(SIGNING);
      expect(fs.existsSync(path.join(tree, '.native-keep'))).toBe(false);
    });

    vaultIt(
      'leaves a project generated from the current configuration for the selected identity alone',
      () => {
        write('app.json', '{"expo":{"plugins":["./src/plugins/with-orchard"]}}\n');
        write('src/plugins/with-orchard.js', 'module.exports = (config) => config;\n');
        generated();
        signing();
        const gradle = read('android/app/build.gradle');
        const { result, calls } = prepare('android');
        expect(result.status).toBe(0);
        expect(calls).toEqual([]);
        expect(result.stderr).toBe('');
        expect(read('android/app/build.gradle')).toBe(gradle);
      }
    );

    vaultIt(
      'regenerates a project of the selected identity when a config plugin changed since',
      () => {
        write('src/plugins/with-orchard.js', 'module.exports = (config) => config;\n');
        generated();
        signing();
        write(
          'src/plugins/with-orchard.js',
          'module.exports = (config) => ({ ...config, signed: 1 });\n'
        );
        const { result, calls } = prepare('android');
        expect(result.status).toBe(0);
        expect(calls).toEqual([GENERATE_ANDROID]);
        expect(result.stderr).toContain('native configuration changed since it was generated');
        expect(kept()).toEqual(SIGNING);
      }
    );

    vaultIt.each([
      ['the app config', 'app.json', '{"expo":{"name":"Orchard","version":"2.0.0"}}\n'],
      ['the identity module', 'scripts/lib/app-identity.js', null],
      [
        'a plugin package version',
        'node_modules/expo-orchard/package.json',
        '{"version":"2.0.0"}\n',
      ],
      ['an asset the config names', 'src/assets/orchard.png', 'larger'],
    ])('regenerates when %s changed since', (_what, file, contents) => {
      write(
        'app.json',
        '{"expo":{"name":"Orchard","icon":"./src/assets/orchard.png","plugins":[["expo-orchard",{}]]}}\n'
      );
      write('node_modules/expo-orchard/package.json', '{"version":"1.0.0"}\n');
      write('src/assets/orchard.png', 'small');
      generated();
      write(file, contents ?? `${read(file)}// edited\n`);
      const { result, calls } = prepare('android');
      expect(result.status).toBe(0);
      expect(calls).toEqual([GENERATE_ANDROID]);
    });

    it('copies a changed services file into the project rather than generating it again', () => {
      write('app.json', '{"expo":{"android":{"googleServicesFile":"./google-services.json"}}}\n');
      write('google-services.json', '{"project_info":{"project_id":"placeholder"}}');
      generated();
      write('google-services.json', '{"project_info":{"project_id":"orchard"}}');
      const { result, calls } = prepare('android');
      expect(result.status).toBe(0);
      expect(calls).toEqual([]);
      expect(read('android/app/google-services.json')).toBe(
        '{"project_info":{"project_id":"orchard"}}'
      );
    });

    vaultIt('generates again when the services file appears, since generation wires it in', () => {
      write('app.json', '{"expo":{"android":{"googleServicesFile":"./google-services.json"}}}\n');
      generated();
      write('google-services.json', '{"project_info":{"project_id":"orchard"}}');
      expect(prepare('android').calls).toEqual([GENERATE_ANDROID]);
    });

    vaultIt('regenerates iOS when a source its extensions copy changed, and Android not', () => {
      write('push/ios/Orchard/Service.swift', 'let a = 1\n');
      generated('ios');
      generated('android');
      write('push/ios/Orchard/Service.swift', 'let a = 2\n');
      expect(prepare('android').calls).toEqual([]);
      expect(prepare('ios').calls).toEqual(['npx expo prebuild --platform ios --clean CI=1']);
    });

    vaultIt('regenerates iOS when the share controller its extension copies changed', () => {
      write('share/ios/ShareIntoViewController.swift', 'let a = 1\n');
      generated('ios');
      generated('android');
      write('share/ios/ShareIntoViewController.swift', 'let a = 2\n');
      expect(prepare('android').calls).toEqual([]);
      expect(prepare('ios').calls).toEqual(['npx expo prebuild --platform ios --clean CI=1']);
    });

    vaultIt(
      'regenerates a project of the selected identity with no record of what generated it, once',
      () => {
        write('android/app/build.gradle', devGradle);
        signing();
        const first = prepare('android');
        expect(first.result.status).toBe(0);
        expect(first.calls).toEqual([GENERATE_ANDROID]);
        expect(first.result.stderr).toContain(
          'no record of the configuration it was generated from'
        );
        expect(kept()).toEqual(SIGNING);
        fs.rmSync(path.join(tree, 'calls'));
        expect(prepare('android').calls).toEqual([]);
      }
    );

    vaultIt(
      'keeps no record of a generation that failed, so the next build generates again',
      () => {
        generated();
        write('src/plugins/with-orchard.js', 'module.exports = (config) => config;\n');
        expect(prepare('android', undefined, { TEST_FAIL_GENERATE: '1' }).result.status).toBe(9);
        write('android/app/build.gradle', devGradle);
        const { result, calls } = prepare('android');
        expect(result.status).toBe(0);
        expect(calls).toEqual([GENERATE_ANDROID, GENERATE_ANDROID]);
      }
    );

    vaultIt('generates a missing Android project', () => {
      const { result, calls } = prepare('android', 'dev');
      expect(result.status).toBe(0);
      expect(calls).toEqual(['npx expo prebuild --platform android --clean --no-install CI=1']);
      expect(result.stderr).toContain('no android/ project');
    });

    it.each(['prod', 'release'])('refuses APP_VARIANT=%s before generating anything', (variant) => {
      write('android/app/build.gradle', devGradle);
      const { result, calls } = prepare('android', variant);
      expect(result.status).toBe(2);
      expect(calls).toEqual([]);
      expect(result.stderr).toContain(`APP_VARIANT=${variant} names no identity`);
      expect(read('android/app/build.gradle')).toBe(devGradle);
    });

    vaultIt('refuses an unknown platform', () => {
      const { result, calls } = prepare('windows');
      expect(result.status).toBe(2);
      expect(calls).toEqual([]);
    });

    vaultIt('generates iOS with its Pods installed', () => {
      const { result, calls } = prepare('ios', 'production');
      expect(result.status).toBe(0);
      expect(calls).toEqual(['npx expo prebuild --platform ios --clean CI=1']);
    });

    it('puts the signing files back and fails when generation fails', () => {
      write('android/app/build.gradle', devGradle);
      signing();
      const { result } = prepare('android', 'production', { TEST_FAIL_GENERATE: '1' });
      expect(result.status).toBe(9);
      expect(kept()).toEqual(SIGNING);
    });

    it('restores signing files a killed run left aside, before comparing', () => {
      generated();
      for (const [file, contents] of Object.entries(SIGNING))
        write(`.native-keep/${file}`, contents);
      const { result, calls } = prepare('android');
      expect(result.status).toBe(0);
      expect(calls).toEqual([]);
      expect(kept()).toEqual(SIGNING);
      expect(fs.existsSync(path.join(tree, '.native-keep'))).toBe(false);
    });

    it('never overwrites a signing file with an older one left aside', () => {
      generated();
      signing();
      write('.native-keep/android/keystore.properties', 'storeFile=stale.keystore\n');
      const { result } = prepare('android');
      expect(result.status).toBe(0);
      expect(read('android/keystore.properties')).toBe(SIGNING['android/keystore.properties']);
      expect(read('.native-keep/android/keystore.properties')).toBe('storeFile=stale.keystore\n');
    });

    it('refuses a regeneration while an earlier run left a conflicting file aside', () => {
      write('android/app/build.gradle', devGradle);
      signing();
      write('.native-keep/android/keystore.properties', 'storeFile=stale.keystore\n');
      const { result, calls } = prepare('android', 'production');
      expect(result.status).toBe(2);
      expect(calls).toEqual([]);
      expect(result.stderr).toContain('.native-keep/ still holds signing files');
      expect(kept()).toEqual(SIGNING);
      expect(read('.native-keep/android/keystore.properties')).toBe('storeFile=stale.keystore\n');
    });
  });
});

describe('runAndroid', () => {
  // Stands in for Gradle in the fixture and in every project the generator stub writes.
  // `--stop` is the wrapper's daemon stop after a build: it compiles nothing, so it logs no profile.

  /** Leave the record a generation writes, so the tree reads as generated from the current configuration. */

  /** Run the script in `f` and return the calls it made, clearing the log for the next run. */

  describe('Android build and device locks', () => {
    vaultIt.each([[DEV_METRO], [DEV_STANDALONE], [PRODUCTION]])(
      'releases the build lock before the %j install and launch',
      (args) => {
        const { result, calls } = run(args);
        expect(result.status).toBe(0);
        expect(at(calls, 'gradlew assemble')).toBeGreaterThanOrEqual(0);
        expect(at(calls, 'adb install')).toBeGreaterThan(at(calls, 'gradlew assemble'));
        expect(at(calls, 'adb shell am start')).toBeGreaterThan(at(calls, 'adb install'));
      }
    );

    vaultIt('refuses an unpinned handset before building', () => {
      const { result, calls } = run(DEV_METRO, { serial: '' });
      expect(result.status).not.toBe(0);
      expect(calls).toEqual([]);
    });

    vaultIt('refuses a handset that is not a test handset before building', () => {
      const { result, calls } = run(DEV_METRO, { serial: '192.0.2.40:5555' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('192.0.2.40:5555');
      expect(result.stderr).toContain('VELOQ_ALLOW_HANDSET');
      expect(calls).toEqual([]);
    });

    vaultIt('does not install an APK when the build fails', () => {
      const { result, calls } = run(DEV_METRO, { failBuild: true });
      expect(result.status).not.toBe(0);
      expect(at(calls, 'gradlew assembleDebug')).toBeGreaterThanOrEqual(0);
      expect(at(calls, 'adb install')).toBe(-1);
    });
  });

  describe('Android identity and compile mode are separate arguments', () => {
    vaultIt('builds Dev against Metro: a debug build, the dev client and the bundler', () => {
      const { result, calls } = run(DEV_METRO);
      expect(result.status).toBe(0);
      expect(assembles(calls)).toEqual([
        'gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a APP_VARIANT=dev',
      ]);
      expect(calls).toContain('install-apk debug --identity dev');
      expect(calls).toContain('adb reverse tcp:8081 tcp:8081');
      expect(calls.at(-2)).toBe(
        'adb shell am start -n com.veloq.app.dev/.MainActivity -d veloq://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081'
      );
      expect(calls.at(-1)).toBe('npx expo start --dev-client --localhost');
    });

    vaultIt('builds Dev standalone: a release build with embedded JavaScript and no Metro', () => {
      const { result, calls } = run(DEV_STANDALONE);
      expect(result.status).toBe(0);
      expect(assembles(calls)).toEqual([
        'gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a ' +
          '-Pandroid.enableMinifyInReleaseBuilds=false ' +
          '-Pandroid.enableShrinkResourcesInReleaseBuilds=false ' +
          '-Pandroid.enablePngCrunchInReleaseBuilds=false APP_VARIANT=dev',
      ]);
      expect(calls).toContain('node scripts/build-record.js snapshot android release');
      expect(calls).toContain('node scripts/build-record.js write release');
      expect(calls).toContain('install-apk release --identity dev');
      expect(calls.at(-1)).toBe('adb shell am start -n com.veloq.app.dev/.MainActivity');
      expect(calls.some((call) => call.startsWith('adb reverse'))).toBe(false);
      expect(calls.some((call) => call.includes('expo-development-client'))).toBe(false);
      expect(calls.some((call) => call.startsWith('npx expo start'))).toBe(false);
      expect(calls).not.toContain('npm run bundle:android');
    });

    vaultIt('builds production standalone, the only mode it has', () => {
      for (const args of [PRODUCTION, ['production']]) {
        const { result, calls } = run(args, { tree: 'com.veloq.app' });
        expect(result.status).toBe(0);
        expect(assembles(calls)).toEqual([
          'gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a APP_VARIANT=production',
        ]);
        expect(assembles(calls)[0]).not.toContain('InReleaseBuilds');
        expect(calls).toContain('install-apk release --identity production');
        expect(calls.at(-1)).toBe('adb shell am start -n com.veloq.app/.MainActivity');
      }
    });

    vaultIt.each([[['production', 'metro']], [['dev']], [['debug']], [['release']], [[]]])(
      'refuses %j before building or touching the handset',
      (args) => {
        const { result, calls } = run(args);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain('usage');
        expect(calls).toEqual([]);
      }
    );

    it('moves between Dev and production on one tree, regenerating each time and keeping the data', () => {
      const f = fixtureRunAndroid('com.veloq.app');
      try {
        const sequence = [
          [DEV_METRO, 'com.veloq.app.dev', 'debug', 'dev'],
          [PRODUCTION, 'com.veloq.app', 'release', 'production'],
          [DEV_STANDALONE, 'com.veloq.app.dev', 'release', 'dev'],
        ] as const;
        for (const [args, appId, variant, identity] of sequence) {
          const { result, calls, built } = invoke(f, [...args]);
          expect(result.status).toBe(0);
          expect(at(calls, `generated ${appId}`)).toBeGreaterThanOrEqual(0);
          expect(at(calls, `generated ${appId}`)).toBeLessThan(at(calls, 'gradlew assemble'));
          expect(built).toContain(`applicationId '${appId}'`);
          expect(calls).toContain(`install-apk ${variant} --identity ${identity}`);
          expect(calls).toContain(
            `adb install -r android/app/build/outputs/apk/${variant}/app-${variant}.apk`
          );
          expect(calls.filter((call) => /adb (uninstall|shell pm clear)/.test(call))).toEqual([]);
          expect(at(calls, `adb shell am start -n ${appId}/.MainActivity`)).toBeGreaterThanOrEqual(
            0
          );
        }
      } finally {
        fs.rmSync(f.dir, { recursive: true, force: true });
      }
    });
  });

  describe('Android device builds compile for the handset ABI only', () => {
    vaultIt.each([[DEV_METRO], [DEV_STANDALONE], [PRODUCTION]])(
      'builds %j for the ABI the pinned handset reports',
      (args) => {
        const { result, calls } = run(args, { abi: 'x86_64' });
        expect(result.status).toBe(0);
        expect(calls).toContain('adb shell getprop ro.product.cpu.abi serial=emulator-5554');
        expect(at(calls, 'adb shell getprop')).toBeLessThan(at(calls, 'gradlew assemble'));
        expect(assembles(calls)).toHaveLength(1);
        expect(assembles(calls)[0]).toContain(' -PreactNativeArchitectures=x86_64 ');
      }
    );

    vaultIt.each([[''], ['mips'], ['arm64-v8a,x86']])(
      'builds arm64-v8a when the handset answers %j',
      (abi) => {
        const { result, calls } = run(DEV_METRO, { abi });
        expect(result.status).toBe(0);
        expect(assembles(calls)[0]).toContain(' -PreactNativeArchitectures=arm64-v8a ');
      }
    );
  });

  describe('The Rust profile each Android build compiles the engine with', () => {
    vaultIt('builds the engine for a Metro build with the local profile', () => {
      const { result, calls } = run(DEV_METRO);
      expect(result.status).toBe(0);
      expect(rustProfiles(calls)).toEqual(['gradlew rust profile release-dev']);
    });

    vaultIt('keeps the profile a caller exported for a Metro build', () => {
      const { result, calls } = run(DEV_METRO, { rustProfile: 'release' });
      expect(result.status).toBe(0);
      expect(rustProfiles(calls)).toEqual(['gradlew rust profile release']);
    });

    vaultIt.each([[DEV_STANDALONE], [PRODUCTION]])('selects no local profile for %j', (args) => {
      const { result, calls } = run(args, {
        tree: args[0] === 'production' ? 'com.veloq.app' : 'com.veloq.app.dev',
      });
      expect(result.status).toBe(0);
      expect(rustProfiles(calls)).toEqual(['gradlew rust profile unset']);
    });
  });

  describe('Android builds carry the identity they were asked for', () => {
    const prebuild = 'npx expo prebuild --platform android --clean --no-install';

    vaultIt.each([
      [PRODUCTION, 'com.veloq.app.dev', 'gradlew assembleRelease', "applicationId 'com.veloq.app'"],
      [DEV_METRO, 'com.veloq.app', 'gradlew assembleDebug', "applicationId 'com.veloq.app.dev'"],
      [
        DEV_STANDALONE,
        'com.veloq.app',
        'gradlew assembleRelease',
        "applicationId 'com.veloq.app.dev'",
      ],
    ] as const)(
      'regenerates the project before %j over a tree that builds %s',
      (args, tree, assemble, identity) => {
        const { result, calls, built } = run([...args], { tree });
        expect(result.status).toBe(0);
        expect(calls).toContain(prebuild);
        expect(calls.indexOf(prebuild)).toBeLessThan(at(calls, assemble));
        expect(built).toContain(identity);
        expect(result.stderr).toContain(`builds ${tree}, regenerating`);
      }
    );

    it('keeps the release signing files across the regeneration', () => {
      const { result, kept } = run(PRODUCTION, { tree: 'com.veloq.app.dev' });
      expect(result.status).toBe(0);
      expect(kept).toEqual(SIGNING);
    });

    vaultIt.each([
      [DEV_METRO, 'com.veloq.app.dev'],
      [DEV_STANDALONE, 'com.veloq.app.dev'],
      [PRODUCTION, 'com.veloq.app'],
    ] as const)('builds %j over a tree that already builds %s as it stands', (args, tree) => {
      const { result, calls, kept } = run([...args], { tree });
      expect(result.status).toBe(0);
      expect(calls.some((call) => call.startsWith('npx expo prebuild'))).toBe(false);
      expect(assembles(calls)).toHaveLength(1);
      expect(kept).toEqual(SIGNING);
      expect(result.stderr).not.toContain('prepare-native');
    });

    vaultIt('generates a missing project before building', () => {
      const { result, calls, built } = run(DEV_METRO, { tree: null });
      expect(result.status).toBe(0);
      expect(calls.indexOf(prebuild)).toBeGreaterThanOrEqual(0);
      expect(calls.indexOf(prebuild)).toBeLessThan(at(calls, 'gradlew assembleDebug'));
      expect(built).toContain("applicationId 'com.veloq.app.dev'");
    });
  });

  describe('The debug recipe compiles for the handset ABI only', () => {
    const recipe = (
      JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
        scripts: Record<string, string>;
      }
    ).scripts['android:debug'];

    /** Run the recipe with spies for every tool and return the Gradle calls it made. */
    function debugBuild({ serial, abi }: { serial: string; abi: string }) {
      const f = fixtureRunAndroid('com.veloq.app.dev');
      try {
        executable(path.join(f.bin, 'node'), '#!/bin/sh\necho "node $*" >> "$TEST_LOG"\n');
        executable(
          path.join(f.bin, 'adb'),
          '#!/bin/sh\n' +
            'if [ "$1" = devices ]; then printf "List of devices attached\\n"; [ -z "$TEST_DEVICE" ] || printf "%s\\tdevice\\n" "$TEST_DEVICE"; exit 0; fi\n' +
            '[ "$*" = "shell getprop ro.product.cpu.abi" ] || exit 44\n' +
            '[ "$ANDROID_SERIAL" = "$TEST_DEVICE" ] || exit 1\n' +
            'printf "%s\\r\\n" "$TEST_ABI"\n'
        );
        const env: NodeJS.ProcessEnv = { ...process.env };
        delete env.ANDROID_SERIAL;
        delete env.VELOQ_TEST_HANDSETS;
        delete env.VELOQ_ALLOW_HANDSET;
        const result = spawnSync('sh', ['-c', recipe], {
          cwd: f.dir,
          encoding: 'utf8',
          env: {
            ...env,
            XDG_CONFIG_HOME: f.dir,
            PATH: `${f.bin}:${process.env.PATH}`,
            VELOQ_ANDROID_BUILD_LOCK: path.join(f.dir, 'build.lock'),
            TEST_LOG: f.log,
            TEST_DEVICE: serial,
            TEST_ABI: abi,
          },
        });
        const calls = fs.existsSync(f.log) ? fs.readFileSync(f.log, 'utf8').trim().split('\n') : [];
        return { result, gradle: calls.filter((call) => call.startsWith('gradlew assemble')) };
      } finally {
        fs.rmSync(f.dir, { recursive: true, force: true });
      }
    }

    vaultIt('builds for the ABI the attached emulator reports', () => {
      const { result, gradle } = debugBuild({ serial: 'emulator-5554', abi: 'x86_64' });
      expect(result.status).toBe(0);
      expect(gradle).toEqual([
        'gradlew assembleDebug -PreactNativeArchitectures=x86_64 APP_VARIANT=dev',
      ]);
    });

    vaultIt('builds arm64-v8a when no device answers', () => {
      const { result, gradle } = debugBuild({ serial: '', abi: '' });
      expect(result.status).toBe(0);
      expect(gradle).toEqual([
        'gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a APP_VARIANT=dev',
      ]);
    });

    vaultIt('asks nothing of a handset that is not a test handset and builds arm64-v8a', () => {
      const { result, gradle } = debugBuild({ serial: '192.0.2.40:5555', abi: 'x86' });
      expect(result.status).toBe(0);
      expect(gradle).toEqual([
        'gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a APP_VARIANT=dev',
      ]);
    });
  });
});
