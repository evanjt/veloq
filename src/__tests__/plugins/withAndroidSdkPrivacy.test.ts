/**
 * Scenario: an athlete opens Veloq on Android for the first time, with Play services installed and
 * push switched off.
 *
 * Expected behaviour: the Firebase Messaging SDK does not start at launch, so it creates no
 * installation id and asks Google for no token. The WebView metrics opt-out is set, and the Safe
 * Browsing setting is left as the platform sets it.
 */

const path = require('path');

const { BASE_SDK_METADATA, configureManifest } = require('../../plugins/with-android-sdk-privacy');

const projectRoot = path.join(__dirname, '../../..');

type MetaData = { $: Record<string, string> };
type Application = { $: Record<string, string>; 'meta-data'?: MetaData[] };

/** The application element prebuild generates from the real config, read without writing a manifest. */
async function generatedApplication(): Promise<Application> {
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
  return compiled._internal.modResults.android.manifest.manifest.application[0];
}

/** The value of one application meta-data entry, or undefined when it is absent. */
function metaValue(app: Application, name: string): string | undefined {
  const entries = (app['meta-data'] ?? []).filter((m) => m.$['android:name'] === name);
  return entries[0]?.$['android:value'];
}

describe('with-android-sdk-privacy manifest', () => {
  it('sets Firebase Messaging auto-init off and the WebView metrics opt-out on', () => {
    const app: Application = { $: {} };

    configureManifest(app);

    expect(metaValue(app, 'firebase_messaging_auto_init_enabled')).toBe('false');
    expect(metaValue(app, 'android.webkit.WebView.MetricsOptOut')).toBe('true');
  });

  it('overwrites a value a previous prebuild wrote, and adds each entry once', () => {
    const app: Application = {
      $: {},
      'meta-data': [
        {
          $: {
            'android:name': 'firebase_messaging_auto_init_enabled',
            'android:value': 'true',
          },
        },
      ],
    };

    configureManifest(app);
    configureManifest(app);

    expect(
      app['meta-data']?.filter(
        (m) => m.$['android:name'] === 'firebase_messaging_auto_init_enabled'
      )
    ).toHaveLength(1);
    expect(metaValue(app, 'firebase_messaging_auto_init_enabled')).toBe('false');
    expect(app['meta-data']).toHaveLength(BASE_SDK_METADATA.length);
  });

  it('leaves the Safe Browsing setting and other entries as they were', () => {
    const safeBrowsing = {
      $: {
        'android:name': 'android.webkit.WebView.EnableSafeBrowsing',
        'android:value': 'true',
      },
    };
    const app: Application = { $: {}, 'meta-data': [safeBrowsing] };

    configureManifest(app);

    expect(app['meta-data']).toContainEqual(safeBrowsing);
  });
});

describe('the generated Android manifest', () => {
  let app: Application;
  beforeAll(async () => {
    app = await generatedApplication();
  }, 60_000);

  it('carries Firebase Messaging auto-init off', () => {
    expect(metaValue(app, 'firebase_messaging_auto_init_enabled')).toBe('false');
  });

  it('carries the WebView metrics opt-out on', () => {
    expect(metaValue(app, 'android.webkit.WebView.MetricsOptOut')).toBe('true');
  });

  it('does not set Safe Browsing', () => {
    expect(metaValue(app, 'android.webkit.WebView.EnableSafeBrowsing')).toBeUndefined();
  });
});
