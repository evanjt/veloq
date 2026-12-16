import { Alert, Platform, Share } from 'react-native';
import type { AlertButton } from 'react-native';
import * as Sharing from 'expo-sharing';
import {
  shareExistingFile,
  shareCopyAs,
  shareFile,
  shareFileBytes,
  shareText,
} from '@/shared/native/shareFile';
import type { ShareAnchor, ShareKind } from '@/shared/native/shareFile';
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

// The module the package's `findNodeHandle` getter reads, which a spy can replace; the package
// declares no types for it.
const RendererProxy: {
  findNodeHandle: (node: unknown) => number | null | undefined;
} = require('react-native/Libraries/ReactNative/RendererProxy');

function anchorAt(x: number, y: number, width: number, height: number): ShareAnchor {
  return {
    current: {
      measureInWindow: (callback: (x: number, y: number, w: number, h: number) => void) =>
        callback(x, y, width, height),
    },
  } as unknown as ShareAnchor;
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

    vaultIt('offers Save to device beside Share, with Share not the only way out', async () => {
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      const labels = buttons().map((b) => b.text);
      expect(labels).toEqual(expect.arrayContaining(['Share', 'Save to device', 'Cancel']));
      press('Cancel');
      await shared;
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

    vaultIt('suggests the name the caller gives over the file name on disk', async () => {
      const shared = shareExistingFile('file:///data/files/recordings/1728-k3j.fit', 'fit', {
        name: 'Morning Paddle.fit',
      });
      await untilAsked();
      press('Save to device');
      await shared;
      expect(mockSaveDocument).toHaveBeenCalledWith(
        '/data/files/recordings/1728-k3j.fit',
        'Morning Paddle.fit',
        'application/vnd.ant.fit',
        HELD_FOLDER
      );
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

    vaultIt('opens the share chooser when Share is chosen', async () => {
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      press('Share');
      await shared;
      expect(Sharing.shareAsync).toHaveBeenCalledWith(
        ZIP,
        expect.objectContaining({ mimeType: 'application/zip' })
      );
      expect(mockSaveDocument).not.toHaveBeenCalled();
    });

    vaultIt('does nothing when the choice is dismissed', async () => {
      const shared = shareExistingFile(ZIP, 'zip');
      await untilAsked();
      const options = alert.mock.calls[0][3] as { onDismiss?: () => void };
      options.onDismiss?.();
      await shared;
      expect(Sharing.shareAsync).not.toHaveBeenCalled();
      expect(mockSaveDocument).not.toHaveBeenCalled();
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

  vaultIt.each<[ShareKind, string]>([
    ['gpx', 'application/gpx+xml'],
    ['json', 'application/json'],
    ['csv', 'text/csv'],
    ['zip', 'application/zip'],
    ['geojson', 'application/geo+json'],
    ['fit', 'application/vnd.ant.fit'],
    ['text', 'text/plain'],
  ])('shares a %s file under its own type and a title', async (kind, mimeType) => {
    await shareExistingFile('file:///cache/exports/Lake loop.bin', kind);
    const options = sharedOptions();
    expect(options.mimeType).toBe(mimeType);
    expect(options.mimeType).not.toBe('application/octet-stream');
    expect(options.dialogTitle).toBe('Lake loop.bin');
  });

  vaultIt('titles the sheet with the name the caller gives', async () => {
    await shareExistingFile('file:///cache/exports/x.zip', 'zip', { name: 'Records.zip' });
    expect(sharedOptions().dialogTitle).toBe('Records.zip');
  });

  vaultIt('passes the measured control as the iPad anchor', async () => {
    await shareExistingFile('file:///cache/exports/x.zip', 'zip', {
      anchor: anchorAt(12, 340, 88, 44),
    });
    expect(sharedOptions().anchor).toEqual({ x: 12, y: 340, width: 88, height: 44 });
  });

  it('shares without an anchor when the control has gone', async () => {
    await shareExistingFile('file:///cache/exports/x.zip', 'zip', { anchor: { current: null } });
    expect(sharedOptions()).not.toHaveProperty('anchor');
    expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
  });

  vaultIt('writes text content under the kind extension', async () => {
    await shareFile({ content: 'log', name: 'veloq-crash-log', kind: 'text' });
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
      'file:///cache/exports/veloq-crash-log.txt',
      'log',
      expect.any(Object)
    );
    expect(sharedOptions().dialogTitle).toBe('veloq-crash-log.txt');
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

  vaultIt('keeps an extension the name already carries', async () => {
    await shareFile({ content: '<gpx/>', name: 'Lake_loop.gpx', kind: 'gpx' });
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///cache/exports/Lake_loop.gpx',
      expect.any(Object)
    );
  });

  vaultIt('shares a copy under a readable name and deletes the copy afterwards', async () => {
    await shareCopyAs('file:///docs/recordings/1728540000000-k3j9qa.fit', 'fit', 'Lake: loop/2');
    const copied = 'file:///cache/exports/Lake_ loop_2.fit';
    expect(FileSystem.copyAsync).toHaveBeenCalledWith({
      from: 'file:///docs/recordings/1728540000000-k3j9qa.fit',
      to: copied,
    });
    expect(Sharing.shareAsync).toHaveBeenCalledWith(copied, expect.any(Object));
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(copied, { idempotent: true });
  });

  it('deletes the copy when the share fails, and still rejects', async () => {
    jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('no sheet'));
    await expect(shareCopyAs('file:///docs/r.fit', 'fit', 'Lake loop')).rejects.toThrow('no sheet');
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith('file:///cache/exports/Lake loop.fit', {
      idempotent: true,
    });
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

  vaultIt('shares a link through the text sheet anchored to the control', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    const card = { name: 'card' };
    const handle = jest
      .spyOn(RendererProxy, 'findNodeHandle')
      .mockImplementation((node) => (node === card ? 7 : null));
    const anchor = { current: card } as unknown as ShareAnchor;
    await shareText({ message: 'Lake loop', title: 'Lake loop' }, { subject: 'Lake loop', anchor });
    expect(share).toHaveBeenCalledWith(
      { message: 'Lake loop', title: 'Lake loop' },
      { subject: 'Lake loop', anchor: 7 }
    );
    handle.mockRestore();
    share.mockRestore();
  });

  vaultIt('shares a link with no anchor when the control cannot be found', async () => {
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    const anchor = { current: { name: 'not a view' } } as unknown as ShareAnchor;
    await shareText({ message: 'Lake loop' }, { anchor });
    expect(share).toHaveBeenCalledWith({ message: 'Lake loop' }, {});
    share.mockRestore();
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
