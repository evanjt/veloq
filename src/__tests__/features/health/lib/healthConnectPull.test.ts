/**
 * Scenario: the app opens, or the athlete pulls to refresh, and the library
 * holds a Health Connect source row.
 *
 * Expected behaviour: the read runs once per open or pull while the row is
 * enabled on Android, never on iOS, never with the row removed or absent, and
 * a read still running is not started a second time.
 */
import { Platform } from 'react-native';
import { FfiSourceKind, FfiSyncErrorReason, settings, type FfiLibrarySourceEntry } from 'veloqrs';

import { HealthPermissionWithdrawn } from '@/features/health/lib/healthSourceStamp';
import { pullHealthConnect } from '@/features/health/lib/healthConnectPull';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const mockRead = jest.fn(
  async (_options?: { askForRoutes: boolean }): Promise<boolean | null | undefined> => undefined
);
const mockInstalled = jest.fn(async () => true);
jest.mock('@/features/health/lib/healthConnectRead', () => ({
  healthConnectInstalled: () => mockInstalled(),
  readHealthConnect: (options?: { askForRoutes: boolean }) => mockRead(options),
}));

const mockAvailability = { offered: true };
jest.mock('@/features/health/lib/healthConnectAvailable', () => ({
  get HEALTH_CONNECT_AVAILABLE() {
    return mockAvailability.offered;
  },
}));

function row(kind: FfiSourceKind, enabled: boolean): FfiLibrarySourceEntry {
  return { kind, enabled } as FfiLibrarySourceEntry;
}

function holdSources(...rows: FfiLibrarySourceEntry[]) {
  (settings.getLibrarySources as jest.Mock).mockReturnValue(rows);
}

function setPlatform(os: 'android' | 'ios') {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

describe('pullHealthConnect', () => {
  beforeEach(() => {
    mockRead.mockReset();
    mockRead.mockResolvedValue(undefined);
    jest.mocked(settings.stampSource).mockClear();
    mockAvailability.offered = true;
    mockInstalled.mockReset();
    mockInstalled.mockResolvedValue(true);
    setPlatform('android');
  });

  it('reads nothing while the build does not offer Health Connect, even with a connected row', async () => {
    mockAvailability.offered = false;
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await expect(pullHealthConnect()).resolves.toBeUndefined();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('reads once when the row is enabled on Android', async () => {
    holdSources(row(FfiSourceKind.Intervals, true), row(FfiSourceKind.HealthConnect, true));
    await pullHealthConnect();
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it('does not read on iOS', async () => {
    setPlatform('ios');
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await pullHealthConnect();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('does not read once the row is removed', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, false));
    await pullHealthConnect();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('skips the read and stamps the reason while the row waits for access on this phone', async () => {
    holdSources({ ...row(FfiSourceKind.HealthConnect, true), needsAccess: true });
    await pullHealthConnect();
    expect(mockRead).not.toHaveBeenCalled();
    expect(settings.stampSource).toHaveBeenCalledWith(
      FfiSourceKind.HealthConnect,
      FfiSyncErrorReason.PermissionWithdrawn
    );
  });

  vaultIt('stamps nothing on a phone without Health Connect', async () => {
    mockInstalled.mockResolvedValue(false);
    holdSources({ ...row(FfiSourceKind.HealthConnect, true), needsAccess: true });
    await pullHealthConnect();
    mockRead.mockResolvedValue(null);
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await pullHealthConnect();
    expect(settings.stampSource).not.toHaveBeenCalled();
  });

  it('does not read with no row, or when the engine cannot answer', async () => {
    holdSources(row(FfiSourceKind.Intervals, true));
    await pullHealthConnect();
    (settings.getLibrarySources as jest.Mock).mockImplementation(() => {
      throw new Error('engine down');
    });
    await pullHealthConnect();
    expect(mockRead).not.toHaveBeenCalled();
  });

  it('does not start a second read while one runs, and reads again after', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    let finish: () => void = () => undefined;
    mockRead.mockImplementationOnce(
      () => new Promise<undefined>((r) => (finish = () => r(undefined)))
    );
    const first = pullHealthConnect();
    const second = pullHealthConnect();
    expect(mockRead).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([first, second]);
    await pullHealthConnect();
    expect(mockRead).toHaveBeenCalledTimes(2);
  });

  it('lets only a read the athlete started ask for routes', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await pullHealthConnect();
    await pullHealthConnect({ askForRoutes: true });
    expect(mockRead.mock.calls).toEqual([[{ askForRoutes: false }], [{ askForRoutes: true }]]);
  });

  it('runs an asking read after a read that could not ask', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    let finish: () => void = () => undefined;
    mockRead.mockImplementationOnce(
      () => new Promise<undefined>((r) => (finish = () => r(undefined)))
    );
    const open = pullHealthConnect();
    const pull = pullHealthConnect({ askForRoutes: true });
    expect(mockRead).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([open, pull]);
    expect(mockRead).toHaveBeenLastCalledWith({ askForRoutes: true });
    expect(mockRead).toHaveBeenCalledTimes(2);
  });

  vaultIt('adds no asking read after a read that left no route withheld', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    let finish: () => void = () => undefined;
    mockRead.mockImplementationOnce(() => new Promise((r) => (finish = () => r(false))));
    const open = pullHealthConnect();
    const pull = pullHealthConnect({ askForRoutes: true });
    finish();
    await Promise.all([open, pull]);
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it('swallows a failed read so open and pull go on, and stamps it Internal', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    mockRead.mockRejectedValueOnce(new Error('boom'));
    await expect(pullHealthConnect()).resolves.toBeUndefined();
    expect(settings.stampSource).toHaveBeenCalledWith(
      FfiSourceKind.HealthConnect,
      FfiSyncErrorReason.Internal
    );
  });

  it('stamps the withdrawn-permission reason when the platform refuses the read', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    mockRead.mockRejectedValueOnce(new HealthPermissionWithdrawn());
    await pullHealthConnect();
    expect(settings.stampSource).toHaveBeenCalledWith(
      FfiSourceKind.HealthConnect,
      FfiSyncErrorReason.PermissionWithdrawn
    );
  });

  it('stamps success once when the read completes', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await pullHealthConnect();
    expect(settings.stampSource).toHaveBeenCalledTimes(1);
    expect(settings.stampSource).toHaveBeenCalledWith(FfiSourceKind.HealthConnect, null);
  });

  it('stamps once for two pulls that share one read', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await Promise.all([pullHealthConnect(), pullHealthConnect()]);
    expect(settings.stampSource).toHaveBeenCalledTimes(1);
  });

  it('stamps nothing when the read is skipped', async () => {
    setPlatform('ios');
    holdSources(row(FfiSourceKind.HealthConnect, true));
    await pullHealthConnect();
    holdSources(row(FfiSourceKind.HealthConnect, false));
    setPlatform('android');
    await pullHealthConnect();
    expect(settings.stampSource).not.toHaveBeenCalled();
  });

  it('does not fail the read when the stamp itself throws', async () => {
    holdSources(row(FfiSourceKind.HealthConnect, true));
    jest.mocked(settings.stampSource).mockImplementationOnce(() => {
      throw new Error('engine closed');
    });
    await expect(pullHealthConnect()).resolves.toBeUndefined();
  });
});
