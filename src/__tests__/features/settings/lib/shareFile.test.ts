import { AppState, Alert, Platform, Share } from 'react-native';
import type { AlertButton, AppStateStatus } from 'react-native';
import * as Sharing from 'expo-sharing';
import {
  SECRET_SHARE_GRACE_MS,
  shareExistingFile,
  shareFileBytes,
  shareSecretText,
  shareText,
  SHARE_FAILED_PREFIX,
  takeSharedFiles,
  waitingSharedFileUris,
  sweepSecretExports,
  sweepStaleExports,
} from '@/shared/native/shareFile';
import type { ShareAnchor } from '@/shared/native/shareFile';
import { sweepIdleBackupFiles } from '@/features/settings/lib/backup/backupCache';
import { initialiseI18n } from '@/i18n';
import * as FileSystem from 'expo-file-system/legacy';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('expo-sharing', () => ({
  ...jest.requireActual('expo-sharing'),
  shareAsync: jest.fn(async () => undefined),
  getResolvedSharedPayloadsAsync: jest.fn(async () => []),
  getSharedPayloads: jest.fn(() => []),
  clearSharedPayloads: jest.fn(),
}));
jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: (name: string) =>
    name === 'VeloqSaveDocument' ? { saveDocument: mockSaveDocument } : null,
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ getSetting: mockGetSetting }),
}));

const mockSaveDocument = jest.fn();

const mockGetSetting = jest.fn();

const ZIP = 'file:///data/cache/exports/veloq-records-2026-03-14.zip';

const HELD_FOLDER = 'content://com.android.externalstorage.documents/tree/primary%3ATrailLogs';

const EXPORTS = 'file:///cache/exports/';

