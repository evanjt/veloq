/**
 * Scenario: a backup copies the athlete's decisions off the device, and the library keeps every
 * activity's sensor streams.
 * Expected behaviour: the privacy page has a backup item for every place a backup can go, and its
 * retention item says streams are kept for every activity and offers no window, in all three
 * languages.
 */
import * as fs from 'fs';
import * as path from 'path';
import { backupCarriers } from '@/features/settings/lib/autobackup/backends/carriers';

const root = path.resolve(__dirname, '../../../../../../..');
const page = fs.readFileSync(path.join(root, 'site/static/privacy/index.html'), 'utf8');

const backupDestinations = [...backupCarriers.map((c) => c.id), 'device', 'export'];

// Each language's table is the slice of the page script between its own opening and the next.
const tables = page
  .slice(page.indexOf('const translations'))
  .split(/\n {8}(?=(?:en|es|fr): \{)/)
  .slice(1);

const translatedValue = (table: string, key: string): string => {
  const m = table.match(
    new RegExp(`"${key.replace(/\./g, '\\.')}":\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)')`)
  );
  if (!m) throw new Error(`no translation for ${key}`);
  return m[1] ?? m[2];
};

describe('privacy page backup section', () => {
  it('finds the three languages', () => {
    expect(tables).toHaveLength(3);
  });

  it('knows the automatic carriers', () => {
    expect(backupDestinations).toEqual(expect.arrayContaining(['webdav', 'folder']));
  });

  it.each(backupDestinations)('has a markup item and three translations for %s', (id) => {
    expect(page).toContain(`<li data-i18n="backup.${id}"`);
    for (const table of tables) {
      expect(translatedValue(table, `backup.${id}`).length).toBeGreaterThan(0);
    }
  });
});

describe('privacy page iCloud Drive item', () => {
  const wording = [
    [/names, sections and settings goes/, /reads them for a restore/],
    [/ajustes, nombres y secciones/, /las lee para restaurar/],
    [/réglages, noms et sections/, /les lit pour une restauration/],
  ];

  it.each([0, 1, 2])(
    'says the metadata goes there and earlier backups are read for a restore, language %i',
    (i) => {
      const [metadata, readable] = wording[i];
      const text = translatedValue(tables[i], 'backup.icloud');
      expect(text).toMatch(metadata);
      expect(text).toMatch(readable);
    }
  );
});

describe('privacy page backup contents', () => {
  const [en, es, fr] = tables;

  it('says a backup is encrypted, in every language', () => {
    expect(translatedValue(en, 'backup.contents')).toMatch(/is encrypted/);
    expect(translatedValue(es, 'backup.contents')).toMatch(/está cifrada/);
    expect(translatedValue(fr, 'backup.contents')).toMatch(/est chiffrée/);
  });

  it('no longer says a backup is unencrypted or leaves out rides and streams', () => {
    expect(translatedValue(en, 'backup.contents')).not.toMatch(
      /not encrypted|GPS tracks or sensor/
    );
    expect(translatedValue(es, 'backup.contents')).not.toMatch(
      /no está cifrada|ni flujos de sensores/
    );
    expect(translatedValue(fr, 'backup.contents')).not.toMatch(/pas chiffrée|ni traces GPS/);
  });
});

describe('privacy page retention item', () => {
  const kept = [
    /kept for every activity/,
    /para todas las actividades/,
    /pour toutes les activités/,
  ];

  it.each([0, 1, 2])('says streams are kept for every activity, language %i', (i) => {
    expect(translatedValue(tables[i], 'localStorage.item2')).toMatch(kept[i]);
  });

  it('names no window and no 7 day cache', () => {
    for (const table of tables) {
      const item = translatedValue(table, 'localStorage.item2');
      expect(item).not.toMatch(/\b(30|90|180|365)\b/);
      expect(item).not.toMatch(/\b7\b/);
    }
  });
});
