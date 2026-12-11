/**
 * Translation Completeness Test
 *
 * This test ensures:
 * 1. All resolved locales have the same keys as the reference locale (en-GB)
 * (Keys used in source are checked by scripts/lint-translation-keys.mjs.)
 *
 * It helps identify missing translations and track progress for new languages.
 *
 * Run with: npx jest translations.test.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import acceptedIdenticalValues from './acceptedIdenticalValues.json';
import { resolvedLocale } from './resolvedLocale';
import { LOCALE_FALLBACKS, type SupportedLocale } from '../../i18n/types';

// Reference locale (the source of truth)
const REFERENCE_LOCALE = 'en-GB';

// Path to locales directory
const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');

/**
 * Recursively get all keys from a nested object
 */
function getAllKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];

  for (const key of Object.keys(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    const value = obj[key];

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      keys.push(...getAllKeys(value as Record<string, unknown>, fullKey));
    } else {
      keys.push(fullKey);
    }
  }

  return keys;
}

/**
 * Get value at a dot-notation path in an object
 */
function getValueAtPath(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }

  return current;
}

/**
 * Load the strings visible after the locale's fallback chain.
 */
function loadLocale(locale: string): Record<string, unknown> | null {
  const filePath = path.join(LOCALES_DIR, `${locale}.json`);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return resolvedLocale(locale);
}

/**
 * The bundle as the file holds it, before any fallback chain fills a key in.
 */
function rawLocale(locale: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf-8'));
}

/**
 * Get all available locale files
 */
function getAvailableLocales(): string[] {
  if (!fs.existsSync(LOCALES_DIR)) {
    return [];
  }
  return fs
    .readdirSync(LOCALES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace('.json', ''));
}

/** The language a locale tag belongs to: the part before its region or script. */
function languageOf(locale: string): string {
  return locale.split('-')[0];
}

/**
 * The keys a locale's fallback chain fills from a bundle in another language. The chain's steps
 * in the locale's own language count as its translation; any other step supplies the key in a
 * different language, which the locale shows under its own name.
 */
function keysFilledFromOtherLanguage(locale: string, referenceKeys: string[]): string[] {
  const language = languageOf(locale);
  // The table's chain for this locale: resolveLocaleChain maps a bare es to es-419, which is not what es reads.
  const chain: SupportedLocale[] = LOCALE_FALLBACKS[locale] ?? [locale as SupportedLocale];
  const ownLanguageSteps = chain.filter(
    (step) => languageOf(step) === language && fs.existsSync(path.join(LOCALES_DIR, `${step}.json`))
  );
  const held = new Set(ownLanguageSteps.flatMap((step) => getAllKeys(rawLocale(step))));
  return referenceKeys.filter((key) => !held.has(key));
}

/** The reference bundle, or a throw naming the missing file, so no describe branches on it. */
function referenceLocale(): Record<string, unknown> {
  const data = loadLocale(REFERENCE_LOCALE);
  if (!data) {
    throw new Error(`Reference locale ${REFERENCE_LOCALE}.json not found in ${LOCALES_DIR}`);
  }
  return data;
}

const ENGLISH_LOCALES = ['en-AU', 'en-GB', 'en-US'];

vaultTest('reference locale exists', () => {
  expect(loadLocale(REFERENCE_LOCALE)).not.toBeNull();
});

