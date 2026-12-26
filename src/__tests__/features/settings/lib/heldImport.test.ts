/**
 * Scenario: an athlete on the login screen, with the engine closed, picks an
 * older backup. The engine places no record before someone signs in.
 *
 * Expected behaviour: the file is read and converted when it is picked, so an
 * unreadable one is refused before anything is kept, and the readable one is
 * kept in the documents directory without reaching the engine. The first
 * signed-in launch restores it through the record path, says what came back,
 * deletes it whether the restore placed it or refused it, and answers the
 * one-time restore offer. A closed engine at launch keeps it for the next.
 */

import { Alert } from 'react-native';
import * as Notice from '@/shared/ui/Notice';

import {
  applyHeldImport,
  discardHeldImport,
  enterKeyForHeldImport,
  heldImportAwaitsKey,
  onHeldImportChanged,
  heldImportWaiting,
  holdImportWhileSignedOut,
  isHeldWhileSignedOut,
} from '@/features/settings/lib/heldImport';
import { NotRecordError } from '@/features/settings/lib/backup/restoreRefusal';

const mockFiles = new Map<string, string>();
const mockEngineState = { ready: false };
const mockConvert = jest.fn(async (_source: string, dest: string) => {
  mockFiles.set(`file://${dest}`, 'record-zip');
});
const mockRestoreBackup = jest.fn(async (_json: string) => ({
  unplacedCount: 2,
  drops: { notRestored: 0, namesNotRestored: 0 },
}));
const mockRestoreRecordBackup = jest.fn(
  async (_uri: string, _options?: { silent?: boolean; newest?: boolean }) => ({
    placed: 3,
    unplaced: 1,
    missingActivityIds: [],
    notRestored: 0,
    namesNotRestored: 0,
  })
);
const mockMarkAnswered = jest.fn();
const mockPostNotice = jest.fn();

jest.mock('@/features/settings/lib/notifications/panelNotice', () => ({
  postPanelNotice: (...args: unknown[]) => mockPostNotice(...args),
}));

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({}),
  isEngineReady: () => mockEngineState.ready,
  getNativeModule: () => ({ convertLegacyDatabaseToRecordBackup: mockConvert }),
}));

jest.mock('@/features/settings/lib/backup/backup', () => ({
  convertLegacyBackupToRecord: jest.requireActual('@/features/settings/lib/backup/backup')
    .convertLegacyBackupToRecord,
  convertLegacyDatabaseFile: jest.requireActual('@/features/settings/lib/backup/backup')
    .convertLegacyDatabaseFile,
  importWaitsForSignIn: jest.requireActual('@/features/settings/lib/backup/backup')
    .importWaitsForSignIn,
  restoreBackup: (json: string) => mockRestoreBackup(json),
  restoreRecordBackup: (uri: string, options?: { silent?: boolean; newest?: boolean }) =>
    options === undefined ? mockRestoreRecordBackup(uri) : mockRestoreRecordBackup(uri, options),
}));

jest.mock('@/features/settings/lib/autobackup/autoBackup', () => ({
  markPlatformRecordAnswered: () => mockMarkAnswered(),
}));

const mockStagedName = jest.fn((_uri: string, _name: string): string | null => null);
jest.mock('@/shared/native/collectionImport', () => ({
  ...jest.requireActual('@/shared/native/collectionImport'),
  stagedImportName: (uri: string, name: string) => mockStagedName(uri, name),
}));

jest.mock('@/shared/storage/cacheFiles', () => ({
  restoreCopyUri: async (name: string) => `file:///cache/restores/${name}`,
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  getInfoAsync: jest.fn(async (uri: string) =>
    mockFiles.has(uri) ? { exists: true, size: mockFiles.get(uri)!.length } : { exists: false }
  ),
  readAsStringAsync: jest.fn(async (uri: string) => {
    const text = mockFiles.get(uri);
    if (text === undefined) throw new Error(`no file ${uri}`);
    return text;
  }),
  writeAsStringAsync: jest.fn(async (uri: string, text: string) => {
    mockFiles.set(uri, text);
  }),
  copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const text = mockFiles.get(from);
    if (text === undefined) throw new Error(`no file ${from}`);
    mockFiles.set(to, text);
  }),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const text = mockFiles.get(from);
    if (text === undefined) throw new Error(`no file ${from}`);
    mockFiles.delete(from);
    mockFiles.set(to, text);
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    mockFiles.delete(uri);
  }),
}));

