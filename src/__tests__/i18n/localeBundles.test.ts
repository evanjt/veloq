import { localesToLoad, loadLocale, loadableLocales, ROOT_LOCALE } from '@/i18n/localeBundles';
import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import type { SupportedLocale } from '@/i18n/types';
import { resolvedLocale } from './resolvedLocale';
import { createInstance } from 'i18next';
import acceptedIdenticalJson from './acceptedIdenticalValues.json';

const acceptedIdentical = acceptedIdenticalJson as Record<string, Record<string, string>>;

const PLACEHOLDER_THEN_SIGN = /\{\{\s*\w+\s*\}\}\s?%/;

function literalPercentSigns(node: unknown, path: string, found: string[]): string[] {
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      literalPercentSigns(value, path ? `${path}.${key}` : key, found);
    }
  } else if (typeof node === 'string' && PLACEHOLDER_THEN_SIGN.test(node)) {
    found.push(`${path}: ${node}`);
  }
  return found;
}

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

const BRACKETED_ENDING = /\p{L}\(\p{L}+\)/u;

function bracketedPlurals(node: unknown, path: string, found: string[]): string[] {
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      bracketedPlurals(value, path ? `${path}.${key}` : key, found);
    }
  } else if (typeof node === 'string' && PLURAL_SUFFIX.test(path) && BRACKETED_ENDING.test(node)) {
    found.push(`${path}: ${node}`);
  }
  return found;
}

describe('localeBundlesLoadOnDemand', () => {
  /**
   * Scenario: seventeen locale bundles were static imports built into one
   * `resources` object at module evaluation, so every launch materialised about
   * 1.5 MB of object literals on the JS thread whichever locale the athlete reads.
   *
   * Expected behaviour: a launch loads the athlete's locale, whatever its fallback
   * chain names, and the root. Switching locales loads that one before the switch,
   * so no key reads as itself.
   */

  describe('which locales a launch has to load', () => {
    it('inherits an unchanged regional string from the base bundle', () => {
      const base = loadLocale('en-GB') as { time: { today: string } };
      const variant = loadLocale('en-US') as { time?: { today?: string } };
      expect(variant.time?.today).toBeUndefined();
      expect(base.time.today).toBeTruthy();
      expect(localesToLoad('en-US')).toEqual(['en-US', 'en-GB']);
    });
    it('is the locale, its chain and the root, in consultation order', () => {
      expect(localesToLoad('es-ES')).toEqual(['es-ES', 'es', 'en-GB']);
    });

    it('always ends at the root, so a missing key is read and not shown', () => {
      for (const locale of loadableLocales()) {
        expect(localesToLoad(locale)).toContain(ROOT_LOCALE);
      }
    });

    it('drops a regional tag that has no bundle of its own', () => {
      // `en-NZ` resolves to the Australian file; there is no en-NZ.json.
      expect(localesToLoad('en-NZ')).toEqual(['en-AU', 'en-GB']);
      expect(localesToLoad('es-MX')).toEqual(['es-419', 'es', 'en-GB']);
    });

    it('is the root alone for a locale nothing knows', () => {
      expect(localesToLoad('xx-YY')).toEqual([ROOT_LOCALE]);
    });
  });

  describe('the store a launch leaves behind', () => {
    it('translates into a locale it did not launch with, after the switch', async () => {
      await initialiseI18n('en-GB');
      expect(i18n.hasResourceBundle('ja', 'translation')).toBe(false);

      await changeLanguage('ja');

      expect(i18n.hasResourceBundle('ja', 'translation')).toBe(true);
      expect(i18n.language).toBe('ja');
      // A real key, resolved rather than echoed back.
      const translated = i18n.t('common.cancel');
      expect(translated).not.toBe('common.cancel');
      expect(translated.length).toBeGreaterThan(0);
    });
  });
});

describe('percentPlaceholders', () => {
  /**
   * Scenario: a translated sentence carries a percentage, and the caller formats the figure with
   * the locale's percent formatter.
   * Expected behaviour: no template writes its own percent sign after a placeholder, because the
   * formatted figure already carries the sign and the locale's spacing.
   */

  it.each(loadableLocales())('%s templates leave the percent sign to the formatter', (locale) => {
    expect(literalPercentSigns(resolvedLocale(locale), '', [])).toEqual([]);
  });
});

