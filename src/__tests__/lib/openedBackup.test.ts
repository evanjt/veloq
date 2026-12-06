/**
 * Scenario: a backup reaches the app from outside it. iOS opens a mailed zip as a copy in the
 * app's Inbox, a file manager on Android hands over a content URI that names no file, another
 * app shares a file, or the file arrives while the launch has not yet opened the engine.
 *
 * Expected behaviour: each goes through the import path with a name that says its kind, from its
 * own name or else its first bytes, and the copies the app made are deleted. A signed-in
 * athlete's file waits for the engine and restores once it opens. Links that are not files pass
 * through untouched.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { clearSharedPayloads, getResolvedSharedPayloadsAsync } from 'expo-sharing';

import { markPlatformRecordAnswered } from '@/features/settings/lib/autobackup/autoBackup';
import { importWaitsForSignIn } from '@/features/settings/lib/backup';
import { importBackupFile } from '@/features/settings/lib/importBackupFile';
import {
  applyOpenedFile,
  fileNameOf,
  openedFrom,
  receiveOpenedFile,
} from '@/features/settings/lib/openedBackup';
import { getStoredCredentials } from '@/shared/app/AuthStore';
import { readImportProgress, startCollectionImport } from '@/shared/native/collectionImport';

const t = ((key: string) => key) as never;
let mockHead = '';

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///docs/',
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  makeDirectoryAsync: jest.fn(async () => undefined),
  copyAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
  readAsStringAsync: jest.fn(async () => mockHead),
}));
jest.mock('expo-sharing', () => ({
  ...jest.requireActual('expo-sharing'),
  getResolvedSharedPayloadsAsync: jest.fn(async () => []),
  clearSharedPayloads: jest.fn(),
}));
jest.mock('@/features/settings/lib/importBackupFile', () => ({
  importBackupFile: jest.fn(async () => ({ success: true, activityCount: 0 })),
}));
jest.mock('@/features/settings/lib/backup', () => ({ importWaitsForSignIn: jest.fn(() => false) }));
jest.mock('@/features/settings/lib/autobackup/autoBackup', () => ({
  markPlatformRecordAnswered: jest.fn(),
}));
jest.mock('@/shared/native/collectionImport', () => ({
  startCollectionImport: jest.fn(() => true),
  readImportProgress: jest.fn(() => ({ phase: 'Done', failed: 0, stored: 1 })),
}));
jest.mock('veloqrs', () => ({ FfiImportPhase: { Running: 'Running', Done: 'Done' } }));
jest.mock('@/shared/app/AuthStore', () => ({
  getStoredCredentials: jest.fn(() => ({ athleteId: 'i1001' })),
}));

const imported = jest.mocked(importBackupFile);

/** The name and the copy the import path was handed. */
function importedAs(): { uri: string; name: string } {
  expect(imported).toHaveBeenCalledTimes(1);
  const [uri, name] = imported.mock.calls[0]!;
  return { uri, name };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHead = '';
  jest.mocked(importWaitsForSignIn).mockReturnValue(false);
  jest.mocked(getStoredCredentials).mockReturnValue({ athleteId: 'i1001' } as never);
  jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([]);
  jest.mocked(startCollectionImport).mockReturnValue(true);
  jest.mocked(readImportProgress).mockReturnValue({ phase: 'Done', failed: 0, stored: 1 } as never);
  imported.mockResolvedValue({
    success: true,
    unplacedCount: 0,
    drops: { notRestored: 0, namesNotRestored: 0, exportHomeLeftOut: false },
  });
});

describe('which links are files', () => {
  it.each([
    'file:///var/mobile/Containers/Data/Application/A1/Documents/Inbox/backup.zip',
    'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fx.veloq',
    'veloq://expo-sharing',
  ])('takes %s', (url) => {
    expect(openedFrom(url)).not.toBeNull();
  });

  it.each(['veloq://activity/a42', 'https://intervals.icu', 'veloq://expo-sharing/extra', ''])(
    'passes %s through',
    (url) => {
      expect(openedFrom(url)).toBeNull();
      expect(receiveOpenedFile(url)).toBe(false);
    }
  );

  it('reads the file name out of a document provider id', () => {
    expect(
      fileNameOf(
        'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fold.veloqdb'
      )
    ).toBe('old.veloqdb');
    expect(fileNameOf('file:///docs/Inbox/veloq%20backup.zip')).toBe('veloq backup.zip');
    expect(fileNameOf('content://mail.provider/attachments/0.1/BEST/false')).toBe('false');
  });
});

