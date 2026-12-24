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
import {
  clearSharedPayloads,
  getResolvedSharedPayloadsAsync,
  getSharedPayloads,
} from 'expo-sharing';

import { markPlatformRecordAnswered } from '@/features/settings/lib/autobackup/autoBackup';
import { importWaitsForSignIn } from '@/features/settings/lib/backup/backup';
import { importBackupFile } from '@/features/settings/lib/backup/importBackupFile';
import {
  applyOpenedFile,
  deleteOpenedActivityFiles,
  deleteOpenedPreview,
  fileNameOf,
  openedFrom,
  receiveOpenedFile,
  sweepOpenedPreviews,
  sweepSharedCopies,
} from '@/features/settings/lib/backup/openedBackup';
import { FfiImportPhase } from 'veloqrs';
import { getStoredCredentials } from '@/shared/app/AuthStore';
import { initialLockState, useAppLock } from '@/shared/app/appLock';
import { appGroupPath } from '@/shared/native/appGroup';
import {
  readImportProgress,
  scanCollection,
  stagedImportName,
} from '@/shared/native/collectionImport';
import { router } from 'expo-router';

const t = ((key: string) => key) as never;
let mockHead = '';
/** What the engine names an opened file: its own name, another, or null for a file it does not read. */
let mockStaged: string | null = null;
const mockOwnName = '';
/** The entries the activity queue holds, as the documents directory would list them. */
let mockQueued: string[] = [];
/** The entries the preview folder holds. */
let mockPreviews: string[] = [];
/** The folders the App Group's shared-into folder holds. */
let mockGroupCopies: string[] = [];
/** The entries the documents directory's Inbox holds. */
let mockInbox: string[] = [];
/** Every uri deleted. */
let mockDeleted: string[] = [];

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///docs/',
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  makeDirectoryAsync: jest.fn(async (uri: string) => {
    const entry = /\/opened-activities\/([^/]+)\/?$/.exec(uri)?.[1];
    if (entry) mockQueued.push(entry);
  }),
  copyAsync: jest.fn(async () => undefined),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const out = /\/opened-activities\/([^/]+)\/?$/.exec(from)?.[1];
    const back = /\/opened-previews\/([^/]+)\/?$/.exec(from)?.[1];
    if (out) mockQueued = mockQueued.filter((name) => name !== out);
    if (back) mockPreviews = mockPreviews.filter((name) => name !== back);
    const into = /\/opened-previews\/([^/]+)\/?$/.exec(to)?.[1];
    const queued = /\/opened-activities\/([^/]+)\/?$/.exec(to)?.[1];
    if (into) mockPreviews.push(into);
    if (queued) mockQueued.push(queued);
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    mockDeleted.push(uri);
    const entry = /\/opened-activities\/([^/]+)\/?$/.exec(uri)?.[1];
    if (entry) mockQueued = mockQueued.filter((name) => name !== entry);
    const preview = /\/opened-previews\/([^/]+)\/?$/.exec(uri)?.[1];
    if (preview) mockPreviews = mockPreviews.filter((name) => name !== preview);
  }),
  readAsStringAsync: jest.fn(async () => mockHead),
  readDirectoryAsync: jest.fn(async (uri: string) => {
    if (uri.includes('shared-into')) return [...mockGroupCopies];
    if (uri.includes('/Inbox/')) return [...mockInbox];
    return uri.includes('opened-previews') ? [...mockPreviews] : [...mockQueued];
  }),
  getInfoAsync: jest.fn(async () => ({ exists: true })),
}));
jest.mock('expo-sharing', () => ({
  ...jest.requireActual('expo-sharing'),
  getResolvedSharedPayloadsAsync: jest.fn(async () => []),
  getSharedPayloads: jest.fn(() => []),
  clearSharedPayloads: jest.fn(),
}));
jest.mock('@/features/settings/lib/backup/importBackupFile', () => ({
  importBackupFile: jest.fn(async () => ({ success: true, activityCount: 0 })),
}));
jest.mock('@/features/settings/lib/backup/backup', () => ({
  importWaitsForSignIn: jest.fn(() => false),
}));
jest.mock('@/features/settings/lib/autobackup/autoBackup', () => ({
  markPlatformRecordAnswered: jest.fn(),
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: jest.fn() },
}));
jest.mock('@/shared/native/collectionImport', () => ({
  stagedImportName: jest.fn((_uri: string, name: string) =>
    mockStaged === mockOwnName ? name : mockStaged
  ),
  scanCollection: jest.fn(),
  readImportProgress: jest.fn(() => ({ phase: 'Done', failed: 0, stored: 1 })),
}));
jest.mock('@/shared/native/appGroup', () => ({ appGroupPath: jest.fn(() => null) }));
jest.mock('@/shared/app/AuthStore', () => ({
  getStoredCredentials: jest.fn(() => ({ athleteId: 'i1001' })),
}));

