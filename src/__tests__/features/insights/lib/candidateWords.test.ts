/**
 * Scenario: the engine decides an insight and sends it as a message key with
 * arguments, and the app words it. A key with no words would draw a card that
 * shows its key, or none at all.
 *
 * Expected behaviour: every key the engine lists has an entry in the app's
 * table, the table holds no key the engine cannot send, and every locale key an
 * entry reads resolves in every shipped locale after its fallback chain.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { MESSAGE_WORDS, wordCandidates } from '@/features/insights/lib/candidateWords';
import { SUPPORTED_LOCALES } from '@/i18n/types';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { sectionTrendCandidate } from '@/__tests__/__shared__/sectionTrendCandidate';

const INSIGHTS = resolve(
  __dirname,
  '../../../../..',
  'modules/veloqrs/rust/veloqrs/src/persistence/insights'
);

/** The string a `module::NAME` entry of the engine's list names. */
function constantIn(module: string, name: string): string {
  const source = readFileSync(join(INSIGHTS, `${module}.rs`), 'utf8');
  const found = new RegExp(`pub const ${name}: &str = "([^"]+)";`).exec(source);
  if (!found?.[1]) throw new Error(`${module}::${name} is not a string constant`);
  return found[1];
}

/** Every key the engine says a candidate can carry, read from its own list. */
function engineMessageKeys(): string[] {
  const source = readFileSync(join(INSIGHTS, 'mod.rs'), 'utf8');
  const list = /pub const MESSAGE_KEYS: &\[&str\] = &\[([^\]]*)\];/.exec(source)?.[1];
  if (list == null) throw new Error('the engine lists no MESSAGE_KEYS');
  return list
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const literal = /^"([^"]+)"$/.exec(entry);
      if (literal?.[1]) return literal[1];
      const path = /^(\w+)::(\w+)$/.exec(entry);
      if (!path?.[1] || !path[2]) throw new Error(`cannot read the entry ${entry}`);
      return constantIn(path[1], path[2]);
    });
}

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
  it('has an entry for every key the engine can send, and no other', () => {
    const keys = engineMessageKeys();
    expect(keys.length).toBeGreaterThan(0);
    expect(Object.keys(MESSAGE_WORDS).sort()).toEqual([...keys].sort());
  });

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
