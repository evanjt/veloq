import { resolvedLocale } from './resolvedLocale';
import * as fs from 'fs';
import * as path from 'path';
import enGB from '@/i18n/locales/en-GB.json';
import { ACTIVITY_TYPES } from '@/shared/native/sportTaxonomy.generated';
import { LOCALE_FALLBACKS, type SupportedLocale } from '../../i18n/types';

const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

function flatten(node: unknown, path: string[] = []): [string, string][] {
  if (typeof node === 'string') return [[path.join('.'), node]];
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) =>
    flatten(v, [...path, k])
  );
}

const PLACEHOLDERS: Record<string, string[]> = {
  diffTotals: ['{{current}}', '{{proposed}}'],
  diffBreakdown: ['{{new}}', '{{changed}}', '{{gone}}'],
  diffUnchanged_other: ['{{count}}'],
  diffNoneKept_other: ['{{count}}'],
};

const localesCutoverStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function cardOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).whatsNew.v040 as Record<string, string>;
}

interface DestructiveMessage {
  key: string;
  /** What the call site passes, and so what the message must show. */
  params: string[];
  /** Locales whose wording waits on a decision, with the reason. */
  pending?: Record<string, string>;
}

const DESTRUCTIVE_MESSAGES: DestructiveMessage[] = [
  {
    key: 'recording.resumePreviousMessage',
    params: ['startTime', 'duration'],
  },
  { key: 'namedCorridors.deleteConfirm', params: ['name'] },
  { key: 'sections.deleteSectionConfirm', params: ['name'] },
  { key: 'recording.library.deleteConfirmMessage', params: ['sport', 'startTime'] },
];

function loadLocale(locale: string): Record<string, unknown> {
  return resolvedLocale(locale);
}

function forms(bundle: Record<string, unknown>, key: string): [string, string][] {
  const parts = key.split('.');
  const leaf = parts.pop() as string;
  let node: unknown = bundle;
  for (const part of parts) node = (node as Record<string, unknown> | undefined)?.[part];
  const parent = (node ?? {}) as Record<string, unknown>;
  return Object.entries(parent)
    .filter(([name]) => name === leaf || name.startsWith(`${leaf}_`))
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([name, text]) => [[...parts, name].join('.'), text]);
}

function missingParams(text: string, params: string[]): string[] {
  return params.filter((param) => !text.includes(`{{${param}}}`));
}

const cases = DESTRUCTIVE_MESSAGES.flatMap((message) =>
  locales.map((locale) => [locale, message.key, message] as const)
);

const PLACEHOLDERSElevationBackfillStrings: Record<string, string[]> = {
  elevationBackfillProgress: ['{{completed}}', '{{total}}'],
};

const localesElevationBackfillStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function settingsOf(locale: string): Record<string, string> {
  return resolvedLocale(locale).settings as unknown as Record<string, string>;
}

const enAU = resolvedLocale('en-AU');

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1]).sort();
}

const au = new Map(flatten(enAU));

const gb = new Map(flatten(enGB));

const voiced = [...au.entries()].filter(([key, value]) => gb.has(key) && gb.get(key) !== value);

const PLACEHOLDERSPreviewStrings: Record<string, string[]> = {
  previewAreaFallback: ['{{letter}}'],
  previewAreaVisits_one: ['{{count}}'],
  previewAreaVisits_other: ['{{count}}'],
  previewAreaSections_one: ['{{count}}'],
  previewAreaSections_other: ['{{count}}'],
  previewAreaRoutes_one: ['{{count}}'],
  previewAreaRoutes_other: ['{{count}}'],
  sectionMaxLength: ['{{distance}}'],
  sectionSameTraffic: ['{{value}}'],
  previewRunning_one: ['{{count}}'],
  previewRunning_other: ['{{count}}'],
  previewUnchanged_one: ['{{count}}'],
  previewUnchanged_other: ['{{count}}'],
  previewChanged_one: ['{{count}}'],
  previewChanged_other: ['{{count}}'],
  previewNew_one: ['{{count}}'],
  previewNew_other: ['{{count}}'],
  previewGone_one: ['{{count}}'],
  previewGone_other: ['{{count}}'],
  previewPoolCost_one: ['{{count}}', '{{duration}}'],
  previewPoolCost_other: ['{{count}}', '{{duration}}'],
  previewPoolUnreadable_one: ['{{count}}'],
  previewPoolUnreadable_other: ['{{count}}'],
  sectionParamRange: ['{{min}}', '{{max}}'],
};

const localesPreviewStrings = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function blockOf(locale: string, block: 'settings' | 'sections'): Record<string, string> {
  return resolvedLocale(locale)[block] as Record<string, string>;
}