describe('pluralFormsSpelledOut', () => {
  /**
   * Scenario: a key already split into plural forms, where i18next picks the form
   * from the count.
   * Expected behaviour: each form is written out in full, so no form carries a
   * parenthesised ending such as "item(s)" that leaves the reader to choose.
   */

  it.each(loadableLocales())('%s spells out every plural form', (locale) => {
    expect(bracketedPlurals(resolvedLocale(locale), '', [])).toEqual([]);
  });
});

describe('Italian section rank ordinal', () => {
  /**
   * Scenario: Italian ordinal rules select `many` for 8, 11, 80 and 800, so a
   * bundle without that form falls back to the English "th" ordinals.
   *
   * Expected behaviour: every rank reads as `{{count}}º` in Italian.
   */
  it.each([1, 2, 3, 8, 11, 80, 800])('reads rank %i as a masculine ordinal', async (rank) => {
    const instance = createInstance();
    await instance.init({
      lng: 'it',
      fallbackLng: 'en-GB',
      resources: {
        it: { translation: resolvedLocale('it') },
        'en-GB': { translation: resolvedLocale('en-GB') },
      },
      interpolation: { escapeValue: false },
    });
    expect(instance.t('sections.rankOrdinal', { count: rank, ordinal: true })).toBe(`${rank}º`);
  });
});

describe('bestEffortsNewSince', () => {
  /**
   * Scenario: the line naming the sections with a new best put the section list before the
   * plural noun, so one section read "Power bests".
   *
   * Expected behaviour: the noun follows the count of sections, singular for one and plural
   * for more, and the section names are still interpolated.
   */
  it.each([
    [1, 'New best since you last looked: Power'],
    [2, 'New bests since you last looked: Power, Climbing'],
  ])('reads %i section(s) in the right number', async (count, text) => {
    const instance = createInstance();
    await instance.init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
      interpolation: { escapeValue: false },
    });
    const sections = count === 1 ? 'Power' : 'Power, Climbing';
    expect(instance.t('bestEffortsScreen.newSince', { count, sections })).toBe(text);
  });
});

describe('Garmin replaced-account notice', () => {
  /**
   * Scenario: the notice that another Garmin account's rides stayed had an
   * English default only, so every other language read English at the moment
   * it mattered.
   *
   * Expected behaviour: a locale that words the intervals.icu notice words the
   * Garmin one with the same plural forms, each carrying the count.
   */
  type Alerts = Record<string, string>;
  const alertsOf = (locale: SupportedLocale) =>
    (loadLocale(locale) as { alerts?: Alerts }).alerts ?? ({} as Alerts);
  const pluralKeys = (alerts: Alerts, stem: string) =>
    Object.keys(alerts)
      .filter((key) => key.startsWith(`${stem}_`))
      .sort();

  const worded = loadableLocales().filter(
    (locale) => pluralKeys(alertsOf(locale), 'accountReplacedMessage').length > 0
  );

  it('is worded in the locales that word the intervals.icu notice', () => {
    expect(worded.length).toBeGreaterThan(10);
  });

  it.each(worded)('%s words it in the same plural forms, with the count', (locale) => {
    const alerts = alertsOf(locale);
    const forms = pluralKeys(alerts, 'accountReplacedMessage').map((key) =>
      key.replace('accountReplacedMessage', 'garminAccountReplacedMessage')
    );
    expect(pluralKeys(alerts, 'garminAccountReplacedMessage')).toEqual(forms);
    for (const key of forms) expect(alerts[key]).toContain('{{count}}');
  });
});

const PLACEHOLDER = /\{\{\s*(\w+)[^}]*\}\}/g;

function placeholderNames(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]!))].sort();
}

function flattenStrings(
  node: unknown,
  path: string,
  into: Map<string, string>
): Map<string, string> {
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flattenStrings(value, path ? `${path}.${key}` : key, into);
    }
  } else if (typeof node === 'string') {
    into.set(path, node);
  }
  return into;
}

const COUNT_FREE_PLURAL = /_(zero|one|two)$/;

