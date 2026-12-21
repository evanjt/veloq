import * as fs from 'fs';
import * as path from 'path';
import {
  APK,
  RELEASE_APK,
  build,
  checkout,
  write,
  buildAab,
  build as buildApk,
} from '../__shared__/apkFixture';
import { gitFreeEnv } from '../__shared__/gitFixture';
import { execFileSync } from 'child_process';
import * as os from 'os';
import { buildApp } from '../__shared__/iosAppFixture';

const record = require('../../../scripts/lib/build-record.js');

const { parse } = require('../../../scripts/build-record.js');

const { sourceIdentity } = require('../../../scripts/lib/build-stamp.js');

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

    it('refuses a release-dev APK in a lane that sets no marker', () => {
      record.writeRecord(root, build(root, { profile: 'release-dev' }), { variant: 'release' });

      expect(verify(root, parse(['verify', 'release'], {}).expect).problems.join('\n')).toMatch(
        /the Rust profile is release-dev/
      );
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

    it('refuses a recorded APK replaced by one whose configuration names another package', () => {
      const apk = build(root);
      record.writeRecord(root, apk, { variant: 'debug' });
      const recorded = fs.readFileSync(record.recordPath(apk));
      build(root, { configPackage: 'com.veloq.app' });
      fs.writeFileSync(record.recordPath(apk), recorded);

      expect(verify(root).problems.join('\n')).toMatch(/embedded Expo configuration/);
    });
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
  });
});
