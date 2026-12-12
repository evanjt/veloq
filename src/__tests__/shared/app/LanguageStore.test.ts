import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import { AppState } from 'react-native';
import { i18n, initialiseI18n } from '@/i18n';
import {
  SYSTEM_LANGUAGE,
  followPlatformLanguage,
  initialiseLanguage,
  resolveLanguageToLocale,
  startLanguageFollower,
  useLanguageStore,
  getAvailableLanguages,
  getEnglishVariantValue,
  isEnglishVariant,
  isLanguageVariant,
} from '@/shared/app/LanguageStore';

jest.mock('@/shared/app/appLocale', () => ({
  readPlatformLanguage: () => mockPlatform.tag,
  readSystemLocales: () => mockPlatform.system,
  writePlatformLanguage: (tag: string) => {
    mockPlatform.writes.push(tag);
    mockPlatform.tag = tag;
  },
}));

jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));

const mockPlatform: { tag: string | null; system: string[] | null; writes: string[] } = {
  tag: null,
  system: null,
  writes: [],
};

const STORAGE_KEY = 'veloq-language-preference';

const mockGetLocales = Localization.getLocales as jest.Mock;

function phoneSpeaks(languageTag: string) {
  mockGetLocales.mockReturnValue([{ languageTag, languageCode: languageTag.split('-')[0] }]);
}

function relaunch() {
  useLanguageStore.setState({ language: null, isInitialised: false });
}

function resetPlatform() {
  mockPlatform.tag = null;
  mockPlatform.system = null;
  mockPlatform.writes = [];
}

// Every describe below shares one platform mock, and a case that sets the phone's list leaves it
// set, so each test starts from the same platform state whichever describe it belongs to.
beforeEach(resetPlatform);

