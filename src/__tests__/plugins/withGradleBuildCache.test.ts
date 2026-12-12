import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import path from 'path';

const mockPluginStub = { on: false };

jest.mock('expo/config-plugins', () => {
  const actual = jest.requireActual('expo/config-plugins');
  const stubbed =
    (name: string) =>
    (config: Config, ...rest: unknown[]) =>
      mockPluginStub.on ? config : (actual[name] as (...a: unknown[]) => unknown)(config, ...rest);
  return {
    ...actual,
    withGradleProperties: (config: Config, action: Action) => {
      if (!mockPluginStub.on) return actual.withGradleProperties(config, action);
      config.gradlePropertiesActions = [...(config.gradlePropertiesActions ?? []), action];
      return config;
    },
    withAndroidManifest: stubbed('withAndroidManifest'),
    withInfoPlist: stubbed('withInfoPlist'),
    withDangerousMod: stubbed('withDangerousMod'),
    withXcodeProject: stubbed('withXcodeProject'),
    withAppBuildGradle: stubbed('withAppBuildGradle'),
    withProjectBuildGradle: stubbed('withProjectBuildGradle'),
    withMainActivity: stubbed('withMainActivity'),
    withMainApplication: stubbed('withMainApplication'),
    withEntitlementsPlist: stubbed('withEntitlementsPlist'),
    withSettingsGradle: stubbed('withSettingsGradle'),
    withStringsXml: stubbed('withStringsXml'),
    withAndroidStyles: stubbed('withAndroidStyles'),
    withAndroidColors: stubbed('withAndroidColors'),
    withPodfile: stubbed('withPodfile'),
  };
});

type Property = { type: string; key?: string; value?: string };

type Action = (mod: Record<string, unknown>) => { modResults: unknown };

type Config = Record<string, unknown> & { gradlePropertiesActions?: Action[] };

const { AndroidConfig } = jest.requireActual('expo/config-plugins');

const ROOT = join(__dirname, '../../..');

function generatedGradleProperties(): Property[] {
  const appJson = require('../../../app.json');
  let config: Config = require('../../../app.config.js')({ config: { ...appJson.expo } });
  for (const entry of config.plugins as (string | [string, unknown])[]) {
    const name = Array.isArray(entry) ? entry[0] : entry;
    if (!name.startsWith('./src/plugins/')) continue;
    config = require(join(ROOT, name))(config);
  }

  const template = execFileSync(
    'tar',
    ['-xzOf', join(ROOT, 'node_modules/expo/template.tgz'), 'package/android/gradle.properties'],
    { encoding: 'utf8' }
  );
  let properties: Property[] = AndroidConfig.Properties.parsePropertiesFile(template);
  for (const action of config.gradlePropertiesActions ?? []) {
    properties = action({ ...config, modResults: properties }).modResults as Property[];
  }
  return properties;
}

function valuesOf(properties: Property[], key: string): (string | undefined)[] {
  return properties.filter((p) => p.type === 'property' && p.key === key).map((p) => p.value);
}

const projectRoot = path.join(__dirname, '../../..');

type Manifest = {
  manifest: { application?: { $: Record<string, string> }[] };
};

async function generatedManifest(): Promise<Manifest> {
  const expo = require.resolve('expo/package.json', { paths: [projectRoot] });
  const { getPrebuildConfigAsync } = require(
    require.resolve('@expo/prebuild-config', { paths: [expo] })
  );
  const { compileModsAsync } = require('expo/config-plugins');
  const { exp } = await getPrebuildConfigAsync(projectRoot, { platforms: ['android'] });
  const compiled = await compileModsAsync(exp, {
    projectRoot,
    introspect: true,
    platforms: ['android'],
    assertMissingModProviders: false,
  });
  return compiled._internal.modResults.android.manifest;
}

describe('withGradleBuildCache', () => {
  beforeAll(() => {
    mockPluginStub.on = true;
  });

  afterAll(() => {
    mockPluginStub.on = false;
  });

  /**
   * Scenario: a native build after a regeneration with `--clean`, or after a
   * fresh `npm ci`, finds no task output of its own and recompiles every native
   * library and every Kotlin module from nothing.
   *
   * Expected behaviour: the `gradle.properties` this app's plugins generate on
   * top of Expo's template turns the Gradle build cache on, so those task
   * outputs come back from the cache in the Gradle user home, which every
   * checkout on the machine shares and which a regeneration does not delete.
   */

  /** The `gradle.properties` a prebuild writes: Expo's template, then every plugin of this app. */

  describe('the generated gradle.properties', () => {
    vaultIt('turns the Gradle build cache on', () => {
      expect(valuesOf(generatedGradleProperties(), 'org.gradle.caching')).toEqual(['true']);
    });

    vaultIt('turns it on once however often generation runs', () => {
      const { withBuildCacheProperty } = require('../../plugins/with-gradle-build-cache');
      const once = withBuildCacheProperty([]);
      expect(valuesOf(withBuildCacheProperty(once), 'org.gradle.caching')).toEqual(['true']);
    });

    vaultIt('replaces a property that turns it off', () => {
      const { withBuildCacheProperty } = require('../../plugins/with-gradle-build-cache');
      const off = [{ type: 'property', key: 'org.gradle.caching', value: 'false' }];
      expect(valuesOf(withBuildCacheProperty(off), 'org.gradle.caching')).toEqual(['true']);
    });

    it('keeps the parallel build and the heap the template and other plugins set', () => {
      const properties = generatedGradleProperties();
      expect(valuesOf(properties, 'org.gradle.parallel')).toEqual(['true']);
      expect(valuesOf(properties, 'org.gradle.jvmargs')).toEqual([
        '-Xmx4096m -XX:MaxMetaspaceSize=512m',
      ]);
    });
  });
});

describe('androidBackOptOut', () => {
  /**
   * Scenario: an athlete on Android 13 to 15 presses system back on activity detail, or holds a
   * slow back swipe at the feed.
   *
   * Expected behaviour: the manifest prebuild generates declares the application with
   * `enableOnBackInvokedCallback="false"`, so back reaches React Native through `onBackPressed`
   * and the app stays in front when a screen pops. No config plugin adds a back callback to
   * `MainActivity`. The system draws its back-to-home preview only while no back callback is
   * enabled on the window, so an opt-in does not draw one by itself: it only moves back off
   * `onBackPressed` and onto the dispatcher, where a stack pop is not handled.
   */

  /** The AndroidManifest prebuild generates from the real config, read without writing `android/`. */

  describe('the generated Android back declaration', () => {
    it('opts the application out of the back invoked callback', async () => {
      const manifest = await generatedManifest();
      const applications = manifest.manifest.application ?? [];
      expect(applications).toHaveLength(1);
      expect(applications[0]!.$['android:enableOnBackInvokedCallback']).toBe('false');
    }, 60_000);
  });

  describe('the app config', () => {
    const variant = process.env.APP_VARIANT;

    afterEach(() => {
      if (variant === undefined) delete process.env.APP_VARIANT;
      else process.env.APP_VARIANT = variant;
    });

    it.each(['production', 'dev'])(
      'adds no back callback plugin on the %s identity',
      (identity) => {
        process.env.APP_VARIANT = identity;
        const appJson = require('../../../app.json');
        const appConfig = require('../../../app.config.js');

        const config = appConfig({ config: appJson.expo });

        expect(config.plugins).not.toContain('./src/plugins/with-android-back-callback');
      }
    );
  });
});
