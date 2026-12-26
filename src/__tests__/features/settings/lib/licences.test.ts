/**
 * Scenario: the licences screen invites a tap for the full licence text, and each row opens
 * what its licence says, naming who holds the copyright.
 *
 * Expected behaviour: every permissive entry that opens shows a copyright line above a complete
 * text, a text that cannot be shown leaves the row a link and not a tap that does nothing, and
 * the list names nothing the engine does not ship.
 */

import { LICENSE_DATA, licenseNotice, type LicenseEntry } from '@/features/settings/lib/licences';

const entries: LicenseEntry[] = LICENSE_DATA.flatMap((section) => section.entries);
const permissive = (entry: LicenseEntry) => /^(MIT|ISC|BSD)/.test(entry.license);

// Entries whose package or crate carries no licence file this tree can read. They draw as
// links, so a tap never promises text it cannot show.
const WITHOUT_TEXT = new Set([
  'MapLibre GL JS',
  '@ubjs/core',
  'UniFFI',
  'geo / geo-types',
  'ring',
  'lzma-rust2',
  'sevenz-rust2',
  'oslog',
  'webpki-roots',
]);

describe('licence notices', () => {
  it('opens every MIT, ISC and BSD entry on a copyright line', () => {
    const bare = entries
      .filter(permissive)
      .filter((entry) => {
        const notice = licenseNotice(entry);
        return notice !== undefined && notice.copyright.length === 0;
      })
      .map((entry) => entry.name);
    expect(bare).toEqual([]);
  });

  it('leaves no permissive entry without text except the ones that ship no licence file', () => {
    const missing = entries
      .filter(permissive)
      .filter((entry) => licenseNotice(entry) === undefined)
      .map((entry) => entry.name);
    expect(missing.filter((name) => !WITHOUT_TEXT.has(name))).toEqual([]);
  });

  it('resolves the entries that used to open on nothing', () => {
    for (const name of ['rustix', 'Manrope']) {
      const entry = entries.find((candidate) => candidate.name === name);
      expect(entry).toBeDefined();
      expect(licenseNotice(entry!)?.text.length).toBeGreaterThan(500);
    }
  });

  it('gives the data sources no notice, so their rows do not expand', () => {
    const registry = entries.find(
      (entry) => entry.name === 'Regional internet registry statistics'
    );
    expect(licenseNotice(registry!)).toBeUndefined();
  });

  it('shows the whole MIT text, warranty and liability clauses included', () => {
    const entry = entries.find((candidate) => candidate.name === 'React')!;
    // The text keeps the source file's line breaks, so compare with whitespace collapsed.
    const text = licenseNotice(entry)!.text.replace(/\s+/g, ' ');
    expect(text).toContain('Permission is hereby granted');
    expect(text).toContain('IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE');
  });

  it('shows the conditions a BSD licence refers to', () => {
    const entry = entries.find((candidate) => candidate.name === 'subtle')!;
    const text = licenseNotice(entry)!.text;
    expect(text).toContain('Redistributions of source code must retain');
    expect(text).toContain('Neither the name');
  });

  it('shows the whole ISC disclaimer', () => {
    const entry = entries.find((candidate) => candidate.name === 'earcutr')!;
    expect(licenseNotice(entry)!.text).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
  });

  it('does not list a crate the lock file lacks', () => {
    expect(entries.map((entry) => entry.name)).not.toContain('polyline');
  });
});