/** A share's file: its own folder under a random name, then the readable name. */
function EXPORT_FILE(file: string): RegExp {
  return new RegExp(`^${EXPORTS}share-[^/]+/${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}

const originalOS = Platform.OS;

let alert: jest.SpyInstance;

function buttons(): AlertButton[] {
  expect(alert).toHaveBeenCalledTimes(1);
  return alert.mock.calls[0][2] as AlertButton[];
}

function press(label: string): void {
  const button = buttons().find((b) => b.text === label);
  if (!button) throw new Error(`no ${label} button among ${buttons().map((b) => b.text)}`);
  button.onPress?.();
}

/** Let the share call reach its dialog before a button is pressed. */
async function untilAsked(): Promise<void> {
  for (let i = 0; i < 10 && alert.mock.calls.length === 0; i++) await Promise.resolve();
}

function sharedOptions() {
  return jest.mocked(Sharing.shareAsync).mock.calls[0][1] ?? {};
}

/**
 * Scenario: an export, a backup or a recording's FIT file leaves the app.
 *
 * Expected behaviour: on Android the athlete chooses between saving it to the
 * device through the system's create-document screen, with the file's own name
 * and type and the held backup folder as the starting place, and the share
 * chooser. On iOS the share sheet already carries a save target, so it opens
 * straight away.
 */
describe('shareFileDestination', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSaveDocument.mockResolvedValue(true);
    mockGetSetting.mockImplementation((key: string) =>
      key === '__backup_folder' ? HELD_FOLDER : null
    );
  });

  afterEach(() => {
    alert.mockRestore();
    Platform.OS = originalOS;
  });

  describe('on Android', () => {
    beforeEach(() => {
      Platform.OS = 'android';
    });

    it('saves through the create-document screen with the file name, and held folder', async () => {
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      press('Save to device');
      await shared;
      expect(mockSaveDocument).toHaveBeenCalledWith(
        '/data/cache/exports/veloq-records-2026-03-14.zip',
        'veloq-records-2026-03-14.zip',
        'application/zip',
        HELD_FOLDER
      );
      expect(Sharing.shareAsync).not.toHaveBeenCalled();
    });

    it('starts from no folder when none is held', async () => {
      mockGetSetting.mockReturnValue(null);
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      press('Save to device');
      await shared;
      expect(mockSaveDocument).toHaveBeenCalledWith(
        expect.any(String),
        'veloq-records-2026-03-14.zip',
        'application/zip',
        null
      );
    });

    it('settles quietly when the create-document screen is backed out of', async () => {
      mockSaveDocument.mockResolvedValue(false);
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      press('Save to device');
      await expect(shared).resolves.toBeUndefined();
    });

    it('rejects when the copy fails, so the caller reports it', async () => {
      mockSaveDocument.mockRejectedValue(new Error('disk full'));
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      press('Save to device');
      await expect(shared).rejects.toThrow('disk full');
    });
  });

  describe('on iOS', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
    });

    it('opens the share sheet at once, which carries its own save target', async () => {
      await shareExistingFile(ZIP, 'zip');
      expect(alert).not.toHaveBeenCalled();
      expect(mockSaveDocument).not.toHaveBeenCalled();
      expect(Sharing.shareAsync).toHaveBeenCalledWith(
        ZIP,
        expect.objectContaining({ mimeType: 'application/zip' })
      );
    });
  });
});

/**
 * Scenario: a file or a link leaves the app through the one share helper.
 *
 * Expected behaviour: every kind of file goes out under a specific type and a
 * readable title, a recording under its name and date rather than its storage
 * id, and on iPad the sheet points at the control that opened it.
 */
describe('shareFileKinds', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'ios';
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('shares without an anchor when the control has gone', async () => {
    await shareExistingFile('file:///cache/exports/x.zip', 'zip', { anchor: { current: null } });
    expect(sharedOptions()).not.toHaveProperty('anchor');
    expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
  });

  it('writes bytes as base64 under the kind extension, and shares them as that kind', async () => {
    const bytes = new Uint8Array([0x0e, 0x10, 0xff, 0x00, 0x41]).buffer;
    await shareFileBytes({ bytes, name: 'Lake loop', kind: 'fit' });
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(EXPORT_FILE('Lake loop.fit')),
      'DhD/AEE=',
      { encoding: FileSystem.EncodingType.Base64 }
    );
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      expect.stringMatching(EXPORT_FILE('Lake loop.fit')),
      expect.any(Object)
    );
    expect(sharedOptions().mimeType).toBe('application/vnd.ant.fit');
    expect(sharedOptions().dialogTitle).toBe('Lake loop.fit');
  });

  it('encodes bytes past one chunk without losing or repeating any', async () => {
    const bytes = new Uint8Array(70_000).map((_, i) => (i * 37) & 0xff);
    await shareFileBytes({ bytes: bytes.buffer, name: 'Long ride', kind: 'fit' });
    expect(jest.mocked(FileSystem.writeAsStringAsync).mock.calls[0][1]).toBe(
      Buffer.from(bytes).toString('base64')
    );
  });

  it('keeps a name with a slash as one file name, so it cannot leave the export folder', async () => {
    await shareFileBytes({ bytes: new Uint8Array([1]).buffer, name: 'Ride 5/6', kind: 'fit' });
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(EXPORT_FILE('Ride 5_6.fit')),
      expect.any(String),
      { encoding: FileSystem.EncodingType.Base64 }
    );
    expect(sharedOptions().dialogTitle).toBe('Ride 5_6.fit');
  });

  it.each([
    ['Hill reps #4', 'Hill reps _4.fit'],
    ['50% effort', '50_ effort.fit'],
  ])('keeps %p out of the file URI, so the share reads the whole name', async (name, file) => {
    await shareFileBytes({ bytes: new Uint8Array([1]).buffer, name, kind: 'fit' });
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(EXPORT_FILE(file)),
      expect.any(String),
      { encoding: FileSystem.EncodingType.Base64 }
    );
    expect(sharedOptions().dialogTitle).toBe(file);
  });

  it('rejects when there is no share sheet, so the caller can say so', async () => {
    jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('unavailable'));
    await expect(shareExistingFile('file:///cache/exports/x.zip', 'zip')).rejects.toThrow(
      'unavailable'
    );
  });

  it('opens without an anchor when the control never answers its measurement', async () => {
    const silent = { current: { measureInWindow: () => {} } } as unknown as ShareAnchor;
    await shareExistingFile('file:///cache/exports/x.zip', 'zip', { anchor: silent });
    expect(sharedOptions()).not.toHaveProperty('anchor');
  });

  it('shares a link with no anchor when there is no control', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await shareText({ message: 'Lake loop' });
    expect(share).toHaveBeenCalledWith({ message: 'Lake loop' }, {});
    share.mockRestore();
  });
});

/**
 * Scenario: the recovery key is saved as a file, which holds it in plain text
 * until the file is gone.
 *
 * Expected behaviour: each file sits in a folder of its own under a random name.
 * A save to the device, or a choice the athlete backs out of, deletes the folder
 * at once. A share keeps it until the app is next in front after a short grace,
 * since the share returns before its target has read the file. A launch removes
 * what an earlier run left, including the plain-name file older builds wrote.
 */
describe('shareSecretText', () => {
  const KEY_FILE = /^file:\/\/\/cache\/exports\/secret-[^/]+\/veloq-recovery-key\.txt$/;
  const BASE_MS = 1_800_000_000_000;

  let now: number;
  let clock: jest.SpyInstance;
  let foreground: ((state: AppStateStatus) => void) | null;
  let appState: jest.SpyInstance;

  function keyFileUri(call = 0): string {
    return jest.mocked(FileSystem.writeAsStringAsync).mock.calls[call][0];
  }

  function folderOf(uri: string): string {
    return uri.slice(0, uri.lastIndexOf('/') + 1);
  }

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    now = BASE_MS;
    clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    foreground = null;
    appState = jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
      foreground = listener;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    mockSaveDocument.mockResolvedValue(true);
    mockGetSetting.mockReturnValue(null);
  });

  afterEach(async () => {
    if (foreground) {
      now += SECRET_SHARE_GRACE_MS;
      foreground('active');
    }
    await Promise.resolve();
    appState.mockRestore();
    clock.mockRestore();
    alert.mockRestore();
    Platform.OS = originalOS;
  });

  describe('on Android', () => {
    beforeEach(() => {
      Platform.OS = 'android';
    });

    it('deletes the folder once a save to the device settles', async () => {
      const shared = shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });
      await untilAsked();
      press('Save to device');
      await shared;

      const uri = keyFileUri();
      expect(uri).toMatch(KEY_FILE);
      expect(mockSaveDocument).toHaveBeenCalledWith(
        expect.stringMatching(/secret-[^/]+\/veloq-recovery-key\.txt$/),
        'veloq-recovery-key.txt',
        'text/plain',
        null
      );
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(folderOf(uri), { idempotent: true });
      expect(Sharing.shareAsync).not.toHaveBeenCalled();
    });

    it('deletes the folder when the athlete backs out of the choice', async () => {
      const shared = shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });
      await untilAsked();
      press('Cancel');
      await shared;

      expect(mockSaveDocument).not.toHaveBeenCalled();
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(folderOf(keyFileUri()), {
        idempotent: true,
      });
    });

    it('keeps the folder for a share until the app is next in front after the grace', async () => {
      const shared = shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });
      await untilAsked();
      press('Share');
      await shared;

      const folder = folderOf(keyFileUri());
      expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(folder, expect.anything());

      now += SECRET_SHARE_GRACE_MS - 1;
      foreground?.('active');
      expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(folder, expect.anything());

      now += 1;
      foreground?.('active');
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(folder, { idempotent: true });
    });
  });

  describe('on iOS', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
    });

    it('gives each write a folder of its own under a random name', async () => {
      await shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });
      await shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });

      const first = keyFileUri(0);
      const second = keyFileUri(1);
      expect(first).toMatch(KEY_FILE);
      expect(second).toMatch(KEY_FILE);
      expect(folderOf(first)).not.toBe(folderOf(second));
    });

    it('deletes the folder when the share fails, and reports the failure', async () => {
      jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('unavailable'));
      await expect(shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' })).rejects.toThrow(
        'unavailable'
      );
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(folderOf(keyFileUri()), {
        idempotent: true,
      });
    });
  });

  describe('at launch', () => {
    it('removes a key file or secret folder an earlier run left, and keeps other exports', async () => {
      jest
        .mocked(FileSystem.readDirectoryAsync)
        .mockResolvedValueOnce([
          'veloq-recovery-key.txt',
          'secret-k3j2h1g4f5',
          'veloq-activities-2026-03-14.zip',
        ]);

      await sweepSecretExports();

      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(
        'file:///cache/exports/veloq-recovery-key.txt',
        {
          idempotent: true,
        }
      );
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith(
        'file:///cache/exports/secret-k3j2h1g4f5/',
        {
          idempotent: true,
        }
      );
      expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
        expect.stringContaining('veloq-activities'),
        expect.anything()
      );
    });

    it('leaves alone a folder this run is still holding for a share', async () => {
      Platform.OS = 'ios';
      await shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });
      const folder = folderOf(keyFileUri());
      const leftover = folder.slice('file:///cache/exports/'.length, -1);
      jest.mocked(FileSystem.readDirectoryAsync).mockResolvedValueOnce([leftover]);

      await sweepSecretExports();

      expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(folder, expect.anything());
    });
  });
});

/**
 * Scenario: a GPX, FIT, CSV or text export is shared out of the app and left in the exports folder.
 *
 * Expected behaviour: each export is written into a folder of its own under a random name, so a
 * grant another app kept for one file never matches the next. Before a new export is written, and
 * at each launch, anything in the exports folder last changed over an hour ago is deleted, whatever
 * its name. A secret folder this run is still holding for a share is left alone.
 */
describe('stale exports', () => {
  const NOW_MS = 1_800_000_000_000;
  const HOUR_S = 60 * 60;

  type Entry = { modifiedAgoS: number; directory?: boolean };

  let clock: jest.SpyInstance;
  let listener: jest.SpyInstance;

  /** Put `entries` in the exports folder, each last changed that long ago. */
  function exportsHold(entries: Record<string, Entry>): void {
    jest
      .mocked(FileSystem.readDirectoryAsync)
      .mockImplementation(async (dir) => (dir === EXPORTS ? Object.keys(entries) : []));
    jest.mocked(FileSystem.getInfoAsync).mockImplementation(async (uri) => {
      const name = uri.slice(EXPORTS.length).replace(/\/$/, '');
      const entry = entries[name];
      if (!entry) return { exists: false, uri, isDirectory: false };
      return {
        exists: true,
        uri,
        isDirectory: entry.directory ?? false,
        size: 1,
        modificationTime: NOW_MS / 1000 - entry.modifiedAgoS,
      };
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'ios';
    clock = jest.spyOn(Date, 'now').mockReturnValue(NOW_MS);
    listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation(
        () => ({ remove: jest.fn() }) as unknown as ReturnType<typeof AppState.addEventListener>
      );
  });

  afterEach(() => {
    clock.mockRestore();
    listener.mockRestore();
    jest.mocked(FileSystem.readDirectoryAsync).mockImplementation(async () => []);
    jest
      .mocked(FileSystem.getInfoAsync)
      .mockImplementation(async (uri) => ({ exists: false, uri, isDirectory: false }));
    Platform.OS = originalOS;
  });

  it('deletes a file or folder last changed over an hour ago, and keeps a newer one', async () => {
    exportsHold({
      'Lake loop.gpx': { modifiedAgoS: HOUR_S + 1 },
      'share-stale': { modifiedAgoS: 2 * HOUR_S, directory: true },
      'share-fresh': { modifiedAgoS: 59 * 60, directory: true },
      'veloq-activities-2026-03-14.zip': { modifiedAgoS: 5 },
    });

    await sweepStaleExports();

    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${EXPORTS}Lake loop.gpx`, {
      idempotent: true,
    });
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${EXPORTS}share-stale/`, {
      idempotent: true,
    });
    expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
      expect.stringContaining('share-fresh'),
      expect.anything()
    );
    expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
      expect.stringContaining('veloq-activities'),
      expect.anything()
    );
  });

  it('leaves a backup or export Veloq wrote at the root to the backup sweep', async () => {
    exportsHold({ 'veloq-export-2026-09-01-0930.sealed.zip': { modifiedAgoS: 2 * HOUR_S } });

    await sweepStaleExports();

    expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
  });

  it('sweeps before a new export is written, so an old copy does not outlast it', async () => {
    exportsHold({ 'Old ride.fit': { modifiedAgoS: 2 * HOUR_S } });

    await shareFileBytes({ bytes: new Uint8Array([1]).buffer, name: 'New ride', kind: 'fit' });

    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${EXPORTS}Old ride.fit`, {
      idempotent: true,
    });
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(EXPORT_FILE('New ride.fit')),
      expect.any(String),
      { encoding: FileSystem.EncodingType.Base64 }
    );
  });

  it('writes each export into a folder of its own, so one name never meets another', async () => {
    await shareFileBytes({ bytes: new Uint8Array([1]).buffer, name: 'Lake loop', kind: 'gpx' });
    await shareFileBytes({ bytes: new Uint8Array([1]).buffer, name: 'Lake loop', kind: 'gpx' });

    const [first, second] = jest
      .mocked(FileSystem.writeAsStringAsync)
      .mock.calls.map(([uri]) => uri);
    expect(first).toMatch(EXPORT_FILE('Lake loop.gpx'));
    expect(second).toMatch(EXPORT_FILE('Lake loop.gpx'));
    const folderOf = (uri: string) => uri.slice(0, uri.lastIndexOf('/'));
    expect(folderOf(first)).not.toBe(folderOf(second));
  });

  it('keeps a secret folder this run is still holding for a share', async () => {
    await shareSecretText({ content: 'KEY', name: 'veloq-recovery-key' });
    const written = jest.mocked(FileSystem.writeAsStringAsync).mock.calls[0][0];
    const folderName = written.slice(EXPORTS.length, written.lastIndexOf('/'));
    clock.mockReturnValue(NOW_MS + 2 * HOUR_S * 1000);
    exportsHold({ [folderName]: { modifiedAgoS: 2 * HOUR_S, directory: true } });

    await sweepStaleExports();

    expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
      `${EXPORTS}${folderName}/`,
      expect.anything()
    );
  });

  it('sweeps at launch, with the backup sweep', async () => {
    exportsHold({
      'Lake loop.gpx': { modifiedAgoS: 2 * HOUR_S },
      'share-fresh': { modifiedAgoS: 60, directory: true },
    });

    await sweepIdleBackupFiles();

    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(`${EXPORTS}Lake loop.gpx`, {
      idempotent: true,
    });
    expect(FileSystem.deleteAsync).not.toHaveBeenCalledWith(
      expect.stringContaining('share-fresh'),
      expect.anything()
    );
  });
});