const mockOfferPacks = jest.fn<Promise<unknown>, [{ entryId: string; recordPath: string }]>();
jest.mock('@/features/settings/lib/backup/restorePackOffer', () => ({
  offerRestoredPacks: (args: { entryId: string; recordPath: string }) => mockOfferPacks(args),
  acceptPackOffer: jest.fn(),
}));
jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  backupCarriers: [{ id: 'webdav' }],
}));
jest.mock('@/features/settings/lib/autobackup/backends/icloudBackend', () => ({
  icloudBackend: { id: 'icloud' },
}));

const t = ((key: string, options?: { count?: number }) =>
  options?.count === undefined ? key : `${key}:${options.count}`) as never;

const LEGACY_JSON = JSON.stringify({ version: 2, routeNames: { 'route-1': 'Harbour loop' } });
const PICKED_VELOQ = 'file:///cache/DocumentPicker/old.veloq';
const PICKED_DB = 'file:///cache/DocumentPicker/older.veloqdb';
const PICKED_ZIP = 'file:///cache/DocumentPicker/veloq-backup.zip';
// A zip archive opens with the local file header signature, PK\x03\x04, read here as base64.
const RECORD_ZIP = 'UEsDBBQAAAAIAA';
const PICKED_SEALED = 'file:///cache/DocumentPicker/veloq-backup-2026-03-14-073005.sealed';
// A sealed container opens with its VQSEALED magic, read here as base64.
const SEALED = 'VlFTRUFMRUQAAQAAAAAAAA';

function everythingKept(): string[] {
  return [...mockFiles.keys()].filter((uri) => uri.startsWith('file:///docs/'));
}

/** The kept backups, not the note of the name each came with. */
function heldFiles(): string[] {
  return everythingKept().filter((uri) => !uri.endsWith('.name'));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockFiles.clear();
  mockEngineState.ready = false;
  mockFiles.set(PICKED_VELOQ, LEGACY_JSON);
  mockFiles.set(PICKED_DB, 'sqlite');
  mockFiles.set(PICKED_ZIP, RECORD_ZIP);
  mockFiles.set(PICKED_SEALED, SEALED);
});

describe('a sealed record downloaded from a destination while signed out', () => {
  const NAME = 'veloq-backup-2026-03-14-073005.sealed';
  const ORIGIN = { carrierId: 'webdav', entryId: NAME };

  beforeEach(() => {
    mockOfferPacks.mockReset();
    mockOfferPacks.mockResolvedValue({ seal: {}, offer: { rides: 3, bytes: 3000, packs: [] } });
  });

  async function holdAndSignIn(origin?: typeof ORIGIN) {
    await holdImportWhileSignedOut(PICKED_SEALED, NAME, origin);
    mockEngineState.ready = true;
    await applyHeldImport(t);
  }

  it('offers what sits beside it once the sign-in restores it', async () => {
    const notice = jest.spyOn(Notice, 'showNotice');
    await holdAndSignIn(ORIGIN);

    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'backup.recordRestored' })
    );

    expect(mockOfferPacks).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: NAME,
        recordPath: '/docs/held-import/veloq-held-import.sealed',
        carrier: expect.objectContaining({ id: 'webdav' }),
      })
    );
    const { useWhatsNewStore } = jest.requireActual('@/features/settings/stores/WhatsNewStore');
    expect(useWhatsNewStore.getState().packOffer?.offer).toMatchObject({ entryId: NAME });
    expect(heldFiles()).toEqual([]);
  });

  it.each([true, false])(
    'restores it as newest=%s, the age read when it was downloaded',
    async (newest) => {
      await holdImportWhileSignedOut(PICKED_SEALED, NAME, { ...ORIGIN, newest });
      mockEngineState.ready = true;
      await applyHeldImport(t);

      expect(mockRestoreRecordBackup).toHaveBeenCalledWith(
        'file:///docs/held-import/veloq-held-import.sealed',
        { silent: false, newest }
      );
    }
  );

  it('restores a picked file with no age, since it names no destination', async () => {
    await holdAndSignIn();

    const options = mockRestoreRecordBackup.mock.calls[0][1];
    expect(options?.newest).toBeUndefined();
  });

  it('asks no destination for a picked file, and drops an earlier origin', async () => {
    await holdImportWhileSignedOut(PICKED_SEALED, NAME, ORIGIN);
    await holdAndSignIn();

    expect(mockOfferPacks).not.toHaveBeenCalled();
    expect(heldFiles()).toEqual([]);
  });

  it('forgets the origin with the discarded import', async () => {
    await holdImportWhileSignedOut(PICKED_SEALED, NAME, ORIGIN);
    await discardHeldImport();

    expect(heldFiles()).toEqual([]);
  });
});

