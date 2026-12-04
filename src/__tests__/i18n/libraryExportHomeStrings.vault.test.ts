/**
 * Scenario: the library export is a complete copy for the athlete's own tools.
 * It keeps the home location and untrimmed tracks, so the privacy row and the
 * export pane both say so.
 */

import { resolvedLocale } from './resolvedLocale';
import * as fs from 'fs';
import * as path from 'path';

const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');
const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

function readRaw(locale: string): { settings?: Record<string, string> } {
  return JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'));
}

describe('library export keeps home', () => {
  it('names the library export on the privacy row', () => {
    const row = (resolvedLocale('en-GB').settings as unknown as Record<string, string>)
      .exportPrivacyDescription;
    expect(row).toMatch(/library export/i);
    expect(row).toMatch(/home/i);
  });

  it('warns on the export pane that tracks are untrimmed and home is included', () => {
    const note = (
      resolvedLocale('en-GB') as unknown as {
        connectPage: { export: { decryptedWarning: string } };
      }
    ).connectPage.export.decryptedWarning;
    expect(note).toMatch(/untrimmed/i);
    expect(note).toMatch(/home/i);
  });

  it.each(locales)('%s keeps the radius placeholder on the privacy row', (locale) => {
    const row = readRaw(locale).settings?.exportPrivacyDescription;
    if (row !== undefined) expect(row).toContain('{{radius}}');
  });
});
