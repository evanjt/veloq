/**
 * Scenario: the athlete restores a backup, picked from the phone or listed by
 * a destination, and the restore replaces their settings and names.
 *
 * Expected behaviour: the file is obtained and checked by the engine before
 * anything is asked. A file the check refuses is refused without a question
 * and nothing is restored. A file it accepts is asked about by what it holds,
 * on a button that says what it replaces, and restored only on that answer.
 */

import { FfiRecordAccount, FfiSourceKind } from 'veloqrs';
import type { TFunction } from 'i18next';

import enGB from '@/i18n/locales/en-GB.json';

import { checkBackupFile } from '@/features/settings/lib/backup/checkedRestore';
import { importBackupFile } from '@/features/settings/lib/backup/importBackupFile';
import { restoreBackendEntry } from '@/features/settings/lib/backup/restoreBackendEntry';
import {
  convertLegacyDatabaseFile,
  restoreRecordBackup,
  type RestoreCheck,
} from '@/features/settings/lib/backup/backup';
import type { BackupBackend, BackupEntry } from '@/features/settings/lib/autobackup';
import { holdImportWhileSignedOut } from '@/features/settings/lib/heldImport';
import { showRestoreNotice } from '@/features/settings/lib/backup/restoreNotice';
import { confirmAction, inform } from '@/shared/ui/dialog';

const CHECKED: RestoreCheck = {
  writtenAt: '2026-10-01T12:00:00.000Z',
  account: FfiRecordAccount.Matched,
  accountKinds: [FfiSourceKind.Intervals],
  names: 3,
  settings: 2,
  decisions: 4,
  sealed: false,
  deviceName: null,
  installId: null,
};

/** The id this install gives itself, which the record of a backup it wrote carries. */
const THIS_INSTALL = 'a1b2c3d4e5f6';

/** The first bytes of a plain record zip, base64. */
const ZIP_HEAD = 'UEsDBBQAAAAIAA==';
/** The first bytes of a sealed container, "VQSEALED", base64. */
const SEALED_HEAD = 'VlFTRUFMRUQAAAAA';

const mockChecks = {
  checkRecordBackup: jest.fn(async (_uri: string) => CHECKED),
  checkLegacyBackup: jest.fn(async (_json: string) => CHECKED),
};
const mockAnswer = { confirm: true };

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/features/settings/lib/backup/backup', () => {
  class SignInRequiredError extends Error {}
  return {
    SignInRequiredError,
    importWaitsForSignIn: () => false,
    checkRecordBackup: (uri: string) => mockChecks.checkRecordBackup(uri),
    checkLegacyBackup: (json: string) => mockChecks.checkLegacyBackup(json),
    convertLegacyDatabaseFile: jest.fn(async () => {}),
    restoreBackup: jest.fn(async () => ({
      unplacedCount: 0,
      drops: { notRestored: 0, namesNotRestored: 0 },
    })),
    restoreRecordBackup: jest.fn(async () => ({
      placed: 5,
      unplaced: 0,
      missingActivityIds: [],
      notRestored: 0,
      namesNotRestored: 0,
    })),
  };
});
jest.mock('@/features/settings/lib/heldImport', () => ({
  holdImportWhileSignedOut: jest.fn(async () => false),
  isHeldWhileSignedOut: () => true,
  discardHeldImport: jest.fn(async () => {}),
}));
jest.mock('@/features/settings/lib/backup/restoreNotice', () => ({
  showRestoreNotice: jest.fn(),
}));
jest.mock('@/features/settings/lib/backup/backupEntryLabel', () => ({
  ...jest.requireActual('@/features/settings/lib/backup/backupEntryLabel'),
  thisDeviceName: () => 'Kestrel 8',
  thisInstallId: () => 'a1b2c3d4e5f6',
}));
jest.mock('@/shared/storage/cacheFiles', () => ({
  restoreCopyUri: async (name: string) => `file:///cache/restores/${name}`,
}));
jest.mock('@/shared/ui/dialog', () => ({
  inform: jest.fn(),
  confirmAction: jest.fn(
    (args: { onConfirm: () => void; onCancel?: () => void }) =>
      void (mockAnswer.confirm ? args.onConfirm() : args.onCancel?.())
  ),
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 2048 })),
  readAsStringAsync: jest.fn(async () => '{"version": 2}'),
  deleteAsync: jest.fn(async () => {}),
}));

const t = ((key: string, options?: Record<string, unknown>) =>
  options ? `${key} ${JSON.stringify(options)}` : key) as unknown as TFunction;