const imported = jest.mocked(importBackupFile);

const noTotals = {
  new: 0,
  enhances: 0,
  held: 0,
  notActivity: 0,
  unsupported: 0,
  unreadable: 0,
  copies: 0,
};
/** A scan that stored its one new file straight away. */
const storedByScan = () => ({ runId: 7, totals: { ...noTotals, new: 1 }, imported: true });
/** A scan that left a run for the preview. */
const previewedByScan = (runId = 9) => ({
  runId,
  totals: { ...noTotals, new: 2, held: 1 },
  imported: false,
});

/** The name and the copy the import path was handed. */
function importedAs(): { uri: string; name: string } {
  expect(imported).toHaveBeenCalledTimes(1);
  const [uri, name] = imported.mock.calls[0]!;
  return { uri, name };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHead = '';
  mockStaged = null;
  mockQueued = [];
  mockPreviews = [];
  mockGroupCopies = [];
  mockInbox = [];
  mockDeleted = [];
  jest.mocked(getSharedPayloads).mockReturnValue([]);
  jest.mocked(scanCollection).mockResolvedValue(storedByScan());
  jest.mocked(importWaitsForSignIn).mockReturnValue(false);
  jest.mocked(getStoredCredentials).mockReturnValue({ athleteId: 'i1001' } as never);
  jest.mocked(appGroupPath).mockReturnValue(null);
  jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([]);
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

  it('imports every file of a share of several', async () => {
    const file = (n: number) => ({
      value: `content://a/${n}`,
      shareType: 'file',
      contentUri: `content://downloads/public/${n}`,
      contentType: 'file',
      contentMimeType: 'application/zip',
      originalName: `ride-${n}.zip`,
      contentSize: 1024,
    });
    jest
      .mocked(getResolvedSharedPayloadsAsync)
      .mockResolvedValue([file(1), file(2), file(3)] as never);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    expect(imported.mock.calls.map((call) => call[1])).toEqual([
      'ride-1.zip',
      'ride-2.zip',
      'ride-3.zip',
    ]);
    expect(clearSharedPayloads).toHaveBeenCalledTimes(1);
  });

  it("deletes the share extension's folder once its file is taken, and nothing else of the group", async () => {
    jest.mocked(appGroupPath).mockReturnValue('/group/');
    const copy = (id: string, name: string) => ({
      value: `file:///group/shared-into/${id}/${name}`,
      shareType: 'file',
      contentUri: `file:///group/shared-into/${id}/${name}`,
      contentType: 'file',
      contentMimeType: 'application/octet-stream',
      originalName: name,
      contentSize: 1024,
    });
    jest
      .mocked(getResolvedSharedPayloadsAsync)
      .mockResolvedValue([copy('A1', 'ride.zip'), copy('B2', 'ride.zip')] as never);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    expect(imported).toHaveBeenCalledTimes(2);
    const deleted = jest.mocked(FileSystem.deleteAsync).mock.calls.map(([uri]) => uri);
    expect(deleted).toEqual(
      expect.arrayContaining(['file:///group/shared-into/A1/', 'file:///group/shared-into/B2/'])
    );
    expect(deleted.filter((uri) => uri.startsWith('file:///group/'))).toHaveLength(2);
  });

  it('leaves a file another app shares by its own URI where it is', async () => {
    jest.mocked(appGroupPath).mockReturnValue('/group/');
    jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([
      {
        value: 'file:///group/routes.db',
        shareType: 'file',
        contentUri: 'file:///group/routes.db',
        contentType: 'file',
        contentMimeType: 'application/octet-stream',
        originalName: 'routes.db',
        contentSize: 1024,
      },
    ]);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    const deleted = jest.mocked(FileSystem.deleteAsync).mock.calls.map(([uri]) => uri);
    expect(deleted.filter((uri) => uri.startsWith('file:///group/'))).toEqual([]);
  });

  it("deletes the Android share's folder under the cache once its file is taken", async () => {
    jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([
      {
        value: 'file:/cache/shared-into/A1/ride.fit',
        shareType: 'file',
        contentUri: 'file:/cache/shared-into/A1/ride.fit',
        contentType: 'file',
        contentMimeType: 'application/octet-stream',
        originalName: 'ride.fit',
        contentSize: 1024,
      },
    ]);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    expect(imported).toHaveBeenCalledTimes(1);
    const deleted = jest.mocked(FileSystem.deleteAsync).mock.calls.map(([uri]) => uri);
    expect(deleted).toContain('file:///cache/shared-into/A1/');
    expect(deleted.filter((uri) => uri.startsWith('file:///cache/shared-into/'))).toEqual([
      'file:///cache/shared-into/A1/',
    ]);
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
  /** The head of a zip whose entries are these names, each a local file header and a few bytes. */
  const zipHead = (...names: string[]) =>
    base64(
      Buffer.concat(
        names.map((name) => {
          const nameBytes = Buffer.from(name);
          const header = Buffer.alloc(30);
          header.set([0x50, 0x4b, 0x03, 0x04], 0);
          header.writeUInt16LE(20, 4);
          header.writeUInt32LE(4, 18);
          header.writeUInt32LE(4, 22);
          header.writeUInt16LE(nameBytes.length, 26);
          return Buffer.concat([header, nameBytes, Buffer.from('data')]);
        })
      )
    );

  /** The directory handed to the engine's scan, holding the file copied into it. */
  function scannedOn(): string {
    expect(scanCollection).toHaveBeenCalledTimes(1);
    return jest.mocked(scanCollection).mock.calls[0]![0];
  }
  const unstorable = { totals: noTotals, imported: false, halt: { tag: 'Unstorable' } };

  it.each([
    ['a FIT', 'ride.fit'],
    ['a GPX', 'ride.gpx'],
    ['a TCX', 'ride.tcx'],
  ])('imports %s file as an activity, never as a backup', async (_label, name) => {
    mockStaged = mockOwnName;
    const inbox = `file:///docs/Inbox/${name}`;
    receiveOpenedFile(inbox);

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(imported).not.toHaveBeenCalled();
    expect(scannedOn()).toMatch(/^file:\/\/\/docs\/opened-previews\//);
    expect(scanCollection).toHaveBeenCalledWith(scannedOn(), 'opened');
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(new RegExp(`/opened-activities/[^/]+/${name}$`)),
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(scannedOn(), { idempotent: true });
    expect(mockPreviews).toHaveLength(0);
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(inbox, { idempotent: true });
  });

  it('stages a file the provider left unnamed under the name the engine gives it', async () => {
    mockStaged = 'false.fit';
    receiveOpenedFile('content://mail.provider/attachments/0.1/BEST/false');

    await applyOpenedFile(t);

    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(/\/opened-activities\/[^/]+\/false\.fit$/),
    });
  });

  it('keeps a backup on the restore path', async () => {
    mockHead = 'UEsDB';
    receiveOpenedFile('file:///docs/Inbox/veloq.zip');

    await applyOpenedFile(t);

    expect(scanCollection).not.toHaveBeenCalled();
    expect(imported).toHaveBeenCalledTimes(1);
  });

  it('imports a zip of activity files as an archive of rides, never as a backup', async () => {
    mockStaged = mockOwnName;
    receiveOpenedFile('file:///docs/Inbox/rides.zip');

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(imported).not.toHaveBeenCalled();
    expect(scanCollection).toHaveBeenCalledTimes(1);
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(/\/opened-activities\/[^/]+\/rides\.zip$/),
    });
    expect(markPlatformRecordAnswered).not.toHaveBeenCalled();
  });

  it('leaves a zip of rides at the preview, kept on disk until its run is confirmed', async () => {
    mockStaged = mockOwnName;
    jest.mocked(scanCollection).mockResolvedValue(previewedByScan(9));
    receiveOpenedFile('file:///docs/Inbox/rides.zip');

    await applyOpenedFile(t);

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/import-collection',
      params: { runId: '9' },
    });
    expect(mockPreviews).toHaveLength(1);
    expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
      expect.stringMatching(/opened-previews/),
      expect.anything()
    );
    expect(mockQueued).toHaveLength(0);
  });

  it.each([
    ['../../garmin-swap/i1.previous.fit', 'i1.previous.fit'],
    ['..\\..\\files\\ride.fit', 'ride.fit'],
    ['..%2F..%2Fride.fit', '.._2F.._2Fride.fit'],
    ['Ride #3.fit', 'Ride _3.fit'],
    ['..', 'blob.fit'],
    ['', 'blob.fit'],
  ])('stages a file shared as %j inside its own folder as %j', async (sent, staged) => {
    jest
      .mocked(stagedImportName)
      .mockImplementationOnce((_uri, name) =>
        name.toLowerCase().endsWith('.fit') ? name : `${name}.fit`
      );
    jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([
      {
        value: 'content://a/b',
        shareType: 'file',
        contentUri: 'file:///cache/shared-into/1/blob',
        contentType: 'file',
        contentMimeType: 'application/octet-stream',
        originalName: sent,
        contentSize: 1024,
      },
    ]);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    const targets = jest
      .mocked(FileSystem.copyAsync)
      .mock.calls.map(([options]) => (options as { to: string }).to)
      .filter((to) => to.includes('/opened-activities/'));
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatch(new RegExp(`/opened-activities/[^/]+/${staged}$`));
  });

  it('tells a shared file from an opened one by the origin it scans under', async () => {
    mockStaged = mockOwnName;
    jest.mocked(getResolvedSharedPayloadsAsync).mockResolvedValue([
      {
        value: 'content://a/b',
        shareType: 'file',
        contentUri: 'content://downloads/public/77',
        contentType: 'file',
        contentMimeType: 'application/octet-stream',
        originalName: 'ride.fit',
        contentSize: 1024,
      },
    ]);
    receiveOpenedFile('veloq://expo-sharing');

    await applyOpenedFile(t);

    expect(scanCollection).toHaveBeenCalledWith(expect.any(String), 'share');
  });

  it('drops a file the scan could not read, and says so', async () => {
    mockStaged = mockOwnName;
    jest.mocked(scanCollection).mockResolvedValue({
      totals: noTotals,
      imported: false,
      halt: { tag: 'Unreadable' },
    } as never);
    receiveOpenedFile('file:///docs/Inbox/torn.fit');

    await applyOpenedFile(t);

    expect(router.push).not.toHaveBeenCalled();
    expect(mockPreviews).toHaveLength(0);
    expect(mockQueued).toHaveLength(0);
  });

  it('imports a gzipped FIT as an activity file under its own name', async () => {
    mockStaged = mockOwnName;
    receiveOpenedFile('content://com.android.externalstorage.documents/document/ride.fit.gz');

    await applyOpenedFile(t);

    expect(imported).not.toHaveBeenCalled();
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(/\/opened-activities\/[^/]+\/ride\.fit\.gz$/),
    });
  });

  it('stages a shared .tgz under its own name, which the walk opens as a tar', async () => {
    mockStaged = mockOwnName;
    receiveOpenedFile('file:///docs/Inbox/week.tgz');

    await applyOpenedFile(t);

    expect(stagedImportName).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      'week.tgz'
    );
    expect(imported).not.toHaveBeenCalled();
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
      to: expect.stringMatching(/\/opened-activities\/[^/]+\/week\.tgz$/),
    });
  });

  it('keeps a zip holding a Veloq record on the restore path', async () => {
    mockHead = zipHead('record.json');
    receiveOpenedFile('file:///docs/Inbox/veloq-backup.zip');

    await applyOpenedFile(t);

    expect(scanCollection).not.toHaveBeenCalled();
    expect(imported).toHaveBeenCalledTimes(1);
    expect(importedAs().name).toBe('veloq-backup.zip');
  });

  it('keeps an XML file of another root off the import', async () => {
    mockHead = base64('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg">');
    receiveOpenedFile('file:///docs/Inbox/picture.svg');

    await applyOpenedFile(t);

    expect(scanCollection).not.toHaveBeenCalled();
  });

  it('takes a second file after the first import settles', async () => {
    mockStaged = mockOwnName;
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
      expect(scanCollection).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the file mockQueued when the engine will not start the import, and imports it later', async () => {
    mockStaged = mockOwnName;
    jest.mocked(scanCollection).mockResolvedValueOnce(unstorable as never);
    receiveOpenedFile('file:///docs/Inbox/busy.fit');

    await applyOpenedFile(t);

    expect(mockQueued).toHaveLength(1);
    expect(mockPreviews).toHaveLength(0);
    expect(imported).not.toHaveBeenCalled();

    await applyOpenedFile(t);

    expect(scanCollection).toHaveBeenCalledTimes(2);
    expect(mockQueued).toHaveLength(0);
  });

  it('keeps a file opened with no session until a library starts, then imports it', async () => {
    mockStaged = mockOwnName;
    jest.mocked(importWaitsForSignIn).mockReturnValue(true);
    jest.mocked(getStoredCredentials).mockReturnValue({ athleteId: null } as never);
    receiveOpenedFile('file:///docs/Inbox/cold.fit');

    await applyOpenedFile(t);

    expect(scanCollection).not.toHaveBeenCalled();
    expect(mockQueued).toHaveLength(1);
    expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
      expect.stringMatching(/opened-activities/),
      expect.anything()
    );

    jest.mocked(importWaitsForSignIn).mockReturnValue(false);
    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(scannedOn()).toMatch(/^file:\/\/\/docs\/opened-previews\//);
    expect(mockQueued).toHaveLength(0);
  });

  it('queues a file opened while another import runs behind that job', async () => {
    mockStaged = mockOwnName;
    jest
      .mocked(scanCollection)
      .mockImplementation(async () =>
        jest.mocked(readImportProgress)().phase !== FfiImportPhase.Running
          ? storedByScan()
          : (unstorable as never)
      );
    let reads = 0;
    jest
      .mocked(readImportProgress)
      .mockImplementation(
        () => ({ phase: reads++ < 2 ? FfiImportPhase.Running : FfiImportPhase.Done }) as never
      );
    jest.useFakeTimers();
    try {
      receiveOpenedFile('file:///docs/Inbox/during.fit');
      const done = applyOpenedFile(t);
      await jest.advanceTimersByTimeAsync(5000);
      await done;
      expect(scanCollection).toHaveBeenCalledTimes(1);
      expect(mockQueued).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('deletes the folder of a run left for the preview when asked', async () => {
    mockStaged = mockOwnName;
    jest.mocked(scanCollection).mockResolvedValue(previewedByScan(9));
    receiveOpenedFile('file:///docs/Inbox/rides.zip');
    await applyOpenedFile(t);
    expect(mockPreviews).toHaveLength(1);

    await deleteOpenedPreview(9);
    expect(mockPreviews).toHaveLength(0);

    await deleteOpenedPreview(9);
    await deleteOpenedPreview(404);
  });

  it('removes preview folders no run holds when a launch sweeps them', async () => {
    mockPreviews = ['opened-old', 'share-old'];

    await sweepOpenedPreviews();

    expect(mockPreviews).toHaveLength(0);
  });

  it('keeps preview folders while an import is running', async () => {
    mockPreviews = ['opened-old'];
    jest.mocked(readImportProgress).mockReturnValue({ phase: FfiImportPhase.Running } as never);

    await sweepOpenedPreviews();

    expect(mockPreviews).toEqual(['opened-old']);
  });
});

/**
 * Scenario: with Veloq locked, someone opens a backup file into it, or the athlete opens a ride.
 * Expected behaviour: the backup is copied in at once and its restore question waits for the
 * unlock, then is asked once; an activity file is not a question and is stored without waiting.
 */
describe('a file opened while Veloq is locked', () => {
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    useAppLock.setState(initialLockState({ on: true, askAfterMs: 0 }), true);
  });

  afterEach(() => {
    useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);
  });

  vaultIt('asks nothing about a backup until unlocked, then asks once', async () => {
    receiveOpenedFile('file:///docs/Inbox/veloq-2026-10-01.zip');

    let done = false;
    const applying = applyOpenedFile(t).then(() => {
      done = true;
    });
    for (let i = 0; i < 5; i++) await settled();

    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: 'file:///docs/Inbox/veloq-2026-10-01.zip',
      to: expect.stringMatching(/^file:\/\/\/cache\/restores\//),
    });
    expect(imported).not.toHaveBeenCalled();
    expect(done).toBe(false);

    useAppLock.setState({ locked: false });
    await applying;

    expect(imported).toHaveBeenCalledTimes(1);
  });

  vaultIt('stores an activity file without waiting for the unlock', async () => {
    mockStaged = mockOwnName;
    const bytes = new Uint8Array(14);
    bytes[0] = 14;
    bytes.set(Buffer.from('.FIT'), 8);
    mockHead = Buffer.from(bytes).toString('base64');
    receiveOpenedFile('file:///docs/Inbox/ride.fit');

    await expect(applyOpenedFile(t)).resolves.toBe(true);

    expect(scanCollection).toHaveBeenCalledTimes(1);
    expect(useAppLock.getState().locked).toBe(true);
  });
});