describe('restoring an opened file', () => {
  it('imports an iOS Inbox copy by its name and deletes both copies', async () => {
    const inbox = 'file:///docs/Inbox/veloq-2026-10-01.zip';
    expect(receiveOpenedFile(inbox)).toBe(true);

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    const { uri, name } = importedAs();
    expect(name).toBe('veloq-2026-10-01.zip');
    expect(uri).toMatch(/^file:\/\/\/cache\/restores\//);
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({ from: inbox, to: uri });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(uri, { idempotent: true });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(inbox, { idempotent: true });
    expect(markPlatformRecordAnswered).toHaveBeenCalled();
  });

  it('imports an opened sealed backup by its name and deletes both copies', async () => {
    const inbox = 'file:///docs/Inbox/veloq-backup-2026-03-14-073005.sealed';
    expect(receiveOpenedFile(inbox)).toBe(true);

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(importedAs().name).toBe('veloq-backup-2026-03-14-073005.sealed');
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(inbox, { idempotent: true });
  });

  it.each([
    ['UEsDBBQAAAAIAA', 'false.zip'],
    ['U1FMaXRlIGZvcm1hdCAzAA', 'false.veloqdb'],
    ['eyJ2ZXJzaW9uIjox', 'false.veloq'],
    ['VlFTRUFMRUQAAQAAAAAAAA', 'false.sealed'],
  ])('names a file that does not name itself by its first bytes %s', async (head, expected) => {
    mockHead = head;
    receiveOpenedFile('content://mail.provider/attachments/0.1/BEST/false');

    await applyOpenedFile(t);

    expect(importedAs().name).toBe(expected);
    // A provider's file is the provider's, never deleted.
    expect(FileSystem.deleteAsync).toHaveBeenCalledTimes(1);
  });

  it('hands a file of no known kind over under its own name, for the import to refuse', async () => {
    mockHead = 'iVBORw0KGgo';
    imported.mockResolvedValueOnce({ success: false, refusal: 'missing' });
    receiveOpenedFile('content://mail.provider/attachments/0.1/BEST/false');

    await applyOpenedFile(t);

    expect(importedAs().name).toBe('false');
    expect(markPlatformRecordAnswered).not.toHaveBeenCalled();
  });

  it('imports a shared file and clears the share', async () => {
    jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([
      {
        value: 'content://a/b',
        shareType: 'file',
        contentUri: 'content://downloads/public/77',
        contentType: 'file',
        contentMimeType: 'application/zip',
        originalName: 'ride-backup.zip',
        contentSize: 1024,
      },
    ]);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    expect(importedAs().name).toBe('ride-backup.zip');
    expect(FileSystem.copyAsync).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'content://downloads/public/77' })
    );
    expect(clearSharedPayloads).toHaveBeenCalled();
  });

  it('takes nothing from a share that carries no file', async () => {
    receiveOpenedFile('veloq://expo-sharing');

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(imported).not.toHaveBeenCalled();
    expect(clearSharedPayloads).toHaveBeenCalled();
  });

  it('keeps a signed-in file until the engine opens, then restores it once', async () => {
    jest.mocked(importWaitsForSignIn).mockReturnValue(true);
    receiveOpenedFile('file:///docs/Inbox/early.zip');

    await expect(applyOpenedFile(t)).resolves.toBe(false);
    expect(imported).not.toHaveBeenCalled();

    jest.mocked(importWaitsForSignIn).mockReturnValue(false);
    await expect(applyOpenedFile(t)).resolves.toBe(true);
    expect(importedAs().name).toBe('early.zip');

    await expect(applyOpenedFile(t)).resolves.toBe(false);
    expect(imported).toHaveBeenCalledTimes(1);
  });

  it('hands a signed-out file to the import path, which holds it for sign-in', async () => {
    jest.mocked(importWaitsForSignIn).mockReturnValue(true);
    jest.mocked(getStoredCredentials).mockReturnValue({ athleteId: null } as never);
    receiveOpenedFile('file:///docs/Inbox/before-sign-in.veloq');

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(importedAs().name).toBe('before-sign-in.veloq');
  });

  it('deletes its copy when the import throws', async () => {
    imported.mockRejectedValueOnce(new Error('disk full'));
    jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
    receiveOpenedFile('file:///docs/Inbox/broken.zip');

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    const { uri } = importedAs();
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(uri, { idempotent: true });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith('file:///docs/Inbox/broken.zip', {
      idempotent: true,
    });
  });
});