describe('a legacy backup picked while signed out', () => {
  it('keeps a readable .veloq file and writes nothing to the engine', async () => {
    expect(await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq')).toBe(true);

    expect(heldFiles()).toHaveLength(1);
    expect(mockFiles.get(heldFiles()[0])).toBe(LEGACY_JSON);
    expect(mockRestoreBackup).not.toHaveBeenCalled();
    expect(mockRestoreRecordBackup).not.toHaveBeenCalled();
  });

  it('refuses an unreadable .veloq file before keeping anything', async () => {
    mockFiles.set(PICKED_VELOQ, JSON.stringify({ version: 9 }));
    await expect(holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq')).rejects.toThrow(
      'Unsupported backup version'
    );
    mockFiles.set(PICKED_VELOQ, '{not json');
    await expect(holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq')).rejects.toThrow(
      'Invalid backup file format'
    );
    expect(heldFiles()).toEqual([]);
  });

  it('converts a .veloqdb file to a record zip and keeps only that', async () => {
    expect(await holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb')).toBe(true);

    expect(mockConvert).toHaveBeenCalledTimes(1);
    expect(heldFiles()).toHaveLength(1);
    expect(mockFiles.get(heldFiles()[0])).toBe('record-zip');
    expect(
      [...mockFiles.keys()].filter((uri) => uri.startsWith('file:///cache/restores/'))
    ).toEqual([]);
  });

  it('keeps nothing when the conversion refuses the file', async () => {
    mockConvert.mockRejectedValueOnce(new Error('Not a Veloq backup'));
    await expect(holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb')).rejects.toThrow(
      'Not a Veloq backup'
    );
    expect(heldFiles()).toEqual([]);
  });

  it('keeps only the latest pick', async () => {
    await holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb');
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');

    expect(heldFiles()).toHaveLength(1);
    expect(mockFiles.get(heldFiles()[0])).toBe(LEGACY_JSON);
  });

  it('holds nothing while the engine is open', async () => {
    mockEngineState.ready = true;
    expect(await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq')).toBe(false);
    expect(await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip')).toBe(false);
    expect(heldFiles()).toEqual([]);
  });

  it('holds nothing for a file of any other kind', async () => {
    mockFiles.set('file:///cache/DocumentPicker/notes.txt', 'hello');
    expect(
      await holdImportWhileSignedOut('file:///cache/DocumentPicker/notes.txt', 'notes.txt')
    ).toBe(false);
    expect(heldFiles()).toEqual([]);
  });
});

describe('a record zip picked or downloaded while signed out', () => {
  it('keeps a copy as it is, leaving the source for its owner to delete', async () => {
    expect(await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip')).toBe(true);

    expect(heldFiles()).toHaveLength(1);
    expect(mockFiles.get(heldFiles()[0])).toBe(RECORD_ZIP);
    expect(mockFiles.has(PICKED_ZIP)).toBe(true);
    expect(mockRestoreRecordBackup).not.toHaveBeenCalled();
    expect(mockConvert).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a zip archive before keeping anything', async () => {
    mockFiles.set(PICKED_ZIP, 'not an archive');
    await expect(holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip')).rejects.toThrow();
    mockFiles.set(PICKED_ZIP, '');
    await expect(holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip')).rejects.toThrow();
    expect(heldFiles()).toEqual([]);
  });

  it('replaces an older backup held before it', async () => {
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');
    await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip');

    expect(heldFiles()).toHaveLength(1);
    expect(mockFiles.get(heldFiles()[0])).toBe(RECORD_ZIP);
  });

  it('refuses a zip the engine reads as recordings, keeping nothing', async () => {
    mockStagedName.mockReturnValueOnce('ride.fit');
    await expect(holdImportWhileSignedOut(PICKED_ZIP, 'rides.zip')).rejects.toThrow();

    expect(heldFiles()).toEqual([]);
    expect(mockRestoreRecordBackup).not.toHaveBeenCalled();
  });

  it('discards a held zip the engine answers with no record, so no later launch refuses it again', async () => {
    await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip');
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(new NotRecordError());

    expect(await applyHeldImport(t)).toBe(true);

    expect(heldFiles()).toEqual([]);
    expect(mockRestoreRecordBackup).toHaveBeenCalledTimes(1);
  });

  it('is restored through the record path at the first signed-in launch', async () => {
    await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip');
    const [held] = heldFiles();
    mockEngineState.ready = true;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const notice = jest.spyOn(Notice, 'showNotice');

    expect(await applyHeldImport(t)).toBe(true);

    expect(mockRestoreRecordBackup).toHaveBeenCalledWith(held, { silent: false });
    expect(alert).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'backup.recordRestored' })
    );
    expect(heldFiles()).toEqual([]);
  });
});

describe('a sealed record picked or downloaded while signed out', () => {
  const NAME = 'veloq-backup-2026-03-14-073005.sealed';

  it('is held as a backup whatever its name says', () => {
    expect(isHeldWhileSignedOut(NAME)).toBe(true);
  });

  it('keeps a copy under its own name, leaving the source for its owner to delete', async () => {
    expect(await holdImportWhileSignedOut(PICKED_SEALED, NAME)).toBe(true);

    expect(heldFiles()).toEqual(['file:///docs/held-import/veloq-held-import.sealed']);
    expect(mockFiles.get('file:///docs/held-import/veloq-held-import.sealed')).toBe(SEALED);
    expect(mockFiles.has(PICKED_SEALED)).toBe(true);
    expect(mockRestoreRecordBackup).not.toHaveBeenCalled();
    expect(mockConvert).not.toHaveBeenCalled();
  });

  it('refuses a sealed name whose bytes are not a sealed container, keeping nothing', async () => {
    mockFiles.set(PICKED_SEALED, RECORD_ZIP);
    await expect(holdImportWhileSignedOut(PICKED_SEALED, NAME)).rejects.toThrow(
      'Invalid backup file format'
    );
    expect(heldFiles()).toEqual([]);
  });

  it('refuses a zip archive whose bytes are a sealed container, keeping nothing', async () => {
    mockFiles.set(PICKED_ZIP, SEALED);
    await expect(holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip')).rejects.toThrow(
      'Invalid backup file format'
    );
    expect(heldFiles()).toEqual([]);
  });

  it('replaces a held zip, and a held sealed file replaces a zip held before it', async () => {
    await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip');
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);

    expect(heldFiles()).toEqual(['file:///docs/held-import/veloq-held-import.sealed']);
    await holdImportWhileSignedOut(PICKED_ZIP, 'veloq-backup.zip');
    expect(heldFiles()).toEqual(['file:///docs/held-import/veloq-held-import.zip']);
  });

  it('is restored through the record path at the first signed-in launch', async () => {
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const notice = jest.spyOn(Notice, 'showNotice');

    expect(await applyHeldImport(t)).toBe(true);

    expect(mockRestoreRecordBackup).toHaveBeenCalledWith(
      'file:///docs/held-import/veloq-held-import.sealed',
      { silent: false }
    );
    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'backup.recordRestored\nbackup.restoreSiblingsHint' })
    );
    expect(heldFiles()).toEqual([]);
  });

  it('asks for the key again when the first launch could not show its sheet', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    expect(await applyHeldImport(t)).toBe(true);

    expect(mockRestoreRecordBackup).toHaveBeenCalledTimes(2);
    expect(alert).not.toHaveBeenCalled();
    expect(heldFiles()).toEqual([]);
  });

  it('keeps the held file and the offer open when the key is still not given', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    expect(await applyHeldImport(t)).toBe(true);

    expect(heldFiles()).toEqual([
      'file:///docs/held-import/veloq-held-import.sealed',
      'file:///docs/held-import/veloq-held-import.asked',
    ]);
    expect(mockMarkAnswered).not.toHaveBeenCalled();
  });

  it('asks for the key on the first launch only, then leaves the file waiting without a sheet', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    await applyHeldImport(t);
    mockRestoreRecordBackup.mockClear();
    alert.mockClear();
    await applyHeldImport(t);

    expect(mockRestoreRecordBackup).toHaveBeenCalledTimes(1);
    expect(mockRestoreRecordBackup).toHaveBeenCalledWith(expect.any(String), { silent: true });
    expect(alert).not.toHaveBeenCalled();
    expect(await heldImportAwaitsKey()).toBe(true);
    expect(heldFiles()).toContain('file:///docs/held-import/veloq-held-import.sealed');
  });

  it('asks once when the athlete taps Enter key and cancels the sheet, and leaves the file waiting', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    await applyHeldImport(t);
    mockRestoreRecordBackup.mockClear();
    mockRestoreRecordBackup.mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));

    await enterKeyForHeldImport(t);

    expect(mockRestoreRecordBackup).toHaveBeenCalledTimes(1);
    expect(await heldImportAwaitsKey()).toBe(true);
  });

  it('tells a listener when the file is marked waiting and when it is discarded', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    const heard = jest.fn();
    const stop = onHeldImportChanged(heard);
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    await applyHeldImport(t);
    expect(heard).toHaveBeenCalledTimes(1);

    await discardHeldImport();
    expect(heard).toHaveBeenCalledTimes(2);

    stop();
    await discardHeldImport();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('removes the waiting file, and the record of having asked, when it is discarded', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    await applyHeldImport(t);

    await discardHeldImport();

    expect(heldFiles()).toEqual([]);
    expect(await heldImportAwaitsKey()).toBe(false);
  });

  it('names the waiting backup by the day in its file name and where it came from', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    expect(await heldImportWaiting()).toBeNull();
    await holdImportWhileSignedOut(PICKED_SEALED, NAME, { carrierId: 'webdav', entryId: NAME });
    expect(await heldImportWaiting()).toBeNull();
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    await applyHeldImport(t);

    expect(await heldImportWaiting()).toEqual({ day: '2026-03-14', carrierId: 'webdav' });

    await discardHeldImport();
    expect(await heldImportWaiting()).toBeNull();
    expect(everythingKept()).toEqual([]);
  });

  it('leaves the day and place out when the file name and origin give none', async () => {
    const { RestoreRefusedError } = jest.requireActual(
      '@/features/settings/lib/backup/restoreRefusal'
    );
    await holdImportWhileSignedOut(PICKED_SEALED, 'backup.sealed');
    mockEngineState.ready = true;
    mockRestoreRecordBackup
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'))
      .mockRejectedValueOnce(new RestoreRefusedError('recoveryKeyNeeded'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    await applyHeldImport(t);

    expect(await heldImportWaiting()).toEqual({ day: null, carrierId: null });
  });

  it('keeps the held file, and the offer open, when the engine cannot read it yet', async () => {
    await holdImportWhileSignedOut(PICKED_SEALED, NAME);
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(new Error('invalid Zip archive'));
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    expect(await applyHeldImport(t)).toBe(true);

    expect(heldFiles()).toEqual(['file:///docs/held-import/veloq-held-import.sealed']);
    expect(mockMarkAnswered).not.toHaveBeenCalled();
  });
});

