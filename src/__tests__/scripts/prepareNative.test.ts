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

    it.each(['prod', 'release'])('refuses APP_VARIANT=%s before generating anything', (variant) => {
      write('android/app/build.gradle', devGradle);
      const { result, calls } = prepare('android', variant);
      expect(result.status).toBe(2);
      expect(calls).toEqual([]);
      expect(result.stderr).toContain(`APP_VARIANT=${variant} names no identity`);
      expect(read('android/app/build.gradle')).toBe(devGradle);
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
  describe('Android identity and compile mode are separate arguments', () => {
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

  describe('Android builds carry the identity they were asked for', () => {
    it('keeps the release signing files across the regeneration', () => {
      const { result, kept } = run(PRODUCTION, { tree: 'com.veloq.app.dev' });
      expect(result.status).toBe(0);
      expect(kept).toEqual(SIGNING);
    });
  });
});