const refusedZip = () => {
  throw new Error('invalid Zip archive: Could not find EOCD');
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAnswer.confirm = true;
  mockChecks.checkRecordBackup.mockImplementation(async () => CHECKED);
  mockChecks.checkLegacyBackup.mockImplementation(async () => CHECKED);
});

function confirmed(): { message: string; confirmLabel: string; destructive: boolean } {
  const [asked] = jest.mocked(confirmAction).mock.calls[0];
  return {
    message: asked.message ?? '',
    confirmLabel: asked.confirmLabel,
    destructive: asked.destructive ?? false,
  };
}

describe('a picked file', () => {
  it('a file that is not a backup is refused before any question, and nothing is restored', async () => {
    mockChecks.checkRecordBackup.mockImplementation(refusedZip);

    const result = await importBackupFile('file:///cache/picked/holiday.zip', 'holiday.zip', t);

    expect(result).toBeNull();
    expect(mockChecks.checkRecordBackup).toHaveBeenCalledWith('file:///cache/picked/holiday.zip');
    expect(confirmAction).not.toHaveBeenCalled();
    expect(restoreRecordBackup).not.toHaveBeenCalled();
    expect(inform).toHaveBeenCalledTimes(1);
  });

  it('an older .veloq file the check refuses is refused before any question', async () => {
    mockChecks.checkLegacyBackup.mockImplementation(async () => {
      throw new Error('Unreadable section_numbers row');
    });

    const result = await importBackupFile('file:///cache/picked/old.veloq', 'old.veloq', t);

    expect(result).toBeNull();
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('a checked zip is asked about by what it holds, then restored', async () => {
    const result = await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(mockChecks.checkRecordBackup.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(confirmAction).mock.invocationCallOrder[0]
    );
    const asked = confirmed();
    expect(asked.confirmLabel).toBe('backup.replaceSettings');
    expect(asked.destructive).toBe(true);
    expect(asked.message).toContain('"value":3');
    expect(asked.message).toContain('"value":2');
    expect(asked.message).toContain('"value":4');
    expect(asked.message).toContain('backup.checkedAccount');
    expect(asked.message).toContain('backup.checkedWritten');
    expect(restoreRecordBackup).toHaveBeenCalledWith('file:///cache/picked/veloq.zip', {});
    expect(result).toMatchObject({ success: true });
  });

  it('a record that names no time or account says so', async () => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      writtenAt: null,
      account: FfiRecordAccount.Unnamed,
      accountKinds: [],
    }));

    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).toContain('backup.checkedUndated');
    expect(confirmed().message).toContain('backup.checkedNoAccount');
  });

  it('a record written for an account this library does not hold names the source it was written for', async () => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      account: FfiRecordAccount.Unmatched,
      accountKinds: [FfiSourceKind.Intervals],
    }));

    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).toContain('backup.checkedUnmatched');
    expect(confirmed().message).toContain('sources.kind.intervals');
    expect(confirmed().message).not.toContain('backup.checkedAccount');
    expect(confirmed().message).not.toContain('backup.checkedNoAccount');
  });

  it("a Garmin record of the library's own account is said to be written for this account", async () => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      account: FfiRecordAccount.Matched,
      accountKinds: [FfiSourceKind.Garmin],
    }));

    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).toContain('backup.checkedAccount');
    expect(confirmed().message).not.toContain('backup.checkedNoAccount');
  });

  it('a record that names the device that wrote it says which device', async () => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      deviceName: 'Kestrel Tablet',
    }));

    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).toContain('backup.checkedDevice');
    expect(confirmed().message).toContain('"device":"Kestrel Tablet"');
    expect(confirmed().message).not.toContain('backup.checkedThisPhone');
  });

  it('a record this phone wrote says it was written on this phone', async () => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      deviceName: 'Kestrel 8',
      installId: THIS_INSTALL,
    }));

    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).toContain('backup.checkedThisPhone');
    expect(confirmed().message).not.toContain('backup.checkedDevice');
  });

  it.each([
    {
      case: 'another phone of this name',
      deviceName: 'Kestrel 8',
      installId: 'f6e5d4c3b2a1',
      device: 'Kestrel 8 · #f6e5',
    },
    {
      case: 'a record of this name with no install id',
      deviceName: 'Kestrel 8',
      installId: null,
      device: 'Kestrel 8',
    },
    {
      case: 'this install under a name it has since changed',
      deviceName: 'Old Kestrel',
      installId: THIS_INSTALL,
      device: null,
    },
  ])('$case is named by the record, and this phone only by its install id', async (row) => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      deviceName: row.deviceName,
      installId: row.installId,
    }));

    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    const { message } = confirmed();
    if (row.device === null) {
      expect(message).toContain('backup.checkedThisPhone');
      expect(message).not.toContain('backup.checkedDevice');
    } else {
      expect(message).not.toContain('backup.checkedThisPhone');
      expect(message).toContain(`"device":"${row.device}"`);
    }
  });

  it('a record that names no device says nothing of one', async () => {
    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).not.toContain('backup.checkedDevice');
    expect(confirmed().message).not.toContain('backup.checkedThisPhone');
  });

  it('a plain record the athlete picked is not described as coming from a destination', async () => {
    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).not.toContain('backup.checkedPlainFromDestination');
  });

  it('declined, restores nothing', async () => {
    mockAnswer.confirm = false;

    const result = await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(restoreRecordBackup).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it('an older database file is converted and its record checked before the question', async () => {
    await importBackupFile('file:///cache/picked/old.veloqdb', 'old.veloqdb', t);

    const [, recordUri] = jest.mocked(convertLegacyDatabaseFile).mock.calls[0];
    expect(mockChecks.checkRecordBackup).toHaveBeenCalledWith(recordUri);
    expect(mockChecks.checkRecordBackup.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(confirmAction).mock.invocationCallOrder[0]
    );
    expect(restoreRecordBackup).toHaveBeenCalledWith(recordUri, {});
  });

  it('an older database file is asked about as a copy and reported as one once restored', async () => {
    await importBackupFile('file:///cache/picked/old.veloqdb', 'old.veloqdb', t);

    expect(confirmed().message).toContain('backup.checkedDatabaseCopy');
    expect(showRestoreNotice).toHaveBeenLastCalledWith(
      expect.objectContaining({ databaseCopy: true }),
      t,
      { alone: false }
    );
  });

  it('an older database file is asked about in words that tell the athlete to keep it', async () => {
    const lookup = (key: string) =>
      key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], enGB);
    const real = ((key: string) => lookup(key) ?? key) as unknown as TFunction;

    await importBackupFile('file:///cache/picked/old.veloqdb', 'old.veloqdb', real);

    const message = confirmed().message;
    expect(message).toMatch(/keep (this|the) file/i);
    expect(message).not.toMatch(/activities are not in it/i);
  });

  it('an older database file held for sign-in is asked about as a copy', async () => {
    jest.mocked(holdImportWhileSignedOut).mockResolvedValueOnce(true);

    await importBackupFile('file:///cache/picked/old.veloqdb', 'old.veloqdb', t);

    expect(confirmed().message).toContain('backup.checkedDatabaseCopy');
  });

  it('a record zip is neither asked about as a copy nor reported as one', async () => {
    await importBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip', t);

    expect(confirmed().message).not.toContain('backup.checkedDatabaseCopy');
    expect(showRestoreNotice).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ databaseCopy: true }),
      t,
      { alone: false }
    );
  });

  it('an older database file the converter cannot read is refused before any question', async () => {
    jest
      .mocked(convertLegacyDatabaseFile)
      .mockRejectedValueOnce(new Error('file is not a database'));

    const result = await importBackupFile('file:///cache/picked/photo.jpg', 'photo.jpg', t);

    expect(result).toBeNull();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(restoreRecordBackup).not.toHaveBeenCalled();
  });

  it('a zip record under a sealed name is refused before any question, and nothing is restored', async () => {
    jest.requireMock('expo-file-system/legacy').readAsStringAsync.mockResolvedValueOnce(ZIP_HEAD);

    const result = await importBackupFile(
      'file:///cache/picked/veloq-backup-2026-03-14-073005.sealed',
      'veloq-backup-2026-03-14-073005.sealed',
      t
    );

    expect(result).toBeNull();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(restoreRecordBackup).not.toHaveBeenCalled();
    expect(inform).toHaveBeenCalledTimes(1);
  });

  it('a sealed record is checked by the record path, never converted as a database', async () => {
    jest
      .requireMock('expo-file-system/legacy')
      .readAsStringAsync.mockResolvedValueOnce(SEALED_HEAD);

    await importBackupFile(
      'file:///cache/picked/veloq-backup-2026-03-14-073005.sealed',
      'veloq-backup-2026-03-14-073005.sealed',
      t
    );

    expect(mockChecks.checkRecordBackup).toHaveBeenCalledWith(
      'file:///cache/picked/veloq-backup-2026-03-14-073005.sealed'
    );
    expect(convertLegacyDatabaseFile).not.toHaveBeenCalled();
    expect(restoreRecordBackup).toHaveBeenCalledWith(
      'file:///cache/picked/veloq-backup-2026-03-14-073005.sealed',
      {}
    );
  });

  it('an empty file is refused without reaching the engine', async () => {
    const FileSystem = jest.requireMock('expo-file-system/legacy');
    FileSystem.getInfoAsync.mockResolvedValueOnce({ exists: true, size: 0 });

    await expect(checkBackupFile('file:///cache/picked/veloq.zip', 'veloq.zip')).rejects.toThrow();
    expect(mockChecks.checkRecordBackup).not.toHaveBeenCalled();
  });
});