describe('a share the extension part copied', () => {
  /**
   * Scenario: the iOS share extension copied two of three shared files and stored a count of the
   * one it lost beside them.
   * Expected behaviour: the app is handed the two files with the count, and the count is no file.
   */
  const file = (n: number) => ({
    value: `file:///group/shared-into/${n}/ride-${n}.fit`,
    shareType: 'file',
    contentUri: `file:///group/shared-into/${n}/ride-${n}.fit`,
    contentType: 'file',
    originalName: `ride-${n}.fit`,
  });
  const failure = (count: number) => ({
    value: `${SHARE_FAILED_PREFIX}${count}`,
    shareType: 'text',
    contentType: 'text',
  });

  it('hands the failed count on with its files', async () => {
    jest
      .mocked(Sharing.getResolvedSharedPayloadsAsync)
      .mockResolvedValueOnce([file(1), file(2), failure(1)] as never);

    const taken = await takeSharedFiles();

    expect(taken.failed).toBe(1);
    expect(taken.files.map((f) => f.name)).toEqual(['ride-1.fit', 'ride-2.fit']);
  });

  it('reports no loss for a whole share', async () => {
    jest.mocked(Sharing.getResolvedSharedPayloadsAsync).mockResolvedValueOnce([file(1)] as never);

    expect((await takeSharedFiles()).failed).toBe(0);
  });

  it('keeps the count out of the waiting files', () => {
    jest.mocked(Sharing.getSharedPayloads).mockReturnValueOnce([file(1), failure(2)] as never);

    expect(waitingSharedFileUris()).toEqual([file(1).value]);
  });
});
