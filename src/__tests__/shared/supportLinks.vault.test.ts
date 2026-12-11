import { Alert, Linking, Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { shareCrashLog, openStorePage } from '@/shared/app/supportLinks';
import * as WebBrowser from 'expo-web-browser';

jest.mock('expo-sharing', () => ({
  ...jest.requireActual('expo-sharing'),
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  writeAsStringAsync: jest.fn(async () => undefined),
}));

jest.mock('@/shared/storage/cacheFiles', () => ({
  exportFileUri: jest.fn(async (name: string) => `file:///cache/${name}`),
}));

jest.mock('@/shared/debug/crashLog', () => ({
  getCrashLog: jest.fn(async () => [{ message: 'boom' }]),
  formatCrashLog: () => 'boom',
}));

jest.mock('expo-web-browser', () => ({
  ...jest.requireActual('expo-web-browser'),
  openBrowserAsync: jest.fn(),
}));

const t = ((key: string) => key) as unknown as Parameters<typeof shareCrashLog>[0];

let alert: jest.SpyInstance;

const openBrowserAsync = WebBrowser.openBrowserAsync as jest.Mock;

const originalOS = Platform.OS;

let openURL: jest.SpyInstance;

describe('shareCrashLogFailure', () => {
  /**
   * Scenario: the athlete taps Share crash log and the share sheet does not open,
   * because it threw or because the device has none.
   * Expected behaviour: a notice says the log was not shared and which of the
   * two it was. Closing the sheet without choosing a target is not a failure.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    (Sharing.shareAsync as jest.Mock).mockResolvedValue(undefined);
  });

  afterEach(() => {
    alert.mockRestore();
  });

  it('says the log was not shared when the sheet throws', async () => {
    (Sharing.shareAsync as jest.Mock).mockRejectedValueOnce(new Error('no activity'));
    await shareCrashLog(t);

    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe('export.shareFailedTitle');
    expect(alert.mock.calls[0][1]).toBe('export.shareFailed');
  });

  it('says the device cannot share, rather than that it failed', async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(false);
    await shareCrashLog(t);

    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][1]).toBe('export.shareUnavailable');
  });

  it('says nothing when the sheet closes without a target', async () => {
    await shareCrashLog(t);

    expect(Sharing.shareAsync).toHaveBeenCalledWith('file:///cache/veloq-crash-log.txt', {
      mimeType: 'text/plain',
      dialogTitle: 'veloq-crash-log.txt',
    });
    expect(alert).not.toHaveBeenCalled();
  });

  it('says the log was not shared when storage cannot be read, rather than that there is none', async () => {
    const { getCrashLog } = jest.requireMock('@/shared/debug/crashLog');
    getCrashLog.mockRejectedValueOnce(new Error('storage unavailable'));

    expect(await shareCrashLog(t)).toBe(false);

    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe('export.shareFailedTitle');
    expect(alert.mock.calls[0][1]).toBe('export.shareFailed');
  });
});

describe('storePageFallback', () => {
  /**
   * Scenario: a phone with no store app (a de-Googled Android, an emulator image
   * without Play) rejects the store scheme, so the listing never opened and the
   * rejection went unhandled.
   *
   * Expected behaviour: a rejected store scheme falls back to the web listing in
   * the in-app browser, and the result says whether anything opened.
   */

  beforeEach(() => {
    openURL = jest.spyOn(Linking, 'openURL');
    openBrowserAsync.mockReset();
  });

  afterEach(() => {
    openURL.mockRestore();
    Platform.OS = originalOS;
  });

  describe('openStorePage', () => {
    it('opens the Play listing through the store scheme when it resolves', async () => {
      Platform.OS = 'android';
      openURL.mockResolvedValue(true);

      await expect(openStorePage({ review: true })).resolves.toBe(true);
      expect(openURL).toHaveBeenCalledWith('market://details?id=com.veloq.app');
      expect(openBrowserAsync).not.toHaveBeenCalled();
    });

    it('falls back to the web Play listing when the store scheme rejects', async () => {
      Platform.OS = 'android';
      openURL.mockRejectedValue(new Error('No Activity found to handle Intent'));
      openBrowserAsync.mockResolvedValue({ type: 'opened' });

      await expect(openStorePage({ review: true })).resolves.toBe(true);
      expect(openBrowserAsync).toHaveBeenCalledWith(
        'https://play.google.com/store/apps/details?id=com.veloq.app'
      );
    });

    it('falls back to the web App Store review form when the store scheme rejects', async () => {
      Platform.OS = 'ios';
      openURL.mockRejectedValue(new Error('Unable to open URL'));
      openBrowserAsync.mockResolvedValue({ type: 'opened' });

      await expect(openStorePage({ review: true })).resolves.toBe(true);
      expect(openURL).toHaveBeenCalledWith(
        'itms-apps://apps.apple.com/app/id6757836732?action=write-review'
      );
      expect(openBrowserAsync).toHaveBeenCalledWith(
        'https://apps.apple.com/app/id6757836732?action=write-review'
      );
    });

    it('falls back to the web App Store listing without the review action', async () => {
      Platform.OS = 'ios';
      openURL.mockRejectedValue(new Error('Unable to open URL'));
      openBrowserAsync.mockResolvedValue({ type: 'opened' });

      await expect(openStorePage()).resolves.toBe(true);
      expect(openBrowserAsync).toHaveBeenCalledWith('https://apps.apple.com/app/id6757836732');
    });

    it('reports failure, without rejecting, when the browser cannot open either', async () => {
      Platform.OS = 'android';
      openURL.mockRejectedValue(new Error('No Activity found to handle Intent'));
      openBrowserAsync.mockRejectedValue(new Error('No browser'));

      await expect(openStorePage({ review: true })).resolves.toBe(false);
    });
  });
});