describe('a backup a destination lists', () => {
  const download = jest.fn(async (_id: string, _dest: string) => {});
  const backend = { id: 'webdav', download } as unknown as BackupBackend;
  const entry = { id: 'veloq-2026-10-01.zip', timestamp: CHECKED.writtenAt } as BackupEntry;

  it('is downloaded and checked before the question', async () => {
    const outcome = await restoreBackendEntry(backend, entry, t, jest.fn());

    expect(download.mock.invocationCallOrder[0]).toBeLessThan(
      mockChecks.checkRecordBackup.mock.invocationCallOrder[0]
    );
    expect(mockChecks.checkRecordBackup.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(confirmAction).mock.invocationCallOrder[0]
    );
    expect(outcome).toMatchObject({ notRestored: 0, namesNotRestored: 0 });
  });

  it('one the check refuses is refused without a question', async () => {
    mockChecks.checkRecordBackup.mockImplementation(refusedZip);

    await expect(restoreBackendEntry(backend, entry, t, jest.fn())).rejects.toThrow();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(restoreRecordBackup).not.toHaveBeenCalled();
  });

  it('declined, restores nothing', async () => {
    mockAnswer.confirm = false;

    expect(await restoreBackendEntry(backend, entry, t, jest.fn())).toBe('declined');
    expect(restoreRecordBackup).not.toHaveBeenCalled();
  });

  it('a plain record is asked about as not encrypted, and as possibly changed by anyone with access', async () => {
    mockChecks.checkRecordBackup.mockImplementation(async () => ({ ...CHECKED, sealed: false }));

    await restoreBackendEntry(backend, entry, t, jest.fn());

    expect(confirmed().message).toContain('backup.checkedPlainFromDestination');
  });

  it('a sealed record is not asked about as plain', async () => {
    const sealedEntry = {
      id: 'veloq-2026-10-01.sealed',
      timestamp: CHECKED.writtenAt,
    } as BackupEntry;
    jest
      .requireMock('expo-file-system/legacy')
      .readAsStringAsync.mockResolvedValueOnce(SEALED_HEAD);
    mockChecks.checkRecordBackup.mockImplementation(async () => ({ ...CHECKED, sealed: true }));

    await restoreBackendEntry(backend, sealedEntry, t, jest.fn());

    expect(confirmed().message).not.toContain('backup.checkedPlainFromDestination');
  });

  it('a sealed-named file whose content is plain is refused before any question', async () => {
    const sealedEntry = {
      id: 'veloq-2026-10-01.sealed',
      timestamp: CHECKED.writtenAt,
    } as BackupEntry;
    jest.requireMock('expo-file-system/legacy').readAsStringAsync.mockResolvedValueOnce(ZIP_HEAD);

    await expect(restoreBackendEntry(backend, sealedEntry, t, jest.fn())).rejects.toThrow();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(restoreRecordBackup).not.toHaveBeenCalled();
  });

  it('a folder listing that cannot name the device is still asked about by the device the record names', async () => {
    const folder = { id: 'folder', download } as unknown as BackupBackend;
    const unnamed = {
      id: 'veloq-backup-2026-10-01-120000.sealed',
      timestamp: CHECKED.writtenAt,
    } as BackupEntry;
    jest
      .requireMock('expo-file-system/legacy')
      .readAsStringAsync.mockResolvedValueOnce(SEALED_HEAD);
    mockChecks.checkRecordBackup.mockImplementation(async () => ({
      ...CHECKED,
      sealed: true,
      deviceName: 'Kestrel Tablet',
    }));

    await restoreBackendEntry(folder, unnamed, t, jest.fn());

    expect(confirmed().message).toContain('"device":"Kestrel Tablet"');
  });

  it('a plain backup held for sign-in is asked about as not encrypted', async () => {
    jest.mocked(holdImportWhileSignedOut).mockResolvedValueOnce(true);

    const outcome = await restoreBackendEntry(backend, entry, t, jest.fn());

    expect(outcome).toBe('held');
    expect(confirmed().message).toContain('backup.checkedPlainFromDestination');
  });
});
