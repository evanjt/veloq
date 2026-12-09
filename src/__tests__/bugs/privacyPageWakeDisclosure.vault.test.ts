/**
 * Scenario: a linked browser can wake the phone through the helper server, a link can be used
 * with the helper server switched off, and the browser keeps a few values of its own.
 * Expected behaviour: the privacy page, in English, Spanish and French, names the wake record and
 * when it is removed, what the push service sees of a wake, the direct connection that needs no
 * helper server, and what the browser keeps. Every language carries every key English carries.
 */
import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(__dirname, '../../..');
const page = fs.readFileSync(path.join(root, 'docs/privacy/index.html'), 'utf8');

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
