/**
 * Scenario: a file opened into the app is told by its first bytes. A gzipped file and a zip are
 * activity files when the zip holds activity entries and no Veloq manifest.
 *
 * Expected behaviour: a gzip head is `.gz`, a zip whose entries are rides is `.zip`, and a zip
 * carrying a backup manifest, or no ride, is not an activity file.
 */

import { activityExtensionOfBytes } from '@/features/settings/lib/activityFileKind';

/** One zip local file header and a few bytes of data, the way a writer lays an entry out. */
function zipEntry(name: string): Buffer {
  const nameBytes = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(30);
  header.set([0x50, 0x4b, 0x03, 0x04], 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt32LE(4, 18);
  header.writeUInt32LE(4, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  return Buffer.concat([header, nameBytes, Buffer.from('data')]);
}

/** The base64 head of a zip whose entries are these names, in this order. */
function zipHead(...names: string[]): string {
  return Buffer.concat(names.map(zipEntry)).toString('base64');
}

const GZIP_HEAD = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0xff]).toString('base64');

describe('the activity kind a gzip head or a zip head is', () => {
  it('reads a gzipped file as a gzip, whatever it holds', () => {
    expect(activityExtensionOfBytes(GZIP_HEAD)).toBe('.gz');
  });

  it('reads a zip of rides as an archive of activity files', () => {
    expect(activityExtensionOfBytes(zipHead('a.fit', 'b.gpx'))).toBe('.zip');
  });

  it('reads the extensions of a zip case-insensitively', () => {
    expect(activityExtensionOfBytes(zipHead('RIDE.FIT'))).toBe('.zip');
  });

  it('looks past a folder entry and the macOS metadata a platform writes', () => {
    expect(
      activityExtensionOfBytes(zipHead('rides/', '__MACOSX/rides/._ride.fit', 'rides/ride.fit'))
    ).toBe('.zip');
  });

  it('takes a zip of an unrelated file for no activity', () => {
    expect(activityExtensionOfBytes(zipHead('notes.txt'))).toBeNull();
  });

  it('takes a zip of only platform metadata for no activity', () => {
    expect(activityExtensionOfBytes(zipHead('__MACOSX/._ride.fit', '.DS_Store'))).toBeNull();
  });

  it.each(['record.json', 'library.json', 'pack.json', 'veloq-backup.sealed'])(
    'takes a zip that holds %s for a backup, even beside rides',
    (manifest) => {
      expect(activityExtensionOfBytes(zipHead(manifest))).toBeNull();
      expect(activityExtensionOfBytes(zipHead('ride.fit', manifest))).toBeNull();
    }
  );

  it('takes a head cut inside the first entry name for no activity, without failing', () => {
    const head = Buffer.from(zipHead('ride.fit', 'b.gpx'), 'base64').subarray(0, 33);
    expect(activityExtensionOfBytes(head.toString('base64'))).toBeNull();
  });

  it('reads a head cut after a whole ride entry as an archive of rides', () => {
    const head = Buffer.from(zipHead('ride.fit', 'b.gpx'), 'base64').subarray(0, 40);
    expect(activityExtensionOfBytes(head.toString('base64'))).toBe('.zip');
  });
});