describe('Translation Completeness', () => {
  const referenceKeys = getAllKeys(referenceLocale());
  const availableLocales = getAvailableLocales();

  test(`Reference locale (${REFERENCE_LOCALE}) should have translations`, () => {
    expect(referenceKeys.length).toBeGreaterThan(0);
  });

  // Each non-reference locale must resolve every reference key.
  test.each(availableLocales.filter((l) => l !== REFERENCE_LOCALE))(
    '%s exists and has every reference key',
    (locale) => {
      const localeData = loadLocale(locale);
      expect(localeData).not.toBeNull();

      const localeKeys = getAllKeys(localeData as Record<string, unknown>);
      const missingKeys = referenceKeys.filter((key) => !localeKeys.includes(key));
      expect(missingKeys).toEqual([]);
    }
  );

  // Key parity above reads the fallback chain, so a key the locale lacks passes from English.
  // Here each key must be held by the locale's own file or a same-language step of its chain.
  test.each(availableLocales.filter((l) => l !== REFERENCE_LOCALE))(
    '%s holds every reference key in its own language',
    (locale) => {
      expect(keysFilledFromOtherLanguage(locale, referenceKeys)).toEqual([]);
    }
  );

  // A key deleted from the reference bundle stays in a locale's own file unless something names it.
  // A plural form a language selects (`_few`, `_many`) counts as its base key, which the reference
  // bundle holds under the forms English uses.
  vaultTest.each(availableLocales.filter((l) => l !== REFERENCE_LOCALE))(
    '%s has no key the reference locale lacks',
    (locale) => {
      const stripPlural = (key: string) => key.replace(PLURAL_SUFFIX, '');
      const referenceBases = new Set(referenceKeys.map(stripPlural));
      const ownKeys = getAllKeys(rawLocale(locale));
      expect(ownKeys.filter((key) => !referenceBases.has(stripPlural(key)))).toEqual([]);
    }
  );

  // An empty value keeps its key, so key parity passes and the screen renders a blank label.
  test.each(availableLocales)('%s gives every key a non-empty string', (locale) => {
    const localeData = loadLocale(locale) as Record<string, unknown>;
    const blank = getAllKeys(localeData).filter((key) => {
      const value = getValueAtPath(localeData, key);
      return typeof value !== 'string' || value.trim().length === 0;
    });
    expect(blank).toEqual([]);
  });

  // Placeholders and plural forms per locale belong to the locale bundle guard, which reads each
  // bundle without the English fallback filling a missing form in.

  vaultTest.each(availableLocales.filter((l) => !ENGLISH_LOCALES.includes(l)))(
    '%s translates every leaf or records why its en-US value is accepted',
    (locale) => {
      const reference = loadLocale('en-US') as Record<string, unknown>;
      const localeData = loadLocale(locale) as Record<string, unknown>;
      const copied = getAllKeys(localeData).filter(
        (key) => getValueAtPath(localeData, key) === getValueAtPath(reference, key)
      );
      const accepted: Record<string, string> =
        acceptedIdenticalValues[locale as keyof typeof acceptedIdenticalValues] ?? {};
      expect(copied.filter((key) => !accepted[key]?.trim())).toEqual([]);
    }
  );

  vaultTest.each(availableLocales.filter((l) => !ENGLISH_LOCALES.includes(l)))(
    '%s accepts only live leaves identical to en-US',
    (locale) => {
      const reference = loadLocale('en-US') as Record<string, unknown>;
      const localeData = loadLocale(locale) as Record<string, unknown>;
      const accepted: Record<string, string> =
        acceptedIdenticalValues[locale as keyof typeof acceptedIdenticalValues] ?? {};
      const stale = Object.keys(accepted).filter((key) => {
        const value = getValueAtPath(localeData, key);
        return typeof value !== 'string' || value !== getValueAtPath(reference, key);
      });
      expect(stale).toEqual([]);
    }
  );
});

// Strings that stay singular-form because something other than i18next resolves them. Each needs its reason.
const BARE_COUNT_ALLOWLIST: Record<string, string> = {
  'notifications.activityBody.sectionPrCount':
    'The engine reads the stored template and substitutes the count itself, with no plural lookup.',
  'notifications.activityBody.sectionPrMany':
    'The engine reads the stored template and substitutes the count itself, with no plural lookup.',
};

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

describe('Count strings carry plural forms', () => {
  const availableLocales = getAvailableLocales();
  vaultTest.each(availableLocales)(
    '%s has no {{count}} string without a plural suffix',
    (locale) => {
      const data = loadLocale(locale) as Record<string, unknown>;
      const bare = getAllKeys(data).filter((key) => {
        const value = getValueAtPath(data, key);
        return (
          typeof value === 'string' &&
          value.includes('{{count}}') &&
          !PLURAL_SUFFIX.test(key) &&
          !BARE_COUNT_ALLOWLIST[key]
        );
      });
      expect(bare).toEqual([]);
    }
  );
});

// The Linked devices switch's description is read before the feature is turned on, so it names the reach the link has.
describe('Linked devices reach', () => {
  vaultTest(
    'en-GB says the linked browser works on the same Wi-Fi and on most other networks',
    () => {
      const blurb = getValueAtPath(referenceLocale(), 'experimental.remoteLink.blurb');
      expect(blurb).toEqual(expect.stringContaining('most other networks'));
    }
  );
});

// Export for use in other scripts
export { getAllKeys, getValueAtPath, loadLocale, getAvailableLocales };
