import * as fs from 'fs';
import { readFileSync } from 'fs';
import * as path from 'path';
import { join } from 'path';

describe('privacy page last updated', () => {
  const html = readFileSync(join(__dirname, '../../../site/static/privacy/index.html'), 'utf8');

  const MONTHS: Record<string, number> = {
    january: 1,
    february: 2,
    march: 3,
    april: 4,
    may: 5,
    june: 6,
    july: 7,
    august: 8,
    september: 9,
    october: 10,
    november: 11,
    december: 12,
    enero: 1,
    febrero: 2,
    marzo: 3,
    abril: 4,
    mayo: 5,
    junio: 6,
    julio: 7,
    agosto: 8,
    septiembre: 9,
    octubre: 10,
    noviembre: 11,
    diciembre: 12,
    janvier: 1,
    février: 2,
    mars: 3,
    avril: 4,
    mai: 5,
    juin: 6,
    juillet: 7,
    août: 8,
    septembre: 9,
    octobre: 10,
    novembre: 11,
    décembre: 12,
  };

  function parseDay(text: string): string {
    const m = text.match(/(\d{1,2})(?:er)? (?:de )?([\p{L}]+)(?: de)? (\d{4})/u);
    if (!m) throw new Error(`no date in "${text}"`);
    const month = MONTHS[m[2].toLowerCase()];
    if (!month) throw new Error(`unknown month in "${text}"`);
    return `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  describe('privacy page "Last updated" date', () => {
    it('names the same day in the markup and in every translation', () => {
      const markup = html.match(/class="last-updated"[^>]*>\s*([^<]+?)\s*</)?.[1];
      const translated = [...html.matchAll(/lastUpdated:\s*"([^"]+)"/g)].map((m) => m[1]);

      expect(markup).toBeDefined();
      expect(translated).toHaveLength(3);
      const days = new Set([markup!, ...translated].map(parseDay));
      expect([...days]).toHaveLength(1);
    });

    it('is no earlier than the last rewrite of the security claims', () => {
      const markup = html.match(/class="last-updated"[^>]*>\s*([^<]+?)\s*</)![1];
      expect(parseDay(markup) >= '2026-11-16').toBe(true);
    });
  });
});

describe('privacy page names link hosts', () => {
  // Scenario: the linked browser contacts a relay and a STUN server when the switch is on.
  // Expected behaviour: the privacy page, in each language it carries, names both hosts, says that
  // training data does not reach our server, and does not limit the worker section to OAuth mode.

  const root = path.resolve(__dirname, '../../..');
  const page = fs.readFileSync(path.join(root, 'site/static/privacy/index.html'), 'utf8');

  const start = page.indexOf('const translations = {');
  const table = page.slice(start);
  const blocks: Record<string, string> = {};
  for (const lang of ['en', 'es', 'fr']) {
    const from = table.indexOf(`\n        ${lang}: {`);
    const rest = table.slice(from + 1);
    const next = rest.search(/\n {8}[a-z]{2}: \{|\n {6}\};/);
    blocks[lang] = next < 0 ? rest : rest.slice(0, next);
  }

  describe('linked browser contacts are disclosed', () => {
    it.each(Object.keys(blocks))('%s block names the relay and the STUN server', (lang) => {
      expect(blocks[lang]).toContain('auth.veloq.fit/link');
      expect(blocks[lang]).toContain('stun.cloudflare.com');
    });

    it.each(Object.keys(blocks))('%s block carries every linked-browser item', (lang) => {
      const keys = [...page.matchAll(/data-i18n="(thirdParty\.link\.[a-z0-9]+)"/g)].map(
        (m) => m[1]
      );
      expect(keys.length).toBeGreaterThanOrEqual(4);
      for (const key of keys) {
        expect(blocks[lang]).toContain(`"${key}":`);
      }
    });

    it.each(Object.keys(blocks))('%s worker heading is not limited to OAuth mode', (lang) => {
      const heading = blocks[lang].match(/"thirdParty\.cloudflare\.title": "([^"]*)"/)?.[1] ?? '';
      expect(heading).toMatch(/Cloudflare Workers/);
      expect(heading).not.toMatch(/OAuth|solo modo|uniquement/);
    });
  });

  describe('the worker discloses its fault reports and no request log', () => {
    it.each(Object.keys(blocks))('%s block carries the fault item', (lang) => {
      expect(blocks[lang]).toContain('"thirdParty.cloudflare.item6":');
    });

    it('the English fault item names faults and no request log', () => {
      const item = blocks.en.match(/"thirdParty\.cloudflare\.item6": "([^"]*)"/)?.[1] ?? '';
      expect(item).toMatch(/faults/);
      expect(item).toMatch(/no request log/);
    });

    it('the English fault item names the log retention period when logs are turned on', () => {
      const item = blocks.en.match(/"thirdParty\.cloudflare\.item6": "([^"]*)"/)?.[1] ?? '';
      expect(item).toMatch(/log retention period/);
    });
  });

  describe('the fault reports are not described as never stored', () => {
    const neverStored: Record<string, RegExp> = {
      en: /never stored/,
      es: /nunca se almacenan/,
      fr: /jamais stock/,
    };

    it.each(Object.keys(blocks))(
      '%s fault item does not say the reports are never stored',
      (lang) => {
        const item = blocks[lang].match(/"thirdParty\.cloudflare\.item6": "([^"]*)"/)?.[1] ?? '';
        expect(item).not.toMatch(neverStored[lang]);
      }
    );

    it('the static English fault item does not say the reports are never stored', () => {
      const item = page.match(/data-i18n="thirdParty\.cloudflare\.item6">([^<]*)</)?.[1] ?? '';
      expect(item).not.toMatch(/never stored/);
    });
  });
});

describe('privacy page wake disclosure', () => {
  // Scenario: a linked browser can wake the phone through the helper server, a link can be used
  // with the helper server switched off, and the browser keeps a few values of its own.
  // Expected behaviour: the privacy page, in English, Spanish and French, names the wake record and
  // when it is removed, what the push service sees of a wake, the direct connection that needs no
  // helper server, and what the browser keeps. Every language carries every key English carries.

  const root = path.resolve(__dirname, '../../..');
  const page = fs.readFileSync(path.join(root, 'site/static/privacy/index.html'), 'utf8');

  type Lang = 'en' | 'es' | 'fr';
  const LANGS: Lang[] = ['en', 'es', 'fr'];

  function translationTables(): Record<Lang, Record<string, string>> {
    const m = page.match(/const translations = (\{[\s\S]*?\n {6}\});/);
    if (!m) throw new Error('the page carries no translations table');
    return new Function(`return ${m[1]}`)();
  }

  const tables = translationTables();

  const WAKE_RECORD = 'thirdParty.link.item5';
  const DIRECT = 'thirdParty.link.item6';
  const BROWSER_KEEPS = 'thirdParty.link.item7';
  const EXPO_WAKE = 'thirdParty.expo.item4';

  describe('the privacy page says what the helper server keeps for a linked browser', () => {
    it.each(LANGS)('%s carries the wake record, direct, browser and Expo wake items', (lang) => {
      for (const key of [WAKE_RECORD, DIRECT, BROWSER_KEEPS, EXPO_WAKE]) {
        expect(tables[lang][key]).toEqual(expect.any(String));
        expect(tables[lang][key].length).toBeGreaterThan(0);
      }
    });

    it('carries each of the new items under its key in the markup', () => {
      for (const key of [WAKE_RECORD, DIRECT, BROWSER_KEEPS, EXPO_WAKE]) {
        expect(page).toContain(`data-i18n="${key}"`);
      }
    });

    it.each(['es', 'fr'] as const)('%s carries every key English carries', (lang) => {
      const missing = Object.keys(tables.en).filter((key) => !(key in tables[lang]));
      expect(missing).toEqual([]);
    });

    it('says the wake record is cut to its key when a link is removed, and deleted at its lapse', () => {
      expect(tables.en[WAKE_RECORD]).toMatch(/removed|unlinked/i);
      expect(tables.en[WAKE_RECORD]).toMatch(/30 days/);
    });

    it('says a direct connection asks no helper server, and only the pairing does', () => {
      expect(tables.en[DIRECT]).toMatch(/pair/i);
      expect(tables.en[DIRECT]).toMatch(/direct/i);
    });

    it('says what the push service sees of a wake, and that it is quiet or visible', () => {
      expect(tables.en[EXPO_WAKE]).toMatch(/quiet or visible/);
    });

    it.each(LANGS)('%s names the library copy and no longer says the page keeps none', (lang) => {
      const text = tables[lang][BROWSER_KEEPS];
      expect(text).not.toMatch(
        /keeps no copy of your library|no guarda ninguna copia|ne conserve aucune copie/i
      );
      expect(text).toMatch(/library|biblioteca|bibliothèque/i);
      expect(text).toMatch(/sealed|cifrad|chiffr/i);
    });

    it('says in English when the copy is erased and what the athlete is shown', () => {
      const text = tables.en[BROWSER_KEEPS];
      expect(text).toMatch(/unlink/i);
      expect(text).toMatch(/lapsed/i);
      expect(text).toMatch(/removed/i);
      expect(text).toMatch(/switch/i);
      expect(text).toMatch(/as of/i);
    });

    it.each(['es', 'fr'] as const)('%s names the same four ways the copy is erased', (lang) => {
      const text = tables[lang][BROWSER_KEEPS];
      const words =
        lang === 'es'
          ? [/desvincul/i, /caducad/i, /elimin/i, /interruptor|opción/i]
          : [/dél|délier/i, /expir/i, /supprim|retir/i, /interrupteur|option/i];
      for (const w of words) expect(text).toMatch(w);
    });
  });
});

describe('privacy page names the Garmin connection', () => {
  // Scenario: an athlete pastes their own Garmin key and the phone reads their account with it.
  // Expected behaviour: the page names the host the engine calls, says where the key goes and what
  // is read, in each language.
  const root = path.resolve(__dirname, '../../..');
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
  const page = read('site/static/privacy/index.html');
  const tables = new Function(
    `return ${page.match(/const translations = (\{[\s\S]*?\n {6}\});/)![1]}`
  )() as Record<string, Record<string, string>>;
  const host = 'personal.connectapi.garmin.com';
  const garmin = (lang: string) =>
    Object.entries(tables[lang])
      .filter(([key]) => key.startsWith('thirdParty.garmin.'))
      .map(([, text]) => text)
      .join('\n');

  it.each(['en', 'es', 'fr'])('%s names the host, the key and each daily figure read', (lang) => {
    const text = garmin(lang);
    expect(text).toContain(host);
    for (const figure of ['VO2max', lang === 'en' ? 'HRV' : 'VFC']) {
      expect(text).toContain(figure);
    }
    expect(tables[lang]['overview']).toContain('Garmin');
    expect(tables[lang]['disclaimer.content']).toContain('Garmin');
  });

  it('shows in the markup every Garmin item the tables carry', () => {
    const keys = Object.keys(tables.en).filter((key) => key.startsWith('thirdParty.garmin.'));
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(page).toContain(`data-i18n="${key}"`);
  });
});

describe('privacy page versions', () => {
  // Scenario: the page is published before every athlete has the release it describes.
  // Expected behaviour: it names the release it covers, lists what changed for each one,
  // and every older policy it lists can still be read.
  const dir = path.join(__dirname, '../../../site/static/privacy');
  const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const tables = new Function(
    `return ${/const translations = (\{[\s\S]*?\n {6}\});/.exec(page)?.[1]}`
  )() as Record<string, Record<string, string>>;
  const older = [...page.matchAll(/data-release="([^"]+)"/g)].map((m) => m[1]).slice(1);

  const release = /<meta name="veloq-release" content="([^"]+)"/.exec(page)?.[1] ?? '';
  const firstRelease = release.split('.').length === 2 ? `${release}.0` : release;
  const tablesOf = (html: string) =>
    new Function(
      `return ${/const translations = (\{[\s\S]*?\n {6}\});/.exec(html)?.[1]}`
    )() as Record<string, Record<string, string>>;

  it.each(['en', 'es', 'fr'])('%s names the release covered and every change', (lang) => {
    expect(release).toMatch(/^\d+\.\d+(\.\d+)?$/);
    expect(tables[lang].appliesTo).toContain(firstRelease);
    const keys = Object.keys(tables.en).filter((key) => key.startsWith('changes.'));
    expect(keys.length).toBeGreaterThan(2);
    for (const key of keys) {
      expect(tables[lang][key]).toBeTruthy();
      expect(page).toContain(`data-i18n="${key}"`);
    }
  });

  it('names the unreleased label in every language', () => {
    for (const lang of ['en', 'es', 'fr']) expect(tables[lang]['version.unreleased']).toBeTruthy();
  });

  it.each(['older', 'upcoming'])('carries the %s notice, in every language', (state) => {
    expect(page).toContain(`data-version-notice="${state}"`);
    for (const lang of ['en', 'es', 'fr']) expect(tables[lang][`version.${state}`]).toBeTruthy();
  });

  it('keeps a page for each older policy, with its older notice in every language', () => {
    expect(older).toContain('0.4');
    for (const version of older) {
      expect(page).toContain(`href="/privacy/${version}/"`);
      const archived = fs.readFileSync(path.join(dir, version, 'index.html'), 'utf8');
      expect(archived).toContain('data-version-notice="older"');
      expect(archived).toContain('href="/privacy/"');
      const archivedTables = tablesOf(archived);
      for (const lang of ['en', 'es', 'fr']) {
        expect(archivedTables[lang]['version.older']).toBeTruthy();
      }
    }
  });
});