const REFERENCE_LOCALE = 'en-GB';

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

function loadLocaleTranslations(locale: string): Record<string, unknown> | null {
  const filePath = path.join(LOCALES_DIR, `${locale}.json`);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return resolvedLocale(locale);
}

function rawLocale(locale: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf-8'));
}

function getAvailableLocales(): string[] {
  if (!fs.existsSync(LOCALES_DIR)) {
    return [];
  }
  return fs
    .readdirSync(LOCALES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace('.json', ''));
}

function languageOf(locale: string): string {
  return locale.split('-')[0];
}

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

function referenceLocale(): Record<string, unknown> {
  const data = loadLocaleTranslations(REFERENCE_LOCALE);
  if (!data) {
    throw new Error(`Reference locale ${REFERENCE_LOCALE}.json not found in ${LOCALES_DIR}`);
  }
  return data;
}

/**
 * The change card reports the cutover in strings. Every locale needs a
 * real translation with the interpolation placeholders intact, otherwise the
 * card reads as English or renders a raw `{{value}}`.
 */

describe('cutover change card strings', () => {
  describe.each(localesCutoverStrings)('%s', (locale) => {
    const card = cardOf(locale);

    it.each(Object.keys(PLACEHOLDERS))('keeps the placeholders of %s', (key) => {
      for (const placeholder of PLACEHOLDERS[key]) {
        expect(card[key]).toContain(placeholder);
      }
    });
  });
});

/**
 * Scenario: a confirmation whose button deletes something is translated, and
 * the translation drops the placeholder that named what goes. The call site
 * still passes the athlete, the count or the date, and the dialog renders
 * without it.
 *
 * Expected behaviour: every locale's form of every destructive message, every
 * plural form included, carries each parameter its call site passes. A locale
 * that cannot yet is named below with the reason, and stops being excused the
 * moment it carries them.
 */

/**
 * Listed rather than matched on a pattern, because a key's name does not say
 * that its button deletes. Only messages whose call site names what goes are
 * here: one that passes nothing has no placeholder to lose.
 */

/** The message and each of its plural forms, as `[suffixed key, text]`. */

describe('destructive confirmations name what they delete', () => {
  it.each(cases)('%s %s carries what its call site passes', (locale, key, message) => {
    const found = forms(loadLocale(locale), key);
    expect(found.length).toBeGreaterThan(0);
    const missing = found
      .map(([name, text]) => [name, missingParams(text, message.params)] as const)
      .filter(([, params]) => params.length > 0);

    if (message.pending?.[locale]) {
      // An excused locale that now carries every parameter has outlived its excuse.
      expect(missing.length).toBeGreaterThan(0);
    } else {
      expect(missing).toEqual([]);
    }
  });
});

describe('recording delete confirmation', () => {
  it.each(['en-GB', 'en-AU', 'en-US'])('%s says the activity stays in the library', (locale) => {
    const text = (resolvedLocale(locale).recording as { library: { deleteConfirmMessage: string } })
      .library.deleteConfirmMessage;
    expect(text).toContain('The activity stays in your library');
    expect(text).not.toMatch(/permanent/i);
  });
});

/**
 * The elevation backfill progress count is drawn on the sections list and the
 * background job page. Every locale needs a real translation with its
 * interpolation placeholders intact, otherwise the line reads as English or
 * renders a raw `{{completed}}`.
 */

describe('elevation backfill strings', () => {
  describe.each(localesElevationBackfillStrings)('%s', (locale) => {
    const settings = settingsOf(locale);

    it.each(Object.keys(PLACEHOLDERSElevationBackfillStrings))(
      'keeps the placeholders of %s',
      (key) => {
        for (const placeholder of PLACEHOLDERSElevationBackfillStrings[key]) {
          expect(settings[key]).toContain(placeholder);
        }
      }
    );
  });
});

/**
 * Scenario: en-AU is written as Australian English for fun, tongue in cheek
 * and never mocking. An athlete who picks it reads Australian voice on the
 * screens they see most, and plain British English where a playful word would
 * get in the way of a fact or a decision.
 *
 * Voiced: prose, notices, empty states, celebrations, notifications, widget
 * copy and the message of a confirmation. As en-GB: labels (one or two words,
 * or Title Case), the title and button of every destructive confirmation, and
 * every placeholder. A confirmation still names everything en-GB names.
 *
 * Expected behaviour: a voiced label, a dropped placeholder, a softened
 * warning, a string too long for its layout or a retired slang term fails here.
 *
 * Spelling is not register and is guarded separately: en-GB is British, and
 * Australian and British orthography coincide across these strings.
 */