describe('the copies a share or an opened file leaves behind', () => {
  const group = '/group/';
  const waiting = (folder: string) => ({
    shareType: 'file',
    value: `file://${group}shared-into/${folder}/ride.fit`,
  });

  beforeEach(() => {
    jest.mocked(appGroupPath).mockReturnValue(group);
  });

  it('deletes a shared-into folder no waiting payload names and keeps one it does', async () => {
    mockGroupCopies = ['A1', 'B2'];
    jest.mocked(getSharedPayloads).mockReturnValue([waiting('B2')] as never);

    await sweepSharedCopies();

    expect(mockDeleted).toEqual([`file://${group}shared-into/A1/`]);
  });

  it('keeps every folder of a payload that names several, and deletes them all when none waits', async () => {
    mockGroupCopies = ['A1', 'B2'];
    jest.mocked(getSharedPayloads).mockReturnValue([waiting('A1'), waiting('B2')] as never);
    await sweepSharedCopies();
    expect(mockDeleted).toEqual([]);

    jest.mocked(getSharedPayloads).mockReturnValue([]);
    await sweepSharedCopies();
    expect(mockDeleted).toHaveLength(2);
  });

  it('deletes nothing from the group when the waiting payloads cannot be read', async () => {
    mockGroupCopies = ['A1'];
    jest.mocked(getSharedPayloads).mockImplementation(() => {
      throw new Error('no native module');
    });

    await sweepSharedCopies();

    expect(mockDeleted).toEqual([]);
  });

  it('deletes an Inbox file no link names and keeps the one the waiting link names', async () => {
    mockInbox = ['old.zip', 'now.zip'];
    receiveOpenedFile('file:///docs/Inbox/now.zip');

    await sweepSharedCopies();

    expect(mockDeleted).toEqual(['file:///docs/Inbox/old.zip']);
  });

  it('wipes the waiting payload and the Inbox with the library', async () => {
    await deleteOpenedActivityFiles();

    expect(clearSharedPayloads).toHaveBeenCalled();
    expect(mockDeleted).toContain('file:///docs/Inbox/');
  });

  it('forgets a waiting link whose copy the wipe deleted', async () => {
    receiveOpenedFile('file:///docs/Inbox/now.zip');
    await deleteOpenedActivityFiles();

    expect(await applyOpenedFile(t)).toBe(false);
    expect(imported).not.toHaveBeenCalled();
  });
});
