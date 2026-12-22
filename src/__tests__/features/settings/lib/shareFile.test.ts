import { Alert, Platform, Share } from 'react-native';
import type { AlertButton } from 'react-native';
import * as Sharing from 'expo-sharing';
import { shareExistingFile, shareFileBytes, shareText } from '@/shared/native/shareFile';
import type { ShareAnchor } from '@/shared/native/shareFile';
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
      'file:///cache/exports/Lake loop.fit',
      'DhD/AEE=',
      { encoding: FileSystem.EncodingType.Base64 }
    );
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/exports/Lake loop.fit',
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
      'file:///cache/exports/Ride 5_6.fit',
      expect.any(String),
      { encoding: FileSystem.EncodingType.Base64 }
    );
    expect(sharedOptions().dialogTitle).toBe('Ride 5_6.fit');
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
