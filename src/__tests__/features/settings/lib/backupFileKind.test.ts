/**
 * Scenario: the app is handed a backup file by name, or by the first bytes of
 * a copy whose name says nothing.
 *
 * Expected behaviour: a name ending in one of the four backup extensions is a
 * backup, and any other name is not. The first bytes of a file tell its kind
 * where the name does not, and a sealed container is recognised by its
 * `VQSEALED` magic.
 */

import {
  backupExtension,
  extensionOfBytes,
  hasMagic,
} from '@/features/settings/lib/backup/backupFileKind';

// Base64 of the first bytes of each kind: PK\x03\x04, VQSEALED, "SQLite format 3", and "{".
const ZIP_HEAD = 'UEsDBBQAAAAIAA';
const SEALED_HEAD = 'VlFTRUFMRUQAAQAAAAAAAA';
const DATABASE_HEAD = 'U1FMaXRlIGZvcm1hdCAzAA';
const JSON_HEAD = 'eyJ2ZXJzaW9uIjox';

describe('the extension a backup name carries', () => {
  it.each([
    ['veloq-backup-2026-03-14-073005.sealed', '.sealed'],
    ['veloq-backup-2026-03-14-073005.zip', '.zip'],
    ['veloq-backup-2026-03-14-073005 (1).sealed', '.sealed'],
    ['old.veloqdb', '.veloqdb'],
    ['old.veloq', '.veloq'],
  ])('reads %s as %s', (name, extension) => {
    expect(backupExtension(name)).toBe(extension);
  });

  it.each(['notes.txt', 'backup.sealed.txt', 'veloq-backup.zip.bak', 'sealed', ''])(
    'reads %s as no backup',
    (name) => {
      expect(backupExtension(name)).toBeNull();
    }
  );
});

describe('the kind the first bytes of an unnamed file tell', () => {
  it.each([
    [SEALED_HEAD, '.sealed'],
    [ZIP_HEAD, '.zip'],
    [DATABASE_HEAD, '.veloqdb'],
    [JSON_HEAD, '.veloq'],
  ])('reads a file starting %s as %s', (head, extension) => {
    expect(extensionOfBytes(head)).toBe(extension);
  });

  it('reads a file of no known kind as none', () => {
    expect(extensionOfBytes('iVBORw0KGgo')).toBeNull();
  });

  it('checks a head against one kind', () => {
    expect(hasMagic(SEALED_HEAD, '.sealed')).toBe(true);
    expect(hasMagic(ZIP_HEAD, '.sealed')).toBe(false);
    expect(hasMagic(SEALED_HEAD, '.zip')).toBe(false);
    expect(hasMagic(ZIP_HEAD, '.zip')).toBe(true);
  });
});