describe('the first signed-in launch', () => {
  it('restores a held .veloq file through the record path and deletes it', async () => {
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');
    mockEngineState.ready = true;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const notice = jest.spyOn(Notice, 'showNotice');

    expect(await applyHeldImport(t)).toBe(true);

    expect(mockRestoreBackup).toHaveBeenCalledWith(LEGACY_JSON);
    expect(alert).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'backup.recordRestored' })
    );
    expect(mockMarkAnswered).toHaveBeenCalledTimes(1);
    expect(heldFiles()).toEqual([]);
    expect(await applyHeldImport(t)).toBe(false);
    expect(mockRestoreBackup).toHaveBeenCalledTimes(1);
  });

  it('restores a held record zip through the record path and deletes it', async () => {
    await holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb');
    const [held] = heldFiles();
    mockEngineState.ready = true;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const notice = jest.spyOn(Notice, 'showNotice');

    expect(await applyHeldImport(t)).toBe(true);

    expect(mockRestoreRecordBackup).toHaveBeenCalledWith(held, { silent: false });
    expect(alert).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'backup.recordRestored\nbackup.databaseCopyActivities',
      })
    );
    expect(heldFiles()).toEqual([]);
  });

  it("names another athlete's record and does not offer it again", async () => {
    await holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb');
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(new Error('Record belongs to another athlete'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    expect(await applyHeldImport(t)).toBe(true);

    expect(alert).not.toHaveBeenCalled();
    expect(mockPostNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'backup.notRestoredTitle',
        body: 'backup.backupDifferentAccount',
      })
    );
    expect(mockMarkAnswered).toHaveBeenCalledTimes(1);
    expect(heldFiles()).toEqual([]);
  });

  it('tells an in-app refusal of the key the athlete entered, with no panel notice', async () => {
    await holdImportWhileSignedOut(PICKED_SEALED, 'veloq-backup-2026-03-14-073005.sealed');
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(new Error('Record belongs to another athlete'));
    const notice = jest.spyOn(Notice, 'showNotice');

    await enterKeyForHeldImport(t);

    expect(notice).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'backup.backupDifferentAccount' })
    );
    expect(mockPostNotice).not.toHaveBeenCalled();
    expect(heldFiles()).toEqual([]);
  });

  it('reports any other failure as an import error, never as restored', async () => {
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');
    mockEngineState.ready = true;
    mockRestoreBackup.mockRejectedValueOnce(new Error('database or disk is full'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    const notice = jest.spyOn(Notice, 'showNotice');

    expect(await applyHeldImport(t)).toBe(true);

    expect(alert).not.toHaveBeenCalled();
    expect(mockPostNotice).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'backup.notRestoredTitle', body: 'backup.importError' })
    );
    expect(notice).not.toHaveBeenCalled();
  });

  it.each([
    ['a storage error', Object.assign(new Error('database or disk is full'), { tag: 'Database' })],
    [
      'an engine that is not ready',
      Object.assign(new Error('not open'), { tag: 'NotInitialized' }),
    ],
    ['an untagged failure', new Error('database or disk is full')],
  ])('keeps the held file and the offer open after %s', async (_name, error) => {
    await holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb');
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(error);
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    expect(await applyHeldImport(t)).toBe(true);

    expect(heldFiles()).toHaveLength(1);
    expect(mockMarkAnswered).not.toHaveBeenCalled();

    expect(await applyHeldImport(t)).toBe(true);
    expect(mockRestoreRecordBackup).toHaveBeenCalledTimes(2);
    expect(heldFiles()).toEqual([]);
    expect(mockMarkAnswered).toHaveBeenCalledTimes(1);
  });

  it('deletes a held file the engine refuses as unreadable', async () => {
    await holdImportWhileSignedOut(PICKED_DB, 'older.veloqdb');
    mockEngineState.ready = true;
    mockRestoreRecordBackup.mockRejectedValueOnce(
      Object.assign(new Error('bad record'), { tag: 'ParseError' })
    );
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());

    expect(await applyHeldImport(t)).toBe(true);

    expect(heldFiles()).toEqual([]);
    expect(mockMarkAnswered).toHaveBeenCalledTimes(1);
  });

  it('keeps the held file while the engine is still closed', async () => {
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');

    expect(await applyHeldImport(t)).toBe(false);

    expect(mockRestoreBackup).not.toHaveBeenCalled();
    expect(mockMarkAnswered).not.toHaveBeenCalled();
    expect(heldFiles()).toHaveLength(1);
  });

  it('answers nothing when no import is held', async () => {
    mockEngineState.ready = true;
    expect(await applyHeldImport(t)).toBe(false);
    expect(mockMarkAnswered).not.toHaveBeenCalled();
  });

  it('restores once when two launches ask at the same moment', async () => {
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');
    mockEngineState.ready = true;
    const notice = jest.spyOn(Notice, 'showNotice');

    await Promise.all([applyHeldImport(t), applyHeldImport(t)]);

    expect(mockRestoreBackup).toHaveBeenCalledTimes(1);
    expect(notice).toHaveBeenCalledTimes(1);
  });
});