describe('an activity file opened into the app', () => {
  const base64 = (bytes: Uint8Array | string) =>
    Buffer.from(typeof bytes === 'string' ? bytes : bytes).toString('base64');
  const fitHead = () => {
    const bytes = new Uint8Array(14);
    bytes[0] = 14;
    bytes.set(Buffer.from('.FIT'), 8);
    return base64(bytes);
  };
  const gpxHead = base64(
    '<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by a tool -->\n<gpx version="1.1">'
  );
  const tcxHead = base64(
    '\ufeff<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">'
  );

  /** The directory handed to the engine and the file moved or copied into it. */
  function startedOn(): string {
    expect(startCollectionImport).toHaveBeenCalledTimes(1);
    return jest.mocked(startCollectionImport).mock.calls[0]![0];
  }

  it.each([
    ['a FIT', fitHead(), 'ride.fit'],
    ['a GPX', gpxHead, 'ride.gpx'],
    ['a TCX', tcxHead, 'ride.tcx'],
  ])('imports %s file as an activity, never as a backup', async (_label, head, name) => {
    mockHead = head;
    const inbox = `file:///docs/Inbox/${name}`;
    receiveOpenedFile(inbox);

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(imported).not.toHaveBeenCalled();
    expect(startedOn()).toMatch(/^file:\/\/\/cache\/collection-imports\//);
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(new RegExp(`/${name}$`)),
    });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(startedOn(), { idempotent: true });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(inbox, { idempotent: true });
  });

  it('gives a file the provider left unnamed the extension its bytes say', async () => {
    mockHead = fitHead();
    receiveOpenedFile('content://mail.provider/attachments/0.1/BEST/false');

    await applyOpenedFile(t);

    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(/\/false\.fit$/),
    });
  });

  it('keeps a backup on the restore path', async () => {
    mockHead = 'UEsDB';
    receiveOpenedFile('file:///docs/Inbox/veloq.zip');

    await applyOpenedFile(t);

    expect(startCollectionImport).not.toHaveBeenCalled();
    expect(imported).toHaveBeenCalledTimes(1);
  });

  it('keeps an XML file of another root off the import', async () => {
    mockHead = base64('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg">');
    receiveOpenedFile('file:///docs/Inbox/picture.svg');

    await applyOpenedFile(t);

    expect(startCollectionImport).not.toHaveBeenCalled();
  });

  it('takes a second file after the first import settles', async () => {
    mockHead = fitHead();
    let reads = 0;
    jest
      .mocked(readImportProgress)
      .mockImplementation(
        () => ({ phase: reads++ === 0 ? 'Running' : 'Done', failed: 0, stored: 1 }) as never
      );
    jest.useFakeTimers();
    try {
      receiveOpenedFile('file:///docs/Inbox/first.fit');
      const first = applyOpenedFile(t);
      receiveOpenedFile('file:///docs/Inbox/second.fit');
      await jest.advanceTimersByTimeAsync(5000);
      await first;
      await jest.advanceTimersByTimeAsync(5000);
      expect(startCollectionImport).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('cleans up and says so when the engine will not start the import', async () => {
    mockHead = fitHead();
    jest.mocked(startCollectionImport).mockReturnValue(false);
    const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
    receiveOpenedFile('file:///docs/Inbox/busy.fit');

    await applyOpenedFile(t);

    expect(alert).toHaveBeenCalled();
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(startedOn(), { idempotent: true });
  });
});