/**
 * Titles and buttons for an action that loses data. Listed rather than matched
 * on a pattern: a key whose name stops containing "delete" is still destructive.
 */

/**
 * What each voiced confirmation must still name, read off its en-GB wording:
 * the kinds of data it deletes and where they come back from.
 */

/** Short strings that are an empty state or a celebration, not a label. */

/**
 * Not register. en-GB's word names a different thing in Australian English, so
 * keeping it would be a mistranslation: football is a different sport here.
 */

/**
 * One string from each surface an athlete sees most. Each must read as en-AU,
 * so a bundle that falls back to en-GB on these screens fails here.
 */

/** A warning of permanent loss keeps a word as strong as en-GB's. */

/** Words a playful string may not use, because the rest of the UI does not. */

/** One or two words, or every word capitalised: a label rather than prose. */

describe('en-AU register', () => {
  it('carries exactly the placeholders en-GB carries', () => {
    const offenders = voiced
      .filter(([key, value]) => {
        const expected = placeholders(gb.get(key) ?? '');
        return placeholders(value).join(',') !== expected.join(',');
      })
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });
});

/**
 * The detection preview ships thirty-six settings strings and two section
 * metric labels. Every locale needs a real translation with the interpolation
 * placeholders intact, otherwise the screen reads as English or renders a raw
 * `{{count}}`.
 */

describe('detection preview strings', () => {
  describe.each(localesPreviewStrings)('%s', (locale) => {
    const settings = blockOf(locale, 'settings');

    it.each(Object.keys(PLACEHOLDERSPreviewStrings))('keeps the placeholders of %s', (key) => {
      for (const placeholder of PLACEHOLDERSPreviewStrings[key]) {
        expect(settings[key]).toContain(placeholder);
      }
    });
  });
});

describe('translations', () => {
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
        const localeData = loadLocaleTranslations(locale);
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

    // An empty value keeps its key, so key parity passes and the screen renders a blank label.
    test.each(availableLocales)('%s gives every key a non-empty string', (locale) => {
      const localeData = loadLocaleTranslations(locale) as Record<string, unknown>;
      const blank = getAllKeys(localeData).filter((key) => {
        const value = getValueAtPath(localeData, key);
        return typeof value !== 'string' || value.trim().length === 0;
      });
      expect(blank).toEqual([]);
    });
  });
});

describe('shared folder restore hint', () => {
  it.each(locales)('%s does not send the athlete to Import backup', (locale) => {
    const { backup } = resolvedLocale(locale) as unknown as { backup: Record<string, string> };
    expect(backup.sharedFolderRestoreHint).not.toContain(backup.importBackup);
  });
});

describe('wellness unprotected line', () => {
  it.each(locales)('%s does not say the days are before the oldest date', (locale) => {
    const { backup } = resolvedLocale(locale) as unknown as { backup: Record<string, string> };
    expect(backup.wellnessUnprotected).toContain('{{date}}');
    expect(backup.wellnessUnprotected).toContain('{{sources}}');
  });

  it('en-GB names the date as the oldest, not a bound', () => {
    expect(enGB.backup.wellnessUnprotected).toContain('the oldest from {{date}}');
    expect(enGB.backup.wellnessUnprotected).not.toContain('before');
  });
});

describe('sport names', () => {
  it('names every sport type the engine declares in en-GB', () => {
    const named = new Set(Object.keys(enGB.activityTypes));
    expect(ACTIVITY_TYPES.filter((type) => !named.has(type))).toEqual([]);
  });
});

describe('stale record sheet strings', () => {
  const placeholdersOf = (text: string) =>
    [...new Set([...text.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]!))].sort();
  const stalePr = (locale: string) =>
    (resolvedLocale(locale) as { insights: { stalePr: Record<string, string> } }).insights.stalePr;

  it.each(
    locales.flatMap((locale) =>
      ['methodology', 'sheetSummary'].map((key) => [locale, key] as const)
    )
  )('%s %s names the same placeholders as en-GB', (locale, key) => {
    expect(placeholdersOf(stalePr(locale)[key]!)).toEqual(
      placeholdersOf(enGB.insights.stalePr[key as 'methodology' | 'sheetSummary'])
    );
  });

  it('en-GB carries the window and the record age the engine applies', () => {
    expect(placeholdersOf(enGB.insights.stalePr.methodology)).toEqual(
      expect.arrayContaining(['age', 'window'])
    );
    expect(placeholdersOf(enGB.insights.stalePr.sheetSummary)).toContain('window');
  });
});