/**
 * Scenario: a backup is held on the login screen, and then the phone goes to
 * demo mode or through a library wipe before anyone signs in.
 *
 * Expected behaviour: discarding the held import deletes either held file, so
 * the next athlete's first signed-in launch has nothing to restore.
 */
describe('discarding a held import', () => {
  it('deletes a held .veloq file and a held record zip', async () => {
    await holdImportWhileSignedOut(PICKED_VELOQ, 'old.veloq');
    mockFiles.set('file:///docs/held-import/veloq-held-import.zip', RECORD_ZIP);
    expect(heldFiles()).toHaveLength(2);

    await discardHeldImport();

    expect(heldFiles()).toEqual([]);
    mockEngineState.ready = true;
    expect(await applyHeldImport(t)).toBe(false);
    expect(mockRestoreBackup).not.toHaveBeenCalled();
    expect(mockRestoreRecordBackup).not.toHaveBeenCalled();
  });

  it('deletes a held sealed record', async () => {
    await holdImportWhileSignedOut(PICKED_SEALED, 'veloq-backup-2026-03-14-073005.sealed');
    expect(heldFiles()).toHaveLength(1);

    await discardHeldImport();

    expect(heldFiles()).toEqual([]);
  });

  it('resolves when nothing is held', async () => {
    await expect(discardHeldImport()).resolves.toBeUndefined();
    expect(heldFiles()).toEqual([]);
  });
});
