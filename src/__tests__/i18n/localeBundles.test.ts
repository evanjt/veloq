import { localesToLoad, loadLocale, loadableLocales, ROOT_LOCALE } from '@/i18n/localeBundles';
import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import { resolvedLocale } from './resolvedLocale';
import { createInstance } from 'i18next';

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

const KEYS = [
  'sections.activitiesCount',
  'sections.traversalsCount',
  'strength.repsCount',
  'strength.setsCount',
  'routes.customCount',
  'sections.removedCount',
  'sections.pointsCount',
  'insights.sectionPrSheet.efforts',
  'sections.correlationAttempts',
  'bestEffortsScreen.activitiesNotDownloaded',
  'whatsNew.v040.diffUnchanged',
  'whatsNew.v040.diffNoneKept',
] as const;

async function translatorFor(locale: string) {
  const instance = createInstance();
  await instance.init({
    lng: locale,
    resources: { [locale]: { translation: resolvedLocale(locale) } },
    interpolation: { escapeValue: false },
  });
  const translate = instance.t.bind(instance) as (
    key: string,
    options: { count: number }
  ) => string;
  return (key: string, count: number): string => translate(key, { count });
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

    vaultIt('names each locale once', () => {
      const chain = localesToLoad('en-AU');
      expect(chain).toEqual([...new Set(chain)]);
      expect(chain).toEqual(['en-AU', 'en-GB']);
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

    vaultIt('is far short of every locale, which is the point', () => {
      expect(localesToLoad('ja').length).toBeLessThan(loadableLocales().length);
    });
  });

  describe('loading one bundle', () => {
    vaultIt('hands back a populated object', () => {
      const bundle = loadLocale('en-GB');
      expect(Object.keys(bundle).length).toBeGreaterThan(0);
    });

    vaultIt('hands back the same object on a second call, the module being cached', () => {
      expect(loadLocale('ja')).toBe(loadLocale('ja'));
    });
  });

  describe('the store a launch leaves behind', () => {
    vaultIt('holds the launch locale and its chain and not the other fourteen', async () => {
      await initialiseI18n('de-CH');

      for (const needed of localesToLoad('de-CH')) {
        expect(i18n.hasResourceBundle(needed, 'translation')).toBe(true);
      }
      expect(i18n.hasResourceBundle('ja', 'translation')).toBe(false);
      expect(i18n.hasResourceBundle('pl', 'translation')).toBe(false);
    });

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

    vaultIt('keeps the previous locale loaded, so switching back costs nothing', async () => {
      await initialiseI18n('en-GB');
      await changeLanguage('ja');
      await changeLanguage('en-GB');

      expect(i18n.hasResourceBundle('ja', 'translation')).toBe(true);
      expect(i18n.hasResourceBundle('en-GB', 'translation')).toBe(true);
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

vaultDescribe('screenCountPlurals', () => {
  describe('screen count plurals', () => {
    it.each(loadableLocales())(
      '%s renders every count inside a translated string',
      async (locale) => {
        const t = await translatorFor(locale);
        for (const key of KEYS) {
          for (const count of [1, 2, 5, 22]) {
            const value = t(key, count);
            expect(value).toContain(String(count));
            expect(value).not.toBe(key);
          }
        }
      }
    );

    it.each(['en-GB', 'de-DE'])('%s uses the singular at one', async (locale) => {
      const t = await translatorFor(locale);
      for (const key of KEYS) {
        expect(t(key, 1).replace('1', '#')).not.toBe(t(key, 2).replace('2', '#'));
      }
    });

    it('Polish provides one, few and many forms', async () => {
      const t = await translatorFor('pl');
      const bundle = resolvedLocale('pl') as unknown as Record<string, unknown>;
      for (const key of KEYS) {
        const path = key.split('.');
        const name = path.pop() as string;
        const group = path.reduce(
          (node, part) => (node as Record<string, unknown>)[part],
          bundle as unknown
        ) as Record<string, string>;
        for (const suffix of ['one', 'few', 'many', 'other']) {
          expect(group[`${name}_${suffix}`]).toContain('{{count}}');
        }
        const form = (count: number) => t(key, count).replace(String(count), '#');
        expect(form(1)).not.toBe(form(2));
        expect(form(2)).toBe(form(22));
      }
      expect(t('sections.traversalsCount', 2)).toBe('2 przejazdy');
      expect(t('sections.traversalsCount', 5)).toBe('5 przejazdów');
    });

    it('fractional sets use the other form', async () => {
      const t = await translatorFor('en-GB');
      expect(t('strength.setsCount', 1.5)).toBe('1.5 sets');
    });

    it('reads one effort, attempt and activity in the singular in English', async () => {
      const t = await translatorFor('en-GB');
      expect(t('insights.sectionPrSheet.efforts', 1)).toBe('1 effort');
      expect(t('sections.correlationAttempts', 1)).toBe('1 attempt');
      expect(t('bestEffortsScreen.activitiesNotDownloaded', 1)).toBe(
        '1 of these bests comes from an activity not downloaded yet'
      );
      expect(t('insights.sectionPrSheet.efforts', 4)).toBe('4 efforts');
    });

    it('puts the Polish count before its noun in the form the number selects', async () => {
      const t = await translatorFor('pl');
      expect(t('sections.correlationAttempts', 3)).toBe('3 próby');
      expect(t('sections.correlationAttempts', 5)).toBe('5 prób');
      expect(t('insights.sectionPrSheet.efforts', 22)).toBe('22 próby');
    });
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
