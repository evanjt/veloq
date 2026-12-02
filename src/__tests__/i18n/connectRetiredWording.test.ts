/**
 * Scenario: the English Connect strings dropped ride, attempt, pass and visit for activity and
 * traversal, and the other locales kept the old wording for the same keys.
 *
 * Expected behaviour: no locale still carries, on a reworded key, the wording it had before the
 * English change (recorded in connectRetiredWording.json).
 */

import { resolvedLocale } from './resolvedLocale';
import retired from './connectRetiredWording.json';

function valueAt(node: unknown, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>(
      (acc, part) =>
        acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined,
      node
    );
}

describe('retired Connect wording', () => {
  const cases = Object.entries(retired as Record<string, Record<string, string>>).flatMap(
    ([locale, keys]) => Object.entries(keys).map(([key, stale]) => [locale, key, stale] as const)
  );

  it.each(cases)('%s connectPage.%s no longer carries its old wording', (locale, key, stale) => {
    const bundle = resolvedLocale(locale);
    expect(valueAt(bundle, `connectPage.${key}`)).not.toBe(stale);
  });

  it.each(Object.keys(retired))(
    '%s names the compare chart with the activity chips word',
    (locale) => {
      const page = (
        resolvedLocale(locale) as unknown as {
          connectPage: {
            compare: { chart: string; series: { label: string } };
            activity: { streams: string };
          };
        }
      ).connectPage;
      expect(page.compare.chart).toBe(page.activity.streams);
      expect(page.compare.series.label).toBe(page.activity.streams);
    }
  );
});
