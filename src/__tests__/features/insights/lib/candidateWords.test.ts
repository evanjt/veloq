/**
 * Scenario: the engine decides an insight and sends it as a message key with
 * arguments, and the app words it. A key with no words would draw a card that
 * shows its key, or none at all.
 *
 * Expected behaviour: every locale key an entry of the app's table reads
 * resolves in every shipped locale after its fallback chain. That the table
 * matches the engine's key list is held in the native contracts suite.
 */
import { MESSAGE_WORDS, wordCandidates } from '@/features/insights/lib/candidateWords';
import { SUPPORTED_LOCALES } from '@/i18n/types';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { sectionTrendCandidate } from '@/__tests__/__shared__/sectionTrendCandidate';

function lookup(bundle: unknown, dotted: string): unknown {
  return dotted
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined,
      bundle
    );
}

/** A plural key is read under its forms, and `other` is the one every language has. */
function resolves(bundle: unknown, key: string, plural: boolean): boolean {
  const value = lookup(bundle, plural ? `${key}_other` : key);
  return typeof value === 'string' && value.length > 0;
}

describe('the words for the engine’s insights', () => {
  it.each([...SUPPORTED_LOCALES])('resolves every locale key an entry reads in %s', (locale) => {
    const bundle = resolvedLocale(locale);
    const missing = Object.entries(MESSAGE_WORDS).flatMap(([message, words]) =>
      words.localeKeys
        .filter(({ key, plural }) => !resolves(bundle, key, plural ?? false))
        .map(({ key }) => `${message}: ${key}`)
    );
    expect(missing).toEqual([]);
  });

  it('makes no card for a key it holds no words for', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const unknown = { ...sectionTrendCandidate([]), key: 'unheard_of.summary' };
    expect(wordCandidates([unknown], { t: (key) => key, now: 0, sectionTrends: [] })).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('makes no section trend card when the bundle holds none of its rows', () => {
    const candidate = {
      ...sectionTrendCandidate([]),
      rows: [{ id: 'gone', sportType: 'Ride' }],
    };
    expect(wordCandidates([candidate], { t: (key) => key, now: 0, sectionTrends: [] })).toEqual([]);
  });
});
