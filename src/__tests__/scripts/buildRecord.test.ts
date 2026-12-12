import fsRunIos, * as fs from 'fs';
import pathRunIos, * as path from 'path';
import {
  APK,
  RELEASE_APK,
  build,
  checkout,
  compiledManifest,
  elf,
  sha256,
  write,
  buildAab,
  build as buildApk,
} from '../__shared__/apkFixture';
import { runGit, gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';
import { execFileSync, spawnSync } from 'child_process';
import osRunIos, * as os from 'os';
import { buildApp } from '../__shared__/iosAppFixture';

const record = require('../../../scripts/lib/build-record.js');

const { parse } = require('../../../scripts/build-record.js');

const { sourceIdentity, buildStamp } = require('../../../scripts/lib/build-stamp.js');

const EXPECT = { applicationId: 'com.veloq.app.dev', profile: 'release', features: [] };

function verify(root: string, expect: Record<string, unknown> = {}) {
  return record.verifyRecord(root, path.join(root, APK), { ...EXPECT, ...expect });
}

const SCRIPT = path.join(__dirname, '../../../scripts/build-record.js');

function withoutAppVariant(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  delete env.APP_VARIANT;
  return env;
}

function identity(...args: string[]): { status: number; output: string } {
  try {
    const output = execFileSync('node', [SCRIPT, 'identity', ...args], {
      encoding: 'utf8',
      env: withoutAppVariant(gitFreeEnv()),
      cwd: os.tmpdir(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function ipaOf(app: string): string {
  const parent = path.dirname(app);
  fs.mkdirSync(path.join(parent, 'Payload'));
  fs.renameSync(app, path.join(parent, 'Payload', path.basename(app)));
  const ipa = path.join(parent, 'Veloq.ipa');
  execFileSync('zip', ['-qr', ipa, 'Payload'], { cwd: parent, env: gitFreeEnv() });
  return ipa;
}

let root: string;

const scratch: string[] = [];

const app = (options: Parameters<typeof buildApp>[1]) => {
  const built = buildApp(root, options);
  scratch.push(path.dirname(built));
  return built;
};

const rootRunIos = pathRunIos.join(__dirname, '../../..');

const preflight = 'scripts/lib/ios-disk-preflight.sh';

function executable(file: string, source: string) {
  fsRunIos.mkdirSync(pathRunIos.dirname(file), { recursive: true });
  fsRunIos.writeFileSync(file, source, { mode: 0o755 });
}

function checkoutRunIos(dir: string) {
  fsRunIos.mkdirSync(pathRunIos.join(dir, 'scripts/lib'), { recursive: true });
  for (const script of ['scripts/run-ios.sh', preflight]) {
    if (!fsRunIos.existsSync(pathRunIos.join(rootRunIos, script))) continue;
    fsRunIos.copyFileSync(pathRunIos.join(rootRunIos, script), pathRunIos.join(dir, script));
    fsRunIos.chmodSync(pathRunIos.join(dir, script), 0o755);
  }
}

const expo = `#!/bin/sh
echo "APP_VARIANT=\${APP_VARIANT:-} $(basename "$0") $*" >> "$TEST_LOG"
case " $* " in *" --device generic "*) exit 0 ;; esac
case "$*" in *--configuration*) exec sleep 60 ;; esac
`;

function run(args: string[], { failCheck = false } = {}) {
  const dir = fsRunIos.mkdtempSync(pathRunIos.join(osRunIos.tmpdir(), 'ios-run-'));
  const bin = pathRunIos.join(dir, 'bin');
  const log = pathRunIos.join(dir, 'calls');
  checkoutRunIos(dir);
  // The identity cases are about arguments, so the disk preflight stays out of them on any host.
  executable(pathRunIos.join(bin, 'uname'), '#!/bin/sh\necho Linux\n');
  const spy = '#!/bin/sh\necho "APP_VARIANT=${APP_VARIANT:-} $(basename "$0") $*" >> "$TEST_LOG"\n';
  executable(
    pathRunIos.join(bin, 'node'),
    failCheck ? `${spy}[ "$1" = scripts/check-toolchain.mjs ] && exit 1\nexit 0\n` : spy
  );
  executable(pathRunIos.join(bin, 'npx'), expo);
  const result = spawnSync(pathRunIos.join(dir, 'scripts/run-ios.sh'), args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: 15_000,
    killSignal: 'SIGKILL',
    env: {
      ...gitFreeEnv(),
      PATH: `${bin}:${process.env.PATH}`,
      // The caller's own selection, which the arguments override.
      APP_VARIANT: args[0] === 'production' ? 'dev' : 'production',
      TEST_LOG: log,
    },
  });
  const calls = fsRunIos.existsSync(log)
    ? fsRunIos.readFileSync(log, 'utf8').trim().split('\n')
    : [];
  fsRunIos.rmSync(dir, { recursive: true, force: true });
  return { result, calls };
}

describe('buildRecord', () => {
  /**
   * Scenario: an APK is installed to test a change, and the commit it names is
   * all anyone checks. Two builds off one dirty tree name the same commit, a
   * submodule edit names nothing, and the bundle and the Rust library Gradle
   * packaged can be older than the configuration that stamped them.
   *
   * Expected behaviour: the build writes a record of the inputs it was made from
   * and of what the APK packages, read back out of the APK itself, and the
   * installer installs only an APK whose packaged outputs match that record and
   * whose inputs match the tree, the identity, the Rust selection and the
   * handset asked for.
   */

  describe('the build record', () => {
    let root: string;
    beforeEach(() => {
      root = checkout();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it('verifies a build against the tree it was made from', () => {
      const apk = build(root);
      const written = record.writeRecord(root, apk, { variant: 'debug' });

      expect(written.application.id).toBe('com.veloq.app.dev');
      expect(written.rust).toMatchObject({
        profile: 'release',
        features: [],
        targets: ['arm64-v8a'],
      });
      expect(verify(root).problems).toEqual([]);
    });

    vaultIt(
      'verifies a debug APK against the local profile its recipe builds, unless the install selects another',
      () => {
        const apk = build(root, { profile: 'release-dev' });
        record.writeRecord(root, apk, { variant: 'debug' });

        const defaulted = parse(['verify', 'debug'], {});
        const selected = parse(['verify', 'debug'], { VELOQRS_RUST_PROFILE: 'release' });
        expect(verify(root, defaulted.expect).problems).toEqual([]);
        expect(verify(root, selected.expect).problems.join('\n')).toMatch(/profile/);
      }
    );

    vaultIt('refuses a debug APK built with release when the install selects nothing', () => {
      record.writeRecord(root, build(root), { variant: 'debug' });

      expect(verify(root, parse(['verify', 'debug'], {}).expect).problems.join('\n')).toMatch(
        /the Rust profile is release, the install asked for release-dev/
      );
    });

    vaultIt('expects release for a release APK even with a local profile selected', () => {
      const options = parse(['verify', 'release'], { VELOQRS_RUST_PROFILE: 'release-dev' });
      expect(options.expect.profile).toBe('release');
    });

    vaultIt(
      'expects the selected profile of a release APK only when the build is marked non-shipping',
      () => {
        const marked = parse(['verify', 'release'], {
          VELOQRS_RUST_PROFILE: 'release-dev',
          VELOQRS_NON_SHIPPING: '1',
        });
        expect(marked.expect.profile).toBe('release-dev');
        const lane = parse(['verify', 'release'], { VELOQRS_RUST_PROFILE: 'release-dev' });
        expect(lane.expect.profile).toBe('release');
      }
    );

    it('refuses a release-dev APK in a lane that sets no marker', () => {
      record.writeRecord(root, build(root, { profile: 'release-dev' }), { variant: 'release' });

      expect(verify(root, parse(['verify', 'release'], {}).expect).problems.join('\n')).toMatch(
        /the Rust profile is release-dev/
      );
    });

    vaultIt('verifies a build off a dirty tree while the tree is unchanged', () => {
      write(root, 'src/app.ts', 'export const greeting = "edited";\n');
      record.writeRecord(root, build(root), { variant: 'debug' });

      expect(verify(root).problems).toEqual([]);
    });

    vaultIt(
      'refuses after a dirty source changes again, though the commit and dirty flag are the same',
      () => {
        write(root, 'src/app.ts', 'export const greeting = "edited";\n');
        record.writeRecord(root, build(root), { variant: 'debug' });
        write(root, 'src/app.ts', 'export const greeting = "edited twice";\n');

        expect(verify(root).problems.join('\n')).toMatch(/inputs/);
      }
    );

    vaultIt('refuses after an untracked source appears', () => {
      record.writeRecord(root, build(root), { variant: 'debug' });
      write(root, 'src/added.ts', 'export const added = 1;\n');

      expect(verify(root).problems.join('\n')).toMatch(/inputs/);
    });

    vaultIt('refuses after a submodule source is edited', () => {
      record.writeRecord(root, build(root), { variant: 'debug' });
      write(
        root,
        'modules/veloqrs/rust/matcher/src/lib.rs',
        'pub fn matches() -> bool { false }\n'
      );

      expect(verify(root).problems.join('\n')).toMatch(/inputs/);
    });

    it('refuses to record an APK that packages a bundle other than the one built', () => {
      const apk = build(root, { packagedBundle: 'var app = "an older bundle";' });

      expect(() => record.writeRecord(root, apk, { variant: 'debug' })).toThrow(/bundle/);
    });

    it('refuses an APK whose bundle was swapped after the record was written', () => {
      record.writeRecord(root, build(root), { variant: 'debug' });
      const recorded = fs.readFileSync(record.recordPath(path.join(root, APK)));
      build(root, { packagedBundle: 'var app = "an older bundle";' });
      fs.writeFileSync(record.recordPath(path.join(root, APK)), recorded);

      expect(verify(root).problems.join('\n')).toMatch(/bundle/);
    });

    it('refuses to record an APK that packages a Rust library other than the one built', () => {
      const apk = build(root, { packagedRust: 'an older engine' });

      expect(() => record.writeRecord(root, apk, { variant: 'debug' })).toThrow(/Rust/);
    });

    it('refuses to record a Rust library built from other Rust sources', () => {
      const apk = build(root);
      const manifest = path.join(
        root,
        'modules/veloqrs/build/rust/android/release-arm64-v8a/manifest.json'
      );
      const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      fs.writeFileSync(manifest, JSON.stringify({ ...parsed, sources: '0'.repeat(64) }));

      expect(() => record.writeRecord(root, apk, { variant: 'debug' })).toThrow(/Rust sources/);
    });

    it('refuses to record when the inputs changed after the bundle was built', () => {
      const apk = build(root);
      write(root, 'modules/veloqrs/rust/veloqrs/src/lib.rs', 'pub fn init() { }\n');

      expect(() => record.writeRecord(root, apk, { variant: 'debug' })).toThrow(/changed/);
    });

    vaultIt('refuses a build with other features or another profile than asked for', () => {
      record.writeRecord(root, build(root, { features: ['synthetic'] }), { variant: 'debug' });

      expect(verify(root).problems.join('\n')).toMatch(/features/);
      expect(verify(root, { features: ['synthetic'] }).problems).toEqual([]);
      expect(
        verify(root, { features: ['synthetic'], profile: 'debug' }).problems.join('\n')
      ).toMatch(/profile/);
    });

    it('refuses a build that carries no library for the handset', () => {
      record.writeRecord(root, build(root, { abis: ['x86_64'] }), { variant: 'debug' });

      expect(
        verify(root, { deviceAbis: ['arm64-v8a', 'armeabi-v7a'] }).problems.join('\n')
      ).toMatch(/arm64-v8a/);
      expect(verify(root, { deviceAbis: ['x86_64'] }).problems).toEqual([]);
    });

    it('refuses another app identity', () => {
      record.writeRecord(root, build(root, { applicationId: 'com.veloq.app' }), {
        variant: 'debug',
      });

      expect(verify(root).problems.join('\n')).toMatch(/com\.veloq\.app\b/);
      expect(verify(root, { applicationId: 'com.veloq.app' }).problems).toEqual([]);
    });

    it('refuses to record an APK of another identity than the build asked for', () => {
      const apk = build(root, { applicationId: 'com.veloq.app' });

      expect(() =>
        record.writeRecord(root, apk, { variant: 'debug', identity: 'com.veloq.app.dev' })
      ).toThrow(/the build asked for com\.veloq\.app\.dev, the APK declares com\.veloq\.app\b/);
      expect(
        record.writeRecord(root, apk, { variant: 'debug', identity: 'com.veloq.app' }).application
          .id
      ).toBe('com.veloq.app');
    });

    it('installs the identity the record names unless one is asked for, whatever APP_VARIANT holds', () => {
      record.writeRecord(root, build(root, { applicationId: 'com.veloq.app' }), {
        variant: 'debug',
      });

      const ambient = parse(['verify', 'debug'], { APP_VARIANT: 'dev' });
      expect(ambient.expect.applicationId).toBeNull();
      expect(verify(root, ambient.expect).problems).toEqual([]);

      const dev = parse(['verify', 'debug', '--identity', 'dev'], { APP_VARIANT: 'production' });
      const production = parse(['verify', 'debug', '--identity', 'production'], {});
      expect(verify(root, dev.expect).problems.join('\n')).toMatch(
        /asked for com\.veloq\.app\.dev/
      );
      expect(verify(root, production.expect).problems).toEqual([]);
    });

    vaultIt('refuses an identity it does not know', () => {
      expect(() => parse(['verify', 'release', '--identity', 'staging'], {})).toThrow(/staging/);
    });

    it('refuses to record an APK whose embedded configuration names another package', () => {
      const apk = build(root, {
        applicationId: 'com.veloq.app',
        configPackage: 'com.veloq.app.dev',
      });

      expect(() => record.writeRecord(root, apk, { variant: 'debug' })).toThrow(
        /com\.veloq\.app\b[\s\S]*com\.veloq\.app\.dev/
      );
      expect(fs.existsSync(record.recordPath(apk))).toBe(false);
    });

    it('refuses to record an APK whose embedded configuration names no package', () => {
      const apk = build(root, { configPackage: null });

      expect(() => record.writeRecord(root, apk, { variant: 'debug' })).toThrow(
        /embedded Expo configuration no identity/
      );
    });

    vaultIt('records the package the embedded configuration names beside the manifest', () => {
      const written = record.writeRecord(root, build(root, { applicationId: 'com.veloq.app' }), {
        variant: 'debug',
      });

      expect(written.application).toEqual({
        id: 'com.veloq.app',
        config: { package: 'com.veloq.app', name: 'Veloq' },
      });
    });

    it('refuses a recorded APK replaced by one whose configuration names another package', () => {
      const apk = build(root);
      record.writeRecord(root, apk, { variant: 'debug' });
      const recorded = fs.readFileSync(record.recordPath(apk));
      build(root, { configPackage: 'com.veloq.app' });
      fs.writeFileSync(record.recordPath(apk), recorded);

      expect(verify(root).problems.join('\n')).toMatch(/embedded Expo configuration/);
    });

    vaultIt('refuses an APK with no record', () => {
      build(root);

      expect(verify(root).problems.join('\n')).toMatch(/no build record/);
    });

    vaultIt(
      'keeps the commit that produced a build when the tree moves on with the same inputs',
      () => {
        const written = record.writeRecord(root, build(root), { variant: 'debug' });
        write(root, 'docs/notes.md', 'notes\n');
        runGit(['add', 'docs/notes.md'], root);
        runGit(['commit', '-qm', 'notes'], root);

        const result = verify(root);
        expect(result.problems).toEqual([]);
        expect(result.record.source.commit).toBe(written.source.commit);
        expect(result.summary).toContain(written.source.commit);
      }
    );
  });

  describe('the build record of a release APK', () => {
    let root: string;
    beforeEach(() => {
      root = checkout();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const apk = () => path.join(root, RELEASE_APK);
    const verifyRelease = () => record.verifyRecord(root, apk(), EXPECT);

    it('verifies a Gradle-bundled build when the inputs held throughout', () => {
      const snapshot = sourceIdentity(root);
      build(root, { gradleBundle: true });
      const written = record.writeRecord(root, apk(), { variant: 'release', snapshot });

      expect(written.variant).toBe('release');
      expect(written.javascript.inputs).toBe(snapshot.inputs);
      expect(verifyRelease().problems).toEqual([]);
    });

    vaultIt('refuses to record a Gradle-bundled build without a snapshot of its inputs', () => {
      build(root, { gradleBundle: true });

      expect(() => record.writeRecord(root, apk(), { variant: 'release' })).toThrow(/bundle/);
    });

    it('refuses to record when the inputs changed while Gradle ran', () => {
      const snapshot = sourceIdentity(root);
      build(root, { gradleBundle: true });
      write(root, 'src/app.ts', 'export const greeting = "edited mid-build";\n');

      expect(() => record.writeRecord(root, apk(), { variant: 'release', snapshot })).toThrow(
        /changed/
      );
    });

    it('refuses a recorded build after an input edit', () => {
      const snapshot = sourceIdentity(root);
      build(root, { gradleBundle: true });
      record.writeRecord(root, apk(), { variant: 'release', snapshot });
      write(root, 'src/app.ts', 'export const greeting = "edited after";\n');

      expect(verifyRelease().problems.join('\n')).toMatch(/inputs/);
    });

    it('refuses a release APK whose bundle was swapped after the record was written', () => {
      const snapshot = sourceIdentity(root);
      build(root, { gradleBundle: true });
      record.writeRecord(root, apk(), { variant: 'release', snapshot });
      const recorded = fs.readFileSync(record.recordPath(apk()));
      build(root, { gradleBundle: true, packagedBundle: 'var app = "an older bundle";' });
      fs.writeFileSync(record.recordPath(apk()), recorded);

      expect(verifyRelease().problems.join('\n')).toMatch(/bundle/);
    });
  });

  describe('the embedded bundle record', () => {
    let root: string;
    beforeEach(() => {
      root = checkout();
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it('refuses a bundle whose inputs changed while it was being built, and records nothing', () => {
      const before = sourceIdentity(root);
      write(root, record.BUNDLE, 'var app = "hello";');
      write(root, 'src/app.ts', 'export const greeting = "mid-build";\n');

      expect(() => record.recordBundle(root, before)).toThrow(/changed/);
      expect(fs.existsSync(path.join(root, record.BUNDLE_RECORD))).toBe(false);
    });
  });

  describe('the build stamp', () => {
    vaultIt('tells two different dirty trees apart', () => {
      const root = checkout();
      write(root, 'src/app.ts', 'export const greeting = "one";\n');
      const first = buildStamp(root);
      write(root, 'src/app.ts', 'export const greeting = "two";\n');
      const second = buildStamp(root);

      expect(first).toMatch(/^[0-9a-f]+\+[0-9a-f]{8}$/);
      expect(second).not.toBe(first);
      fs.rmSync(root, { recursive: true, force: true });
    });
  });

  describe('reading an APK', () => {
    vaultIt('names the package a compiled manifest declares', () => {
      expect(record.manifestPackage(compiledManifest('com.veloq.app.dev'))).toBe(
        'com.veloq.app.dev'
      );
    });

    vaultIt('identifies a library by the image the loader maps, which a strip leaves alone', () => {
      const built = elf('arm64-v8a', 'engine');
      const stripped = elf('arm64-v8a', 'engine', true);

      expect(sha256(built)).not.toBe(sha256(stripped));
      expect(record.loadImageHash(stripped)).toBe(record.loadImageHash(built));
      expect(record.loadImageHash(elf('arm64-v8a', 'engin2'))).not.toBe(
        record.loadImageHash(built)
      );
    });
  });
});

describe('artifactIdentityCheck', () => {
  /**
   * Scenario: CI builds or restores an APK, an App Bundle, a simulator app or an
   * IPA for one identity and uploads it. A cache entry, or a step that read the
   * Expo configuration without the variant, can hand it an artifact whose
   * manifest, embedded configuration or extensions carry the other identity.
   *
   * Expected behaviour: `build-record.js identity <artifact> --variant V` judges
   * the file alone, with no record and no checkout state, and exits 1 naming
   * every identity in it that is not the one V selects.
   */

  beforeEach(() => {
    root = checkout();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  describe('an APK', () => {
    it('refuses a production APK whose embedded configuration names the Dev package', () => {
      const apk = buildApk(root, {
        applicationId: 'com.veloq.app',
        configPackage: 'com.veloq.app.dev',
      });

      const { status, output } = identity(apk, '--variant', 'production');

      expect(status).toBe(1);
      expect(output).toContain('com.veloq.app.dev');
      expect(output).toMatch(/embedded Expo configuration/);
      expect(output).not.toContain('manifest declares');
    });

    it('passes a consistent Dev APK checked as Dev', () => {
      const apk = buildApk(root);

      const { status, output } = identity(apk, '--variant', 'dev');

      expect(output).toContain('com.veloq.app.dev');
      expect(status).toBe(0);
    });

    it('refuses a consistent production APK checked as Dev, naming the manifest and the configuration', () => {
      const apk = buildApk(root, { applicationId: 'com.veloq.app' });

      const { status, output } = identity(apk, '--variant', 'dev');

      expect(status).toBe(1);
      expect(output).toMatch(/manifest declares com\.veloq\.app, not com\.veloq\.app\.dev/);
      expect(output).toMatch(
        /embedded Expo configuration names com\.veloq\.app, not com\.veloq\.app\.dev/
      );
    });

    it('refuses an APK whose embedded configuration names no package', () => {
      const apk = buildApk(root, { applicationId: 'com.veloq.app', configPackage: null });

      const { status, output } = identity(apk, '--variant', 'production');

      expect(status).toBe(1);
      expect(output).toMatch(/embedded Expo configuration names no identity/);
    });
  });

  describe('an App Bundle', () => {
    it('refuses a production bundle whose base module embeds the Dev package', () => {
      const aab = buildAab(root, {
        applicationId: 'com.veloq.app',
        configPackage: 'com.veloq.app.dev',
      });

      const { status, output } = identity(aab, '--variant', 'production');

      expect(status).toBe(1);
      expect(output).toMatch(
        /embedded Expo configuration names com\.veloq\.app\.dev, not com\.veloq\.app\b/
      );
    });

    it('reads the package out of the protocol buffer manifest', () => {
      const aab = buildAab(root, { applicationId: 'com.veloq.app.dev' });

      expect(identity(aab, '--variant', 'dev').status).toBe(0);
      const production = identity(aab, '--variant', 'production');
      expect(production.status).toBe(1);
      expect(production.output).toMatch(
        /manifest declares com\.veloq\.app\.dev, not com\.veloq\.app\b/
      );
    });
  });

  describe('an iOS app and its IPA', () => {
    it('refuses a production IPA whose push extension carries the Dev identity', () => {
      const ipa = ipaOf(
        app({
          bundleId: 'com.veloq.app',
          platform: 'iphoneos',
          extensions: {
            VeloqWidget: 'com.veloq.app.VeloqWidget',
            VeloqPushExtension: 'com.veloq.app.dev.VeloqPushExtension',
          },
        })
      );

      const { status, output } = identity(ipa, '--variant', 'production');

      expect(status).toBe(1);
      expect(output).toContain('VeloqPushExtension is com.veloq.app.dev.VeloqPushExtension');
      expect(output).not.toContain('VeloqWidget is');
    });

    it('passes a consistent production simulator app and refuses it checked as Dev', () => {
      const built = app({ bundleId: 'com.veloq.app' });

      expect(identity(built, '--variant', 'production').status).toBe(0);
      const dev = identity(built, '--variant', 'dev');
      expect(dev.status).toBe(1);
      expect(dev.output).toMatch(/declares com\.veloq\.app, not com\.veloq\.app\.dev/);
      expect(dev.output).toMatch(
        /VeloqWidget is com\.veloq\.app\.VeloqWidget, not com\.veloq\.app\.dev\.<target>/
      );
    });

    it('refuses an app whose embedded configuration names the other identity', () => {
      const built = app({ bundleId: 'com.veloq.app', embeddedBundleId: 'com.veloq.app.dev' });

      const { status, output } = identity(built, '--variant', 'production');

      expect(status).toBe(1);
      expect(output).toMatch(
        /embedded Expo configuration names com\.veloq\.app\.dev, not com\.veloq\.app\b/
      );
    });
  });

  describe('the command', () => {
    it('refuses to guess the identity when no variant is given', () => {
      const apk = buildApk(root);

      const { status, output } = identity(apk);

      expect(status).toBe(1);
      expect(output).toContain('--variant');
    });

    vaultIt('refuses a variant that names no identity', () => {
      const apk = buildApk(root);

      const { status, output } = identity(apk, '--variant', 'staging');

      expect(status).toBe(1);
      expect(output).toContain('staging');
    });

    vaultIt('refuses a missing artifact', () => {
      const { status, output } = identity(path.join(root, 'absent.apk'), '--variant', 'dev');

      expect(status).toBe(1);
      expect(output).toContain('absent.apk');
    });
  });
});

vaultDescribe('runIos', () => {
  /**
   * Scenario: Veloq Dev and Veloq are each their own Xcode project, so a
   * DerivedData holds a Release build of both at once, and an iOS build or
   * install that took its identity from the caller's environment built or
   * installed whichever one that happened to name.
   *
   * Expected behaviour: `run-ios.sh` takes the identity and the compile mode as
   * arguments and builds, records and finds the app of that identity, and the
   * app lookup an install uses picks the newest app of the identity asked for.
   * A standalone build only builds: one that also launched would stream the
   * simulator log and never exit, which holds the iOS gate at its build step.
   */

  /** A checkout holding copies of the production iOS run script and its preflight. */

  // Like `expo run:ios`, which ends after the build only when no device is targeted
  // and otherwise launches the app and streams its log until it is interrupted.

  describe('iOS identity and compile mode are separate arguments', () => {
    it('builds Dev against Metro as a Debug build', () => {
      const { result, calls } = run(['dev', 'metro']);
      expect(result.status).toBe(0);
      expect(calls).toEqual([
        'APP_VARIANT=dev node scripts/check-toolchain.mjs --platform ios',
        'APP_VARIANT=dev node scripts/prepare-native.mjs --platform ios',
        'APP_VARIANT=dev node scripts/sync-ios-strings.mjs',
        'APP_VARIANT=dev node scripts/build-record.js snapshot ios Debug',
        'APP_VARIANT=dev npx expo run:ios',
      ]);
    });

    it('builds Dev standalone as a Release build without launching it, records it and exits', () => {
      const { result, calls } = run(['dev', 'standalone']);
      expect(result.signal).toBeNull();
      expect(result.status).toBe(0);
      expect(calls).toEqual([
        'APP_VARIANT=dev node scripts/check-toolchain.mjs --platform ios',
        'APP_VARIANT=dev node scripts/prepare-native.mjs --platform ios',
        'APP_VARIANT=dev node scripts/sync-ios-strings.mjs',
        'APP_VARIANT=dev node scripts/build-record.js snapshot ios Release',
        'APP_VARIANT=dev npx expo run:ios --configuration Release --device generic',
        'APP_VARIANT=dev node scripts/build-record.js write-ios Release',
      ]);
    });

    it.each([[['production']], [['production', 'standalone']]])(
      'builds production from %j as a Release build and records it',
      (args) => {
        const { result, calls } = run(args);
        expect(result.signal).toBeNull();
        expect(result.status).toBe(0);
        expect(calls[0]).toBe(
          'APP_VARIANT=production node scripts/check-toolchain.mjs --platform ios'
        );
        expect(calls.at(-2)).toBe(
          'APP_VARIANT=production npx expo run:ios --configuration Release --device generic'
        );
        expect(calls.at(-1)).toBe(
          'APP_VARIANT=production node scripts/build-record.js write-ios Release'
        );
      }
    );

    it.each([[['dev', 'metro']], [['dev', 'standalone']], [['production']]])(
      'stops %j before generating when the toolchain check refuses',
      (args) => {
        const { result, calls } = run(args, { failCheck: true });
        expect(result.status).toBe(1);
        expect(calls).toEqual([
          `APP_VARIANT=${args[0]} node scripts/check-toolchain.mjs --platform ios`,
        ]);
      }
    );

    it.each([[['production', 'metro']], [['dev']], [['Release']], [[]]])(
      'refuses %j before building',
      (args) => {
        const { result, calls } = run(args);
        expect(result.status).toBe(2);
        expect(result.stderr).toContain('usage');
        expect(calls).toEqual([]);
      }
    );
  });

  describe('the iOS app an install finds', () => {
    let home: string;
    beforeEach(() => {
      home = fsRunIos.mkdtempSync(pathRunIos.join(osRunIos.tmpdir(), 'ios-home-'));
    });
    afterEach(() => fsRunIos.rmSync(home, { recursive: true, force: true }));

    function app(project: string, name: string, bundleId: string, age: number) {
      const dir = pathRunIos.join(
        home,
        'Library/Developer/Xcode/DerivedData',
        project,
        'Build/Products/Release-iphonesimulator',
        `${name}.app`
      );
      fsRunIos.mkdirSync(dir, { recursive: true });
      fsRunIos.writeFileSync(
        pathRunIos.join(dir, 'Info.plist'),
        `<plist><dict><key>CFBundleIdentifier</key><string>${bundleId}</string></dict></plist>`
      );
      const time = new Date(Date.now() - age * 1000);
      fsRunIos.utimesSync(dir, time, time);
      return dir;
    }

    const locate = (...args: string[]) =>
      spawnSync(
        process.execPath,
        [pathRunIos.join(rootRunIos, 'scripts/build-record.js'), 'locate-ios', ...args],
        {
          encoding: 'utf8',
          env: { ...gitFreeEnv(), HOME: home, APP_VARIANT: 'production' },
        }
      );

    it('finds the newest app of the identity asked for, though the other is newer', () => {
      const dev = app('VeloqDev-orchard', 'VeloqDev', 'com.veloq.app.dev', 60);
      const production = app('Veloq-orchard', 'Veloq', 'com.veloq.app', 10);

      expect(locate('Release', '--identity', 'dev').stdout.trim()).toBe(dev);
      expect(locate('Release', '--identity', 'production').stdout.trim()).toBe(production);
      expect(locate('Release').stdout.trim()).toBe(production);
    });

    it('installs the app of the identity asked for, whatever APP_VARIANT holds', () => {
      const dev = app('VeloqDev-orchard', 'VeloqDev', 'com.veloq.app.dev', 60);
      app('Veloq-orchard', 'Veloq', 'com.veloq.app', 10);
      const bin = pathRunIos.join(home, 'bin');
      // The simulator lock resolves `booted` through `simctl list`, which drives nothing.
      executable(
        pathRunIos.join(bin, 'xcrun'),
        [
          '#!/bin/sh',
          'if [ "$1 $2" = "simctl list" ]; then',
          "  echo '    iPhone 17 (00000000-AAAA-BBBB-CCCC-111111111111) (Booted)'",
          '  exit 0',
          'fi',
          `echo "$*" >> "${home}/xcrun.log"`,
        ].join('\n')
      );

      const result = spawnSync(
        pathRunIos.join(rootRunIos, 'scripts/install-ios.sh'),
        ['Release', '--identity', 'dev', '--stale'],
        {
          encoding: 'utf8',
          env: {
            ...gitFreeEnv(),
            HOME: home,
            APP_VARIANT: 'production',
            PATH: `${bin}:${process.env.PATH}`,
          },
        }
      );

      expect(result.status).toBe(0);
      expect(fsRunIos.readFileSync(pathRunIos.join(home, 'xcrun.log'), 'utf8').trim()).toBe(
        `simctl install booted ${dev}`
      );
    });

    it('refuses an identity it does not know, even under --stale', () => {
      app('Veloq-orchard', 'Veloq', 'com.veloq.app', 10);
      const bin = pathRunIos.join(home, 'bin');
      executable(pathRunIos.join(bin, 'xcrun'), `#!/bin/sh\necho "$*" >> "${home}/xcrun.log"\n`);

      const result = spawnSync(
        pathRunIos.join(rootRunIos, 'scripts/install-ios.sh'),
        ['Release', '--identity', 'staging', '--stale'],
        {
          encoding: 'utf8',
          env: { ...gitFreeEnv(), HOME: home, PATH: `${bin}:${process.env.PATH}` },
        }
      );

      expect(result.status).toBe(2);
      expect(result.stderr).toContain('--identity staging names no identity');
      expect(fsRunIos.existsSync(pathRunIos.join(home, 'xcrun.log'))).toBe(false);
    });

    it('names the identity when no app of it was built', () => {
      app('Veloq-orchard', 'Veloq', 'com.veloq.app', 10);

      const result = locate('Release', '--identity', 'dev');

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('no Release .app of com.veloq.app.dev');
    });
  });

  describe('the iOS build refuses a disk too full to finish it', () => {
    const GIB_KIB = 1024 * 1024;
    let base: string;
    beforeEach(() => {
      base = fsRunIos.realpathSync(
        fsRunIos.mkdtempSync(pathRunIos.join(osRunIos.tmpdir(), 'ios-disk-'))
      );
    });
    afterEach(() => fsRunIos.rmSync(base, { recursive: true, force: true }));

    /** A tree under `home` holding `kib` KiB of real bytes. */
    function tree(relative: string, kib: number) {
      const dir = pathRunIos.join(base, 'home', relative);
      fsRunIos.mkdirSync(dir, { recursive: true });
      fsRunIos.writeFileSync(pathRunIos.join(dir, 'blob'), Buffer.alloc(kib * 1024, 1));
      return dir;
    }

    function build(
      {
        system = 'Darwin',
        freeKib,
        env = {},
        withDf = true,
      }: { system?: string; freeKib: number; env?: Record<string, string>; withDf?: boolean },
      dir = pathRunIos.join(base, 'checkout')
    ) {
      const bin = pathRunIos.join(base, 'bin');
      const log = pathRunIos.join(base, 'calls');
      fsRunIos.mkdirSync(pathRunIos.join(base, 'home'), { recursive: true });
      checkoutRunIos(dir);
      executable(pathRunIos.join(bin, 'uname'), `#!/bin/sh\necho ${system}\n`);
      if (withDf) {
        executable(
          pathRunIos.join(bin, 'df'),
          [
            '#!/bin/sh',
            'echo "df $*" >> "$TEST_LOG"',
            'echo "Filesystem 1024-blocks Used Available Capacity Mounted on"',
            `echo "/dev/disk3s1 494384795 480000000 ${freeKib} 97% /"`,
            '',
          ].join('\n')
        );
      }
      executable(
        pathRunIos.join(bin, 'node'),
        '#!/bin/sh\necho "$(basename "$0") $*" >> "$TEST_LOG"\n'
      );
      executable(
        pathRunIos.join(bin, 'npx'),
        '#!/bin/sh\necho "$(basename "$0") $*" >> "$TEST_LOG"\n'
      );
      // Without df on PATH the preflight has nothing to read, and the system tools stay reachable.
      const systemPath = withDf ? `${bin}:${process.env.PATH}` : `${bin}:${noDfPath(bin)}`;
      const result = spawnSync(pathRunIos.join(dir, 'scripts/run-ios.sh'), ['dev', 'standalone'], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          ...gitFreeEnv(),
          HOME: pathRunIos.join(base, 'home'),
          PATH: systemPath,
          TEST_LOG: log,
          ...env,
        },
      });
      const calls = fsRunIos.existsSync(log)
        ? fsRunIos.readFileSync(log, 'utf8').trim().split('\n')
        : [];
      return { result, calls };
    }

    /** A PATH of links to every tool the preflight uses except df. */
    function noDfPath(bin: string) {
      const tools = pathRunIos.join(base, 'tools');
      fsRunIos.mkdirSync(tools, { recursive: true });
      for (const tool of ['sh', 'dirname', 'basename', 'git', 'du', 'sort', 'head', 'awk', 'cat']) {
        const found = spawnSync('sh', ['-c', `command -v ${tool}`], {
          encoding: 'utf8',
          env: gitFreeEnv(),
        }).stdout.trim();
        if (found && !fsRunIos.existsSync(pathRunIos.join(bin, tool)))
          fsRunIos.symlinkSync(found, pathRunIos.join(tools, tool));
      }
      return tools;
    }

    it('stops before any build step under 20 GiB and names the scratch trees, largest first', () => {
      tree('tmp-old-build', 64);
      tree('projects/old-build', 256);

      const { result, calls } = build({ freeKib: 8 * GIB_KIB });

      expect(result.status).toBe(1);
      expect(calls.filter((call) => !call.startsWith('df '))).toEqual([]);
      expect(result.stderr).toContain('8.0 GiB free');
      expect(result.stderr).toContain('20 GiB');
      const projects = result.stderr.indexOf(pathRunIos.join(base, 'home/projects/old-build'));
      const tmp = result.stderr.indexOf(pathRunIos.join(base, 'home/tmp-old-build'));
      expect(projects).toBeGreaterThan(-1);
      expect(tmp).toBeGreaterThan(projects);
      expect(fsRunIos.existsSync(pathRunIos.join(base, 'home/tmp-old-build/blob'))).toBe(true);
      expect(fsRunIos.existsSync(pathRunIos.join(base, 'home/projects/old-build/blob'))).toBe(true);
    });

    it('names at most five trees', () => {
      for (let index = 1; index <= 7; index++) tree(`tmp-scratch${index}-build`, index * 8);

      const { result } = build({ freeKib: 8 * GIB_KIB });

      expect(result.status).toBe(1);
      const named = result.stderr.split('\n').filter((line) => line.includes('-build'));
      expect(named).toHaveLength(5);
      expect(named[0]).toContain('tmp-scratch7-build');
      expect(result.stderr).not.toContain('tmp-scratch2-build');
    });

    it('names the other worktrees of the checkout and not the one building', () => {
      const dir = pathRunIos.join(base, 'checkout');
      fsRunIos.mkdirSync(dir, { recursive: true });
      initFixtureRepo(dir);
      runGit(['commit', '-q', '--allow-empty', '-m', 'start'], dir);
      const other = pathRunIos.join(base, 'elsewhere', 'orchard-tree');
      runGit(['worktree', 'add', '-q', other], dir);

      const { result } = build({ freeKib: 8 * GIB_KIB }, dir);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(other);
      expect(result.stderr).not.toMatch(new RegExp(`${dir}\\s*$`, 'm'));
    });

    it('never names the main checkout when a linked worktree builds', () => {
      const main = pathRunIos.join(base, 'checkout');
      fsRunIos.mkdirSync(main, { recursive: true });
      initFixtureRepo(main);
      runGit(['commit', '-q', '--allow-empty', '-m', 'start'], main);
      const linked = pathRunIos.join(base, 'elsewhere', 'orchard-tree');
      runGit(['worktree', 'add', '-q', linked], main);
      const sibling = pathRunIos.join(base, 'elsewhere', 'meadow-tree');
      runGit(['worktree', 'add', '-q', sibling], main);

      const { result } = build({ freeKib: 8 * GIB_KIB }, linked);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(sibling);
      expect(result.stderr).not.toContain(main + '\n');
      expect(result.stderr).not.toContain(linked + '\n');
    });

    it('builds with 40 GiB free', () => {
      tree('tmp-old-build', 64);

      const { result, calls } = build({ freeKib: 40 * GIB_KIB });

      expect(result.status).toBe(0);
      expect(calls[0]).toMatch(/^df -Pk /);
      expect(calls.at(-1)).toBe('node scripts/build-record.js write-ios Release');
    });

    it('refuses at one KiB under the threshold and builds at it', () => {
      expect(build({ freeKib: 20 * GIB_KIB - 1 }).result.status).toBe(1);
      expect(build({ freeKib: 20 * GIB_KIB }).result.status).toBe(0);
    });

    it('takes a deliberate lower threshold from the environment', () => {
      const { result } = build({ freeKib: 8 * GIB_KIB, env: { VELOQ_IOS_MIN_FREE_GIB: '5' } });

      expect(result.status).toBe(0);
    });

    it('refuses a threshold that is not a whole number of GiB', () => {
      const { result, calls } = build({
        freeKib: 40 * GIB_KIB,
        env: { VELOQ_IOS_MIN_FREE_GIB: 'lots' },
      });

      expect(result.status).toBe(2);
      expect(result.stderr).toContain('VELOQ_IOS_MIN_FREE_GIB');
      expect(calls.filter((call) => !call.startsWith('df '))).toEqual([]);
    });

    it('never reads the disk on Linux', () => {
      const { result, calls } = build({ system: 'Linux', freeKib: 1 });

      expect(result.status).toBe(0);
      expect(calls.some((call) => call.startsWith('df '))).toBe(false);
    });

    it('skips the check on a Mac with no df', () => {
      const { result } = build({ freeKib: 1, withDf: false });

      expect(result.status).toBe(0);
    });
  });
});
