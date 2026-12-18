/**
 * Scenario: a translation drops or invents a `{{placeholder}}`, or a locale lacks a plural form
 * its counts select, so the screen renders without the value, renders the braces, or reads the
 * English form. Key parity passes in every case.
 *
 * Expected behaviour: the locale bundle guard refuses each, naming the locale and the key, and
 * passes a bundle whose forms and placeholders match what each language needs.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(__dirname, '../../../scripts/lint-locale-bundles.mjs');

const TYPES = `export const LOCALE_FALLBACKS: Record<string, string[]> = {
  'en-GB': ['en-GB'],
  'en-US': ['en-US', 'en-GB'],
  fr: ['fr', 'en-GB'],
  pl: ['pl', 'en-GB'],
  ja: ['ja', 'en-GB'],
};
`;

const ENGLISH = {
  kiln: {
    loaded_one: '{{count}} pot loaded',
    loaded_other: '{{count}} pots loaded',
    glaze: 'Glaze {{colour}} at {{temperature}}',
  },
};

const FRENCH = {
  kiln: {
    loaded_one: '{{count}} pot chargé',
    loaded_other: '{{count}} pots chargés',
    glaze: 'Émail {{colour}} à {{temperature}}',
  },
};

const POLISH = {
  kiln: {
    loaded_one: '{{count}} garnek załadowany',
    loaded_few: '{{count}} garnki załadowane',
    loaded_many: '{{count}} garnków załadowanych',
    glaze: 'Szkliwo {{colour}} w {{temperature}}',
  },
};

const JAPANESE = {
  kiln: { loaded_other: '{{count}}個の鉢', glaze: '{{colour}}の釉薬、{{temperature}}' },
};

function check(overrides: Record<string, object> = {}): { status: number | null; output: string } {
  const root = mkdtempSync(join(tmpdir(), 'locale-bundles-'));
  try {
    const dir = join(root, 'src/i18n/locales');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, 'src/i18n/types.ts'), TYPES);
    const bundles: Record<string, object> = {
      'en-GB': ENGLISH,
      'en-US': {},
      fr: FRENCH,
      pl: POLISH,
      ja: JAPANESE,
      ...overrides,
    };
    for (const [name, bundle] of Object.entries(bundles)) {
      writeFileSync(join(dir, `${name}.json`), JSON.stringify(bundle));
    }
    const result = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('the locale bundle guard', () => {
  it('passes bundles whose placeholders and plural forms match each language', () => {
    expect(check().status).toBe(0);
  });

  describe('an ordinal count', () => {
    const english = {
      kiln: {
        ...ENGLISH.kiln,
        place_ordinal_one: '{{count}}st',
        place_ordinal_two: '{{count}}nd',
        place_ordinal_few: '{{count}}rd',
        place_ordinal_other: '{{count}}th',
      },
    };

    it('asks a language for the forms its ordinal rules select, not its cardinal ones', () => {
      const result = check({
        'en-GB': english,
        fr: {
          kiln: {
            ...FRENCH.kiln,
            place_ordinal_one: '{{count}}er',
            place_ordinal_other: '{{count}}e',
          },
        },
        pl: { kiln: { ...POLISH.kiln, place_ordinal_other: '{{count}}.' } },
        ja: { kiln: { ...JAPANESE.kiln, place_ordinal_other: '{{count}}位' } },
      });
      expect(result.status).toBe(0);
    });

    it('refuses a language missing an ordinal form its rules select', () => {
      const result = check({
        'en-GB': english,
        fr: { kiln: { ...FRENCH.kiln, place_ordinal_other: '{{count}}e' } },
        pl: { kiln: { ...POLISH.kiln, place_ordinal_other: '{{count}}.' } },
        ja: { kiln: { ...JAPANESE.kiln, place_ordinal_other: '{{count}}位' } },
      });
      expect(result.status).toBe(1);
      expect(result.output).toContain('fr: kiln.place_ordinal_one is missing');
    });
  });

  it('refuses a key the reference holds that a language lacks, naming the locale', () => {
    const { glaze: _dropped, ...rest } = JAPANESE.kiln;
    const result = check({ ja: { kiln: rest } });
    expect(result.status).toBe(1);
    expect(result.output).toContain('ja: kiln.glaze is missing, so it reads in English');
    expect(result.output).not.toContain('fr: kiln.glaze');
  });

  it('passes once the key is added to every language', () => {
    const extra = (bundle: { kiln: object }, text: string) => ({
      kiln: { ...bundle.kiln, kettle: text },
    });
    const result = check({
      'en-GB': extra(ENGLISH, 'Kettle'),
      fr: extra(FRENCH, 'Bouilloire'),
      pl: extra(POLISH, 'Czajnik'),
      ja: extra(JAPANESE, 'やかん'),
    });
    expect(result.status).toBe(0);
  });

  it('refuses a key added to the reference alone', () => {
    const result = check({ 'en-GB': { kiln: { ...ENGLISH.kiln, kettle: 'Kettle' } } });
    expect(result.status).toBe(1);
    for (const locale of ['fr', 'pl', 'ja']) {
      expect(result.output).toContain(`${locale}: kiln.kettle is missing`);
    }
  });

  it('refuses a translation that drops {{count}}', () => {
    const result = check({
      fr: { kiln: { ...FRENCH.kiln, loaded_other: 'Plusieurs pots chargés' } },
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('fr: kiln.loaded_other drops {{count}}');
  });

  it('refuses a Polish count key missing its few form', () => {
    const { loaded_few: _dropped, ...rest } = POLISH.kiln;
    const result = check({ pl: { kiln: rest } });
    expect(result.status).toBe(1);
    expect(result.output).toContain('pl: kiln.loaded_few is missing');
  });

  it('does not let the English form fill a missing Polish one form', () => {
    const { loaded_one: _dropped, ...rest } = POLISH.kiln;
    const result = check({ pl: { kiln: rest } });
    expect(result.status).toBe(1);
    expect(result.output).toContain('pl: kiln.loaded_one is missing');
  });

  it('refuses a Polish few form that drops {{count}}, compared with the base forms', () => {
    const result = check({
      pl: { kiln: { ...POLISH.kiln, loaded_few: 'kilka garnków załadowanych' } },
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('pl: kiln.loaded_few drops {{count}}');
  });

  describe('ordinal forms', () => {
    const withRank = (bundle: { kiln: object }, forms: Record<string, string>) => ({
      kiln: { ...bundle.kiln, ...forms },
    });
    const english = withRank(ENGLISH, {
      rank_ordinal_one: '{{count}}st',
      rank_ordinal_two: '{{count}}nd',
      rank_ordinal_few: '{{count}}rd',
      rank_ordinal_other: '{{count}}th',
    });

    it('holds a language to its own ordinal categories, not its cardinal ones', () => {
      const result = check({
        'en-GB': english,
        fr: withRank(FRENCH, { rank_ordinal_one: '{{count}}er', rank_ordinal_other: '{{count}}e' }),
        pl: withRank(POLISH, { rank_ordinal_other: '{{count}}.' }),
        ja: withRank(JAPANESE, { rank_ordinal_other: '{{count}}番目' }),
      });
      expect(result.output).toContain('placeholders and plural forms hold');
      expect(result.status).toBe(0);
    });

    it('refuses a locale missing an ordinal category its numbers select', () => {
      const result = check({
        'en-GB': english,
        fr: withRank(FRENCH, { rank_ordinal_other: '{{count}}e' }),
        pl: withRank(POLISH, { rank_ordinal_other: '{{count}}.' }),
        ja: withRank(JAPANESE, { rank_ordinal_other: '{{count}}番目' }),
      });
      expect(result.status).toBe(1);
      expect(result.output).toContain('fr: kiln.rank_ordinal_one is missing');
      expect(result.output).not.toContain('pl: kiln.rank_ordinal');
    });
  });

  it('refuses a placeholder the reference never passes', () => {
    const result = check({
      fr: { kiln: { ...FRENCH.kiln, glaze: 'Émail {{color}} à {{temperature}}' } },
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('fr: kiln.glaze drops {{colour}}');
    expect(result.output).toContain('fr: kiln.glaze adds {{color}}');
  });

  it('lets a one form that selects only 1 spell the number out', () => {
    expect(
      check({ pl: { kiln: { ...POLISH.kiln, loaded_one: 'Jeden garnek załadowany' } } }).status
    ).toBe(0);
  });

  it('refuses a one form without {{count}} where one also selects 0', () => {
    const result = check({ fr: { kiln: { ...FRENCH.kiln, loaded_one: 'Un pot chargé' } } });
    expect(result.status).toBe(1);
    expect(result.output).toContain('fr: kiln.loaded_one drops {{count}}');
  });

  it('reads a regional bundle through its base, so an empty override passes', () => {
    expect(check({ 'en-US': {} }).status).toBe(0);
  });

  it('refuses a key in a translation that en-GB lacks', () => {
    const result = check({
      fr: { kiln: { ...FRENCH.kiln, retired: 'Ancien émail' } },
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('fr: kiln.retired is not in en-GB');
  });

  it('refuses every count form of a base that en-GB lacks', () => {
    const result = check({
      fr: {
        kiln: {
          ...FRENCH.kiln,
          cooled_one: '{{count}} pot refroidi',
          cooled_other: '{{count}} pots refroidis',
        },
      },
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('fr: kiln.cooled_one is not in en-GB');
    expect(result.output).toContain('fr: kiln.cooled_other is not in en-GB');
  });

  it('refuses an English count named other than count before a plural noun', () => {
    const result = check({
      'en-GB': { kiln: { ...ENGLISH.kiln, fired: '{{n}} firings' } },
      fr: { kiln: { ...FRENCH.kiln, fired: '{{n}} cuissons' } },
      pl: { kiln: { ...POLISH.kiln, fired: 'Wypały: {{n}}' } },
      ja: { kiln: { ...JAPANESE.kiln, fired: '{{n}}回' } },
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain('en-GB: kiln.fired puts {{n}} before a plural noun');
  });

  it('passes a count beside a value that is not a plural noun', () => {
    const result = check({
      'en-GB': { kiln: { ...ENGLISH.kiln, door: '{{state}} is open' } },
      fr: { kiln: { ...FRENCH.kiln, door: '{{state}} est ouverte' } },
      pl: { kiln: { ...POLISH.kiln, door: '{{state}} jest otwarte' } },
      ja: { kiln: { ...JAPANESE.kiln, door: '{{state}}は開いています' } },
    });
    expect(result.status).toBe(0);
  });
});