describe('placeholderParity', () => {
  /**
   * Scenario: a translation carries different placeholders from its en-GB source, so a figure the
   * source states is missing, or a name it never receives prints as raw braces.
   * Expected behaviour: every string a locale holds names the same placeholders as its en-GB
   * string. A singular plural form may leave out or add the count, since the form itself says one.
   */

  const source = flattenStrings(loadLocale(ROOT_LOCALE), '', new Map());

  it.each(loadableLocales().filter((locale) => locale !== ROOT_LOCALE))(
    '%s names the placeholders its en-GB strings name',
    (locale) => {
      const mismatched: string[] = [];
      for (const [path, text] of flattenStrings(loadLocale(locale), '', new Map())) {
        const original = source.get(path);
        if (original === undefined) continue;
        const ignoreCount = COUNT_FREE_PLURAL.test(path);
        const names = (value: string) =>
          placeholderNames(value)
            .filter((name) => !ignoreCount || name !== 'count')
            .join();
        if (names(original) !== names(text)) mismatched.push(path);
      }
      expect(mismatched).toEqual([]);
    }
  );
});

describe('identicalValuesListed', () => {
  /**
   * Scenario: a full locale holds a string equal to its en-GB source, so an athlete reads English
   * under a translated screen. Some are real (a brand, a unit, a word the language shares) and are
   * correct as they are, but only once each is listed with its reason.
   * Expected behaviour: every string a full locale holds equal to en-GB is listed for that locale
   * in acceptedIdenticalValues.json. Regional variants are judged by the regional lint, which
   * requires them to differ from their base, so they are not listed here.
   */

  const REGIONAL_VARIANTS = new Set(['en-AU', 'en-US', 'es-419', 'es-ES']);
  const source = flattenStrings(loadLocale(ROOT_LOCALE), '', new Map());
  const fullLocales = loadableLocales().filter(
    (locale) => locale !== ROOT_LOCALE && !REGIONAL_VARIANTS.has(locale)
  );

  it.each(fullLocales)('%s lists each string equal to en-GB', (locale) => {
    const listed = acceptedIdentical[locale] ?? {};
    const unlisted = [...flattenStrings(loadLocale(locale), '', new Map())]
      .filter(([path, text]) => source.get(path) === text && !(path in listed))
      .map(([path]) => path);
    expect(unlisted).toEqual([]);
  });
});

describe('phoneWorkedNote', () => {
  /**
   * Scenario: the note under a power or pace curve worked out on the phone said it was a
   * straight-line fit through the athlete's 3 to 20 minute bests. The engine fits no model there
   * (`curves_local.rs`): a critical power, critical speed or eFTP is one a source served, or none.
   * So the note named a method the phone does not run.
   * Expected behaviour: no locale's note names the 20 minute end of that window, so the note says
   * where the figures came from and claims no fit.
   */
  const FIT_WINDOW_END = /(?<!\d)20(?!\d)/;
  type Stats = Record<string, string>;
  const noteOf = (locale: SupportedLocale) =>
    (loadLocale(locale) as { stats?: Stats }).stats?.curveWorkedOutOnPhone;

  const withNote = loadableLocales().filter((locale) => typeof noteOf(locale) === 'string');

  it('is worded in the locales that carry the note', () => {
    expect(withNote.length).toBeGreaterThan(10);
  });

  it.each(withNote)('%s names no fit window in its note', (locale) => {
    expect(noteOf(locale)).not.toMatch(FIT_WINDOW_END);
  });
});

describe('linkedDevicesGroupLabels', () => {
  /**
   * Scenario: the Linked devices screen names its two groups with `remoteLink.groupWeb`
   * and `remoteLink.groupWatches`. A locale that has the screen's other strings but not these
   * shows the two labels in English.
   *
   * Expected behaviour: every locale bundle that carries `remoteLink` words both labels itself.
   */
  type Group = { remoteLink?: { title?: string; groupWeb?: string; groupWatches?: string } };
  const carriers = loadableLocales().filter(
    (locale) => (loadLocale(locale) as Group).remoteLink?.title !== undefined
  );

  it('is carried by the locales that have the screen', () => {
    expect(carriers.length).toBeGreaterThan(10);
  });

  it.each(carriers)('%s words both group labels', (locale) => {
    const { remoteLink } = loadLocale(locale) as Group;
    expect([remoteLink?.groupWeb, remoteLink?.groupWatches].filter(Boolean)).toHaveLength(2);
  });
});