describe('languageFollowsSystem', () => {
  /**
   * Scenario: an athlete installs on an English phone and later switches the phone to German, or
   * picks a language for the app alone in the platform's own per-app language setting.
   *
   * Expected behaviour: a new install follows the phone, at launch and on every return to the
   * foreground, until a language is picked in the app. An install that saved the phone's language
   * at its first launch moves to following the phone once; a pick that differs from the phone stays.
   * Where the platform keeps a per-app language, the app writes its choice there and adopts one made
   * there, so the two settings never disagree.
   */

  // No engine is open, as on a signed-out launch: settings read and write AsyncStorage.

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(async () => {
    await AsyncStorage.clear();
    relaunch();
    phoneSpeaks('en-GB');
  });

  describe('a new install follows the phone', () => {
    it('stores the system choice rather than the language it detected', async () => {
      const locale = await initialiseLanguage();

      expect(locale).toBe('en-GB');
      expect(useLanguageStore.getState().language).toBe(SYSTEM_LANGUAGE);
      expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe(SYSTEM_LANGUAGE);
    });

    it('speaks German at the next launch after the phone moves to German', async () => {
      await initialiseLanguage();
      phoneSpeaks('de-DE');
      relaunch();

      expect(await initialiseLanguage()).toBe('de-DE');
    });

    it('speaks German on return to the foreground after the phone moves to German', async () => {
      await initialiseLanguage();
      await i18n.changeLanguage('en-GB');
      phoneSpeaks('de-DE');

      await followPlatformLanguage();

      expect(i18n.language).toBe('de-DE');
      expect(useLanguageStore.getState().language).toBe(SYSTEM_LANGUAGE);
    });

    it('keeps an explicit pick when the phone moves', async () => {
      await initialiseLanguage();
      await useLanguageStore.getState().setLanguage('fr');
      phoneSpeaks('de-DE');

      await followPlatformLanguage();
      expect(i18n.language).toBe('fr');
      relaunch();
      expect(await initialiseLanguage()).toBe('fr');
    });

    it('goes back to following the phone when System is picked', async () => {
      await initialiseLanguage();
      await useLanguageStore.getState().setLanguage('fr');
      phoneSpeaks('ja');

      await useLanguageStore.getState().setLanguage(SYSTEM_LANGUAGE);

      expect(i18n.language).toBe('ja');
      expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe(SYSTEM_LANGUAGE);
    });

    it('re-reads the phone when the app returns to the foreground', async () => {
      const listeners: ((state: string) => void)[] = [];
      const spy = jest
        .spyOn(AppState, 'addEventListener')
        .mockImplementation((_event, listener) => {
          listeners.push(listener as (state: string) => void);
          return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
        });
      await initialiseLanguage();
      const stop = startLanguageFollower();
      phoneSpeaks('it');

      listeners.forEach((listener) => listener('active'));
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(i18n.language).toBe('it');
      stop();
      spy.mockRestore();
    });
  });

  describe('an install that saved its first-launch detection', () => {
    it('moves to following the phone when the saved language is the phone language', async () => {
      await AsyncStorage.setItem(STORAGE_KEY, 'en-GB');

      await initialiseLanguage();

      expect(useLanguageStore.getState().language).toBe(SYSTEM_LANGUAGE);
      expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe(SYSTEM_LANGUAGE);
    });

    it('keeps a dialect that differs from the phone as an explicit pick', async () => {
      phoneSpeaks('de-DE');
      await AsyncStorage.setItem(STORAGE_KEY, 'de-CH');

      expect(await initialiseLanguage()).toBe('de-CH');
      expect(useLanguageStore.getState().language).toBe('de-CH');
    });

    vaultIt('keeps English (AU) on a British phone as an explicit pick', async () => {
      await AsyncStorage.setItem(STORAGE_KEY, 'en-AU');

      expect(await initialiseLanguage()).toBe('en-AU');
      expect(useLanguageStore.getState().language).toBe('en-AU');
    });

    it('moves once, so the phone language picked later stays a pick', async () => {
      await initialiseLanguage();
      await useLanguageStore.getState().setLanguage('en-GB');
      relaunch();

      await initialiseLanguage();

      expect(useLanguageStore.getState().language).toBe('en-GB');
    });
  });

  describe('where the platform keeps a per-app language', () => {
    beforeEach(() => {
      mockPlatform.tag = '';
      mockPlatform.system = ['en-GB'];
    });

    it('writes an in-app pick to the platform, and clears it for System', async () => {
      await initialiseLanguage();

      await useLanguageStore.getState().setLanguage('de-CH');
      expect(mockPlatform.tag).toBe('de-CH');

      await useLanguageStore.getState().setLanguage(SYSTEM_LANGUAGE);
      expect(mockPlatform.tag).toBe('');
    });

    it('resolves System from the phone list, not the per-app language it is clearing', async () => {
      await initialiseLanguage();
      await useLanguageStore.getState().setLanguage('fr');
      // The process keeps the per-app locale until the configuration change lands.
      phoneSpeaks('fr');

      await useLanguageStore.getState().setLanguage(SYSTEM_LANGUAGE);

      expect(i18n.language).toBe('en-GB');
    });

    it('writes an existing pick to the platform at the first launch that can', async () => {
      await AsyncStorage.setItem(STORAGE_KEY, 'de-CH');

      await initialiseLanguage();

      expect(mockPlatform.tag).toBe('de-CH');
    });

    it('adopts a language picked in the platform settings', async () => {
      await initialiseLanguage();
      mockPlatform.tag = 'it';

      await followPlatformLanguage();

      expect(useLanguageStore.getState().language).toBe('it');
      expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe('it');
      expect(i18n.language).toBe('it');
    });

    it('adopts the platform going back to the phone language', async () => {
      await initialiseLanguage();
      await useLanguageStore.getState().setLanguage('pl');
      mockPlatform.tag = '';

      await followPlatformLanguage();

      expect(useLanguageStore.getState().language).toBe(SYSTEM_LANGUAGE);
      expect(i18n.language).toBe('en-GB');
    });

    it('adopts a platform pick made while the app was not running', async () => {
      await initialiseLanguage();
      mockPlatform.tag = 'de-AT';
      relaunch();

      expect(await initialiseLanguage()).toBe('de-DE');
      expect(useLanguageStore.getState().language).toBe('de-DE');
    });

    it('writes a restored choice to the platform rather than undoing it', async () => {
      await initialiseLanguage();
      await AsyncStorage.setItem(STORAGE_KEY, 'nl');
      relaunch();

      expect(await initialiseLanguage()).toBe('nl');
      expect(mockPlatform.tag).toBe('nl');
    });

    vaultIt('writes nothing when the two already agree', async () => {
      await initialiseLanguage();
      mockPlatform.writes = [];

      await followPlatformLanguage();
      relaunch();
      await initialiseLanguage();

      expect(mockPlatform.writes).toEqual([]);
    });
  });

  describe('resolveLanguageToLocale', () => {
    vaultIt('resolves System to the phone language', () => {
      phoneSpeaks('pt-BR');
      expect(resolveLanguageToLocale(SYSTEM_LANGUAGE)).toBe('pt-BR');
    });
  });
});

