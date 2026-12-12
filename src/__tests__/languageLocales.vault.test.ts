import { SUPPORTED_LOCALES } from '@/i18n/types';
import { getAvailableLanguages, languageLabel } from '@/shared/app/LanguageStore';
import { MIRRORS, captureLocales, uniqueStoreLocales } from '../../scripts/store/store-locales';

const appConfig = require('../../app.config.js');

const strings = require('../plugins/nativeStrings.js');

const localeConfig = require('../plugins/with-android-locale-config.js');

type Plugin = string | [string, Record<string, unknown>];

type ResolvedConfig = {
  ios?: { infoPlist?: Record<string, unknown> };
  plugins?: Plugin[];
};

const resolved: ResolvedConfig = appConfig({
  config: JSON.parse(JSON.stringify(jest.requireActual('../../app.json').expo)),
});

function pluginProps(name: string): Record<string, unknown> | undefined {
  const entry = resolved.plugins?.find((p) => (Array.isArray(p) ? p[0] : p) === name);
  return Array.isArray(entry) ? entry[1] : undefined;
}

const pickerLocales = getAvailableLanguages()
  .flatMap((group) => group.languages)
  .flatMap((lang) => (lang.variants ? lang.variants.map((v) => v.value) : [lang.value]));

function pickerValues(): string[] {
  return getAvailableLanguages()
    .flatMap((group) => group.languages)
    .flatMap((lang) => (lang.variants ? lang.variants.map((v) => v.value) : [lang.value]));
}

describe('appLanguageDeclaration', () => {
  /**
   * Scenario: the platform's own per-app language setting offers only the languages the build
   * declares. iOS reads `CFBundleLocalizations`; Android 13 and later lists an app under App
   * languages only when its manifest points at a locale config.
   *
   * Expected behaviour: both declarations are generated from the locales the app ships, so every
   * language the in-app picker offers, Swiss German and Spanish (Spain) among them, can be chosen in
   * the platform setting too, and no hand-written list sits beside them to drift.
   */

  // The app config over app.json, as prebuild receives it before any plugin runs.

  /** Every value a tap in the in-app picker can store. */

  describe('the iOS bundle localisations', () => {
    const declared = (
      pluginProps('expo-localization')?.supportedLocales as { ios?: string[] } | undefined
    )?.ios;

    it('are handed to expo-localization from the shipped locales', () => {
      const shipped = SUPPORTED_LOCALES.flatMap(
        (locale) => strings.PLATFORM_LOCALES[locale].apple as string[]
      );
      expect([...(declared ?? [])].sort()).toEqual([...new Set(shipped)].sort());
    });

    it.each(pickerLocales)('declare %s', (locale) => {
      const apple: string[] = strings.PLATFORM_LOCALES[locale].apple;
      for (const language of apple) expect(declared).toContain(language);
    });

    it('are not also hand-written into the Info.plist', () => {
      expect(resolved.ios?.infoPlist?.CFBundleLocalizations).toBeUndefined();
    });
  });

  describe('the Android locale config', () => {
    it('is applied by the app config', () => {
      const names = resolved.plugins?.map((p) => (Array.isArray(p) ? p[0] : p));
      expect(names).toContain('./src/plugins/with-android-locale-config');
    });

    it.each(pickerLocales)('lists %s', (locale) => {
      expect(localeConfig.localeConfigXml()).toContain(`<locale android:name="${locale}"/>`);
    });

    it('lists only locales the picker can show as chosen', () => {
      const listed = [...localeConfig.localeConfigXml().matchAll(/android:name="([^"]+)"/g)].map(
        (m) => m[1]
      );
      expect(listed.sort()).toEqual([...pickerLocales].sort());
    });

    it('is named by the application element', () => {
      const manifest = {
        manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] },
      };
      const out = localeConfig.pointAtLocaleConfig(manifest);
      expect(out.manifest.application[0].$['android:localeConfig']).toBe('@xml/locales_config');
    });
  });
});

describe('languageLabel', () => {
  it('names a variant with its base language', () => {
    expect(languageLabel('en-AU')).toEqual({ label: 'English (AU)', isDialect: true });
    expect(languageLabel('de-CH')).toEqual({ label: 'Deutsch (CH)', isDialect: true });
    expect(languageLabel('en-GB')).toEqual({ label: 'English (GB)', isDialect: false });
  });

  it('names a language with no variants by its own label', () => {
    expect(languageLabel('fr')).toEqual({ label: 'Français', isDialect: false });
  });

  it('falls back to the base language for a legacy code matched by prefix', () => {
    expect(languageLabel('fr-FR')).toEqual({ label: 'Français', isDialect: false });
    expect(languageLabel('en-NZ')).toEqual({ label: 'English', isDialect: false });
  });

  it('falls back to English for an unknown or missing code', () => {
    expect(languageLabel('xx')).toEqual({ label: 'English', isDialect: false });
    expect(languageLabel(null)).toEqual({ label: 'English', isDialect: false });
  });
});

/**
 * Scenario: the store screenshot run captures the app once per language and
 * installs each set into every store locale that shows it. A store locale no
 * capture covers keeps whatever the store last held, and a capture that asks
 * the app for a language its picker does not offer is taken in the wrong one.
 *
 * Expected behaviour: every Play and App Store locale is installed from exactly
 * one capture, en-CA on the App Store included, a mirror is never captured on
 * its own, and every capture selects a language the app's picker offers.
 */

describe('captureLocales', () => {
  const captures = captureLocales();

  it.each(['android', 'ios'] as const)('installs every %s store locale from one capture', (p) => {
    const installed = captures.flatMap((c) => c[p]);
    expect([...installed].sort()).toEqual([...uniqueStoreLocales(p)].sort());
    expect(new Set(installed).size).toBe(installed.length);
  });

  it('fills the App Store English (Canada) listing, which no app locale stands behind', () => {
    expect(captures.find((c) => c.ios.includes('en-CA'))?.play).toBe('en-US');
  });

  it('captures a mirror only through the locale it mirrors', () => {
    const mirrored = Object.values(MIRRORS).flat();
    expect(captures.map((c) => c.play).filter((p) => mirrored.includes(p))).toEqual([]);
    expect(captures.find((c) => c.play === 'en-AU')?.android).toEqual(['en-AU', 'en-GB']);
  });

  it('selects a language the app picker offers, in the store locale own variant', () => {
    const offered = pickerValues();
    for (const capture of captures) expect(offered).toContain(capture.app);
    const app = Object.fromEntries(captures.map((c) => [c.play, c.app]));
    expect(app).toMatchObject({
      'es-ES': 'es-ES',
      'es-419': 'es-419',
      'pt-PT': 'pt',
      'de-DE': 'de-DE',
    });
  });
});