describe('languageStore', () => {
  /**
   * LanguageStore Tests
   *
   * Focus: Bug-catching edge cases over coverage metrics
   * Uses real i18next integration (not mocked) to catch configuration bugs.
   *
   * - Locale resolution logic
   * - Swiss dialect handling
   * - Language-only vs full locale
   * - First launch detection
   * - English variant edge cases
   */

  describe('LanguageStore', () => {
    beforeEach(async () => {
      // Reset store to initial state
      useLanguageStore.setState({
        language: null,
        isInitialised: false,
      });
      await AsyncStorage.clear();
      jest.clearAllMocks();

      // Reset device locale to default
      mockGetLocales.mockReturnValue([
        { languageTag: 'en-US', languageCode: 'en', regionCode: 'US' },
      ]);
    });

    // ============================================================
    // LOCALE RESOLUTION LOGIC
    // ============================================================

    describe('resolveLanguageToLocale()', () => {
      it('returns device locale when language is null', () => {
        mockGetLocales.mockReturnValue([
          { languageTag: 'de-DE', languageCode: 'de', regionCode: 'DE' },
        ]);

        const result = resolveLanguageToLocale(null);
        expect(result).toBe('de-DE');
      });

      vaultIt('returns en-GB for unknown language', () => {
        expect(resolveLanguageToLocale('xyz')).toBe('en-GB');
        expect(resolveLanguageToLocale('invalid-locale')).toBe('en-GB');
        expect(resolveLanguageToLocale('')).toBe('en-GB');
      });
    });

    // ============================================================
    // INITIALISATION
    // ============================================================

    describe('initialiseLanguage()', () => {
      vaultIt('loads saved preference from AsyncStorage', async () => {
        await AsyncStorage.setItem(STORAGE_KEY, 'de-CH');

        const result = await initialiseLanguage();

        expect(result).toBe('de-CH');
        expect(useLanguageStore.getState().language).toBe('de-CH');
        expect(useLanguageStore.getState().isInitialised).toBe(true);
      });

      vaultIt('follows the device locale on first launch and saves that it follows', async () => {
        mockGetLocales.mockReturnValue([
          { languageTag: 'en-AU', languageCode: 'en', regionCode: 'AU' },
        ]);

        const result = await initialiseLanguage();

        expect(result).toBe('en-AU');
        expect(useLanguageStore.getState().language).toBe(SYSTEM_LANGUAGE);

        const saved = await AsyncStorage.getItem(STORAGE_KEY);
        expect(saved).toBe(SYSTEM_LANGUAGE);
      });

      it('handles language-only saved values (old format)', async () => {
        await AsyncStorage.setItem(STORAGE_KEY, 'de');

        const result = await initialiseLanguage();

        // 'de' is not a full locale - resolves to 'de-DE' via fallback
        expect(result).toBe('de-DE');
        expect(useLanguageStore.getState().language).toBe('de');
      });
    });

    // ============================================================
    // ENGLISH VARIANT HANDLING
    // ============================================================

    describe('English Variant Functions', () => {
      describe('isEnglishVariant()', () => {
        vaultIt('returns true for English values', () => {
          expect(isEnglishVariant('en')).toBe(true);
          expect(isEnglishVariant('en-US')).toBe(true);
          expect(isEnglishVariant('en-AU')).toBe(true);
          expect(isEnglishVariant('en-GB')).toBe(true);
        });

        vaultIt('returns false for non-English values', () => {
          expect(isEnglishVariant('de')).toBe(false);
          expect(isEnglishVariant('de-CH')).toBe(false);
          expect(isEnglishVariant('fr')).toBe(false);
          expect(isEnglishVariant(null)).toBe(false);
        });
      });

      describe('getEnglishVariantValue()', () => {
        it('returns device locale for null when device is English', () => {
          mockGetLocales.mockReturnValue([
            { languageTag: 'en-AU', languageCode: 'en', regionCode: 'AU' },
          ]);

          expect(getEnglishVariantValue(null)).toBe('en-AU');
        });

        it('returns en-GB for null when device is non-English', () => {
          mockGetLocales.mockReturnValue([
            { languageTag: 'de-DE', languageCode: 'de', regionCode: 'DE' },
          ]);

          expect(getEnglishVariantValue(null)).toBe('en-GB');
        });

        it('resolves "en" to device regional variant', () => {
          mockGetLocales.mockReturnValue([
            { languageTag: 'en-AU', languageCode: 'en', regionCode: 'AU' },
          ]);

          expect(getEnglishVariantValue('en')).toBe('en-AU');
        });
      });
    });

    // ============================================================
    // LANGUAGE VARIANT HELPERS
    // ============================================================

    describe('isLanguageVariant()', () => {
      vaultIt('matches regional variants', () => {
        expect(isLanguageVariant('de-CH', 'de')).toBe(true);
        expect(isLanguageVariant('en-AU', 'en')).toBe(true);
        expect(isLanguageVariant('pt-BR', 'pt')).toBe(true);
      });

      vaultIt('returns false for non-matching languages', () => {
        expect(isLanguageVariant('de-CH', 'en')).toBe(false);
        expect(isLanguageVariant('fr', 'de')).toBe(false);
      });
    });

    // ============================================================
    // AVAILABLE LANGUAGES
    // ============================================================

    describe('getAvailableLanguages()', () => {
      vaultIt('includes German with Swiss dialect variants', () => {
        const groups = getAvailableLanguages();
        const german = groups[0].languages.find((l) => l.value === 'de');

        expect(german?.variants?.some((v) => v.value === 'de-CH')).toBe(true);
      });
    });

    // ============================================================
    // DEVICE LOCALE MAPPING
    // ============================================================

    // ============================================================
    // EDGE CASES
    // ============================================================

    describe('Edge Cases', () => {
      vaultIt('handles empty locales array from device', () => {
        mockGetLocales.mockReturnValue([]);

        // Should not crash and use fallback
        const result = resolveLanguageToLocale(null);
        expect(result).toBeDefined();
      });
    });
  });

  describe('device locales reach a selectable picker entry', () => {
    const selectedEntries = (language: string): number => {
      const rows = getAvailableLanguages().flatMap((group) => group.languages);
      let selected = 0;
      for (const row of rows) {
        if (row.variants) {
          selected += row.variants.filter((variant) => variant.value === language).length;
        } else if (row.value === language) {
          selected += 1;
        }
      }
      return selected;
    };

    const deviceTags: [string, string][] = [
      ['es-US', 'es'],
      ['es-UY', 'es'],
      ['es-EC', 'es'],
      ['es-CR', 'es'],
      ['es-BO', 'es'],
      ['es', 'es'],
      ['es-MX', 'es'],
      ['es-ES', 'es'],
      ['en-NZ', 'en'],
      ['pt-PT', 'pt'],
      ['pt-BR', 'pt'],
      ['de-AT', 'de'],
      ['de-CH', 'de'],
      ['fr-CA', 'fr'],
      ['zh-Hans-CN', 'zh'],
    ];

    it.each(deviceTags)(
      '%s resolves to a value the picker can select',
      async (languageTag, languageCode) => {
        (Localization.getLocales as jest.Mock).mockReturnValue([{ languageTag, languageCode }]);
        useLanguageStore.setState({ language: null, isInitialised: false });
        await AsyncStorage.clear();

        const locale = await initialiseLanguage();

        expect(selectedEntries(locale)).toBe(1);
      }
    );

    it('migrates a saved neutral es to the Español default variant', async () => {
      await AsyncStorage.clear();
      await AsyncStorage.setItem(STORAGE_KEY, 'es');
      useLanguageStore.setState({ language: null, isInitialised: false });

      const locale = await initialiseLanguage();

      expect(locale).toBe('es-419');
      expect(useLanguageStore.getState().language).toBe('es-419');
      expect(await AsyncStorage.getItem(STORAGE_KEY)).toBe('es-419');
    });
  });
});
