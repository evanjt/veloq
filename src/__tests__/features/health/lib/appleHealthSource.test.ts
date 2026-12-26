/**
 * Scenario: Apple Health is a library source the athlete authorises, and its
 * read runs when the library opens and when the athlete pulls.
 *
 * Expected behaviour: authorising adds the row once; open and pull read only
 * while the row is enabled and a reader is registered; removing the row clears
 * the stored anchor so a re-add reads the whole history.
 */
import {
  FfiSourceAdd,
  FfiSourceKind,
  FfiSourceRun,
  FfiSourceState,
  FfiSyncErrorReason,
  settings,
  type FfiLibrarySourceEntry,
} from 'veloqrs';
import { Platform } from 'react-native';

import {
  authoriseAppleHealth,
  disableAppleWellness,
  enableAppleWellness,
  readAppleHealthIfEnabled,
  appleHealthFirstReadEmpty,
  connectAppleHealth,
  registerAppleHealthReader,
  registerAppleWellnessReader,
  removeAppleHealth,
} from '@/features/health/lib/appleHealthSource';
import { cancelHealthReads, HealthReadCancelled } from '@/features/health/lib/healthReadGate';
import { HealthPermissionWithdrawn } from '@/features/health/lib/healthSourceStamp';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));

const mockAvailability = { offered: true };
jest.mock('@/features/health/lib/appleHealthAvailable', () => ({
  get APPLE_HEALTH_AVAILABLE() {
    return mockAvailability.offered;
  },
}));

const mockStore = { load: jest.fn(), save: jest.fn(), clear: jest.fn() };
jest.mock('@/features/health/lib/appleHealthAnchor', () => ({
  appleHealthAnchorStore: {
    load: (...a: unknown[]) => mockStore.load(...a),
    save: (...a: unknown[]) => mockStore.save(...a),
    clear: (...a: unknown[]) => mockStore.clear(...a),
  },
}));

const mockWellnessStore = {
  load: jest.fn(),
  save: jest.fn(),
  isEnabled: jest.fn(),
  setEnabled: jest.fn(),
  clear: jest.fn(),
  restart: jest.fn(),
};
const mockAccess = jest.fn();
jest.mock('@/features/health/lib/appleHealthWellnessNative', () => ({
  appleWellnessEngine: {},
  nativeAppleWellness: null,
  requestAppleWellnessAccess: (...a: unknown[]) => mockAccess(...a),
}));
const mockHealthAccess = jest.fn();
const mockRead = jest.fn();
const mockStoreSession = jest.fn();
// A build without the native module, unless a case sets `mockNativeState.present` before the
// source module loads.
jest.mock('@/features/health/lib/appleHealthNative', () => {
  const mockNativeState = { present: false };
  return {
    mockNativeState,
    get nativeAppleHealth() {
      return mockNativeState.present
        ? { readPage: (...a: unknown[]) => mockRead(...a), readWorkouts: async () => [] }
        : null;
    },
    get appleHealthEngine() {
      return mockNativeState.present
        ? {
            storeHealthSession: (...a: unknown[]) => mockStoreSession(...a),
            storeHealthSessions: async (source: unknown, texts: string[]) =>
              Promise.all(texts.map((text) => mockStoreSession(source, text))),
            removeHealthSession: jest.fn(),
            recentHealthSessions: async () => [],
          }
        : {};
    },
    get requestAppleHealthAccess() {
      return mockNativeState.present ? undefined : (...a: unknown[]) => mockHealthAccess(...a);
    },
  };
});
jest.mock('@/features/health/lib/appleHealthWellnessState', () => ({
  appleWellnessStore: {
    load: (...a: unknown[]) => mockWellnessStore.load(...a),
    save: (...a: unknown[]) => mockWellnessStore.save(...a),
    isEnabled: (...a: unknown[]) => mockWellnessStore.isEnabled(...a),
    setEnabled: (...a: unknown[]) => mockWellnessStore.setEnabled(...a),
    clear: (...a: unknown[]) => mockWellnessStore.clear(...a),
    restart: (...a: unknown[]) => mockWellnessStore.restart(...a),
  },
}));

let rows: FfiLibrarySourceEntry[];

const platform = {
  readPage: jest.fn(async () => ({
    sessions: [] as string[],
    deleted: [] as string[],
    anchor: 'a1',
    more: false,
  })),
  readWorkouts: jest.fn(async () => [] as string[]),
};
const wellnessPlatform = {
  wellnessGranted: jest.fn(async () => true),
  readWellness: jest.fn(async () => ({
    restingHr: [{ unix: 1_773_100_800, value: 50, utcOffsetSecs: 0 }],
    sdnn: [],
    bodyMass: [],
    sleep: [],
  })),
};
const wellnessEngine = { storeHealthPlatformReadings: jest.fn(async () => ({})) };
const engine = {
  storeHealthSession: jest.fn(),
  storeHealthSessions: jest.fn(async () => [] as unknown[]),
  removeHealthSession: jest.fn(),
  recentHealthSessions: jest.fn(async () => [] as string[]),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAvailability.offered = true;
  rows = [];
  mockStore.load.mockResolvedValue(null);
  jest.mocked(settings.getLibrarySources).mockImplementation(() => rows.map((r) => ({ ...r })));
  jest.mocked(settings.addLibrarySource).mockImplementation((kind) => {
    const held = rows.find((r) => r.kind === kind);
    if (held?.enabled) return FfiSourceAdd.Unchanged.new();
    if (held) held.enabled = true;
    else
      rows.push({
        kind,
        enabled: true,
        state: FfiSourceState.Connected,
        addedAt: 1_765_000_000,
        needsAccess: false,
        run: FfiSourceRun.Idle.new(),
      });
    return FfiSourceAdd.Added.new();
  });
  jest.mocked(settings.removeLibrarySource).mockImplementation(async (kind) => {
    const held = rows.find((r) => r.kind === kind && r.enabled);
    if (held) held.enabled = false;
    return { removed: held !== undefined, ridesLeftUnheld: 0, stillConnected: [] };
  });
  registerAppleHealthReader({ platform, engine });
  registerAppleWellnessReader({ platform: wellnessPlatform, engine: wellnessEngine });
  mockWellnessStore.load.mockResolvedValue(null);
  mockWellnessStore.isEnabled.mockResolvedValue(true);
});

async function waitForReadPage(): Promise<void> {
  for (let i = 0; i < 50 && platform.readPage.mock.calls.length === 0; i++) {
    await Promise.resolve();
  }
}

describe('Apple Health as a library source', () => {
  it('adds the row once when the athlete authorises', () => {
    expect(authoriseAppleHealth()).toBe(true);
    expect(authoriseAppleHealth()).toBe(false);
    expect(rows.filter((r) => r.kind === FfiSourceKind.AppleHealth)).toHaveLength(1);
  });

  it('reads on open and pull while the row is enabled', async () => {
    authoriseAppleHealth();
    expect(await readAppleHealthIfEnabled()).toBe(true);
    expect(await readAppleHealthIfEnabled()).toBe(true);
    expect(platform.readPage).toHaveBeenCalledTimes(2);
  });

  it('says the first read found no workout, then not once a later read ran', async () => {
    authoriseAppleHealth();
    const running = readAppleHealthIfEnabled();
    expect(await appleHealthFirstReadEmpty()).toBe(true);
    await running;
    mockStore.load.mockResolvedValue('a1');
    await readAppleHealthIfEnabled();
    expect(await appleHealthFirstReadEmpty()).toBe(false);
  });

  it('reads nothing without a row, after removal, or without a reader', async () => {
    expect(await readAppleHealthIfEnabled()).toBe(false);
    authoriseAppleHealth();
    await removeAppleHealth();
    expect(await readAppleHealthIfEnabled()).toBe(false);
    authoriseAppleHealth();
    registerAppleHealthReader(null);
    expect(await readAppleHealthIfEnabled()).toBe(false);
    expect(platform.readPage).not.toHaveBeenCalled();
  });

  it('reads nothing on open or pull while the build holds Apple Health back, even with a connected row', async () => {
    mockAvailability.offered = false;
    authoriseAppleHealth();
    expect(await readAppleHealthIfEnabled()).toBe(false);
    expect(platform.readPage).not.toHaveBeenCalled();
    expect(wellnessPlatform.readWellness).not.toHaveBeenCalled();
  });

  it('skips the read and stamps the reason while the row waits for access on this phone', async () => {
    authoriseAppleHealth();
    rows[0]!.needsAccess = true;
    expect(await readAppleHealthIfEnabled()).toBe(false);
    expect(platform.readPage).not.toHaveBeenCalled();
    expect(wellnessPlatform.readWellness).not.toHaveBeenCalled();
    expect(settings.stampSource).toHaveBeenCalledWith(
      FfiSourceKind.AppleHealth,
      FfiSyncErrorReason.PermissionWithdrawn
    );
  });

  it('skips the read and stamps the reason when the platform names types never asked for', async () => {
    authoriseAppleHealth();
    const asked = jest.fn(async () => true);
    registerAppleHealthReader({ platform: { ...platform, accessNeeded: asked }, engine });
    expect(await readAppleHealthIfEnabled()).toBe(false);
    expect(asked).toHaveBeenCalled();
    expect(platform.readPage).not.toHaveBeenCalled();
    expect(settings.stampSource).toHaveBeenCalledWith(
      FfiSourceKind.AppleHealth,
      FfiSyncErrorReason.PermissionWithdrawn
    );
  });

  it('reads on when the platform has nothing new to ask for, or cannot say', async () => {
    authoriseAppleHealth();
    registerAppleHealthReader({
      platform: { ...platform, accessNeeded: jest.fn(async () => false) },
      engine,
    });
    expect(await readAppleHealthIfEnabled()).toBe(true);
    expect(platform.readPage).toHaveBeenCalled();
  });

  it('reads and stamps nothing on Android, waiting for access or not', async () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
    try {
      authoriseAppleHealth();
      for (const needsAccess of [true, false]) {
        rows[0]!.needsAccess = needsAccess;
        await expect(readAppleHealthIfEnabled()).resolves.toBe(false);
      }
      expect(platform.readPage).not.toHaveBeenCalled();
      expect(wellnessPlatform.readWellness).not.toHaveBeenCalled();
      expect(settings.stampSource).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
    }
  });

  it('clears the anchor when the row is removed', async () => {
    authoriseAppleHealth();
    await removeAppleHealth();
    expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.AppleHealth);
    expect(mockStore.clear).toHaveBeenCalledTimes(1);
  });

  it('waits for the engine to finish removing the row before it clears the anchor', async () => {
    authoriseAppleHealth();
    let finish: () => void = () => undefined;
    jest.mocked(settings.removeLibrarySource).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ removed: true, ridesLeftUnheld: 0, stillConnected: [] });
        })
    );

    const removal = removeAppleHealth();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(settings.removeLibrarySource).toHaveBeenCalled();
    expect(mockStore.clear).not.toHaveBeenCalled();

    finish();
    await removal;
    expect(mockStore.clear).toHaveBeenCalledTimes(1);
  });

  it('stores nothing and saves no anchor for a page read after the wipe cancelled the read', async () => {
    authoriseAppleHealth();
    let release!: () => void;
    platform.readPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ sessions: ['{"recordId":"w1"}'], deleted: [], anchor: 'a1', more: true });
        })
    );
    const read = readAppleHealthIfEnabled();
    await waitForReadPage();
    expect(platform.readPage).toHaveBeenCalledTimes(1);

    const stopped = cancelHealthReads();
    release();
    await stopped;

    expect(await read).toBe(false);
    expect(engine.storeHealthSessions).not.toHaveBeenCalled();
    expect(mockStore.save).not.toHaveBeenCalled();
    expect(platform.readPage).toHaveBeenCalledTimes(1);
    expect(wellnessEngine.storeHealthPlatformReadings).not.toHaveBeenCalled();
    expect(settings.stampSource).not.toHaveBeenCalled();
  });

  it('a cancel while the access check is pending stops the read before any page', async () => {
    authoriseAppleHealth();
    let answer!: (needed: boolean) => void;
    const asked = jest.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    registerAppleHealthReader({ platform: { ...platform, accessNeeded: asked }, engine });
    const read = readAppleHealthIfEnabled();
    await Promise.resolve();
    await Promise.resolve();
    expect(asked).toHaveBeenCalled();

    const stopped = cancelHealthReads();
    answer(false);
    await stopped;

    expect(await read).toBe(false);
    expect(platform.readPage).not.toHaveBeenCalled();
    expect(engine.storeHealthSessions).not.toHaveBeenCalled();
    expect(mockStore.save).not.toHaveBeenCalled();
    expect(settings.stampSource).not.toHaveBeenCalled();
  });

  it('removing the source waits for the read and leaves its anchor cleared', async () => {
    authoriseAppleHealth();
    let release!: () => void;
    platform.readPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({ sessions: ['{"recordId":"w1"}'], deleted: [], anchor: 'a1', more: false });
        })
    );
    const read = readAppleHealthIfEnabled();
    await waitForReadPage();
    const removal = removeAppleHealth();
    release();
    await removal;
    await read;
    expect(mockStore.save).not.toHaveBeenCalled();
    expect(mockStore.clear).toHaveBeenCalledTimes(1);
  });

  it('does not reject open or pull when the read fails', async () => {
    authoriseAppleHealth();
    platform.readPage.mockRejectedValueOnce(new Error('disk full'));
    expect(await readAppleHealthIfEnabled()).toBe(false);
  });

  describe('source stamp', () => {
    it('stamps success when the workout read completes', async () => {
      authoriseAppleHealth();
      await readAppleHealthIfEnabled();
      expect(settings.stampSource).toHaveBeenCalledTimes(1);
      expect(settings.stampSource).toHaveBeenCalledWith(FfiSourceKind.AppleHealth, null);
    });

    it('stamps a reason when the workout read fails', async () => {
      authoriseAppleHealth();
      platform.readPage.mockRejectedValueOnce(new Error('disk full'));
      await readAppleHealthIfEnabled();
      expect(settings.stampSource).toHaveBeenCalledWith(
        FfiSourceKind.AppleHealth,
        FfiSyncErrorReason.Internal
      );
    });

    it('stamps the withdrawn-permission reason when the platform refuses the read', async () => {
      authoriseAppleHealth();
      platform.readPage.mockRejectedValueOnce(new HealthPermissionWithdrawn());
      await readAppleHealthIfEnabled();
      expect(settings.stampSource).toHaveBeenCalledWith(
        FfiSourceKind.AppleHealth,
        FfiSyncErrorReason.PermissionWithdrawn
      );
    });

    it('stamps nothing when no read ran', async () => {
      await readAppleHealthIfEnabled();
      authoriseAppleHealth();
      registerAppleHealthReader(null);
      await readAppleHealthIfEnabled();
      expect(settings.stampSource).not.toHaveBeenCalled();
    });
  });

  describe('wellness', () => {
    it('reads wellness after the workouts on open and pull while it is on', async () => {
      authoriseAppleHealth();
      await readAppleHealthIfEnabled();
      await readAppleHealthIfEnabled();
      expect(wellnessPlatform.readWellness).toHaveBeenCalledTimes(2);
      expect(wellnessEngine.storeHealthPlatformReadings).toHaveBeenCalledTimes(2);
      const workoutOrder = platform.readPage.mock.invocationCallOrder[0];
      const wellnessOrder = wellnessPlatform.readWellness.mock.invocationCallOrder[0];
      expect(wellnessOrder).toBeGreaterThan(workoutOrder);
    });

    it('reads no wellness while the athlete has it off', async () => {
      mockWellnessStore.isEnabled.mockResolvedValue(false);
      authoriseAppleHealth();
      await readAppleHealthIfEnabled();
      expect(platform.readPage).toHaveBeenCalledTimes(1);
      expect(wellnessPlatform.wellnessGranted).not.toHaveBeenCalled();
      expect(wellnessPlatform.readWellness).not.toHaveBeenCalled();
    });

    it('reads no wellness without the source row or without a wellness reader', async () => {
      await readAppleHealthIfEnabled();
      authoriseAppleHealth();
      registerAppleWellnessReader(null);
      await readAppleHealthIfEnabled();
      expect(wellnessPlatform.readWellness).not.toHaveBeenCalled();
    });

    it('reads wellness when the workout read fails, and a wellness failure leaves the workout result', async () => {
      authoriseAppleHealth();
      platform.readPage.mockRejectedValueOnce(new Error('disk full'));
      expect(await readAppleHealthIfEnabled()).toBe(false);
      expect(wellnessPlatform.readWellness).toHaveBeenCalledTimes(1);
      wellnessPlatform.readWellness.mockRejectedValueOnce(new Error('store locked'));
      expect(await readAppleHealthIfEnabled()).toBe(true);
    });

    it('stamps a reason when the wellness read fails after the workouts ended', async () => {
      authoriseAppleHealth();
      wellnessPlatform.readWellness.mockRejectedValueOnce(new Error('store locked'));
      expect(await readAppleHealthIfEnabled()).toBe(true);
      expect(settings.stampSource).toHaveBeenCalledTimes(1);
      expect(settings.stampSource).toHaveBeenCalledWith(
        FfiSourceKind.AppleHealth,
        null,
        FfiSyncErrorReason.Internal
      );
    });

    it('stamps the withdrawn-permission reason when the platform refuses the wellness read', async () => {
      authoriseAppleHealth();
      wellnessPlatform.readWellness.mockRejectedValueOnce(new HealthPermissionWithdrawn());
      expect(await readAppleHealthIfEnabled()).toBe(true);
      expect(settings.stampSource).toHaveBeenCalledTimes(1);
      expect(settings.stampSource).toHaveBeenCalledWith(
        FfiSourceKind.AppleHealth,
        null,
        FfiSyncErrorReason.PermissionWithdrawn
      );
    });

    it('stamps the workout and the wellness reasons apart, once, when both fail', async () => {
      authoriseAppleHealth();
      platform.readPage.mockRejectedValueOnce(new Error('disk full'));
      wellnessPlatform.readWellness.mockRejectedValueOnce(new HealthPermissionWithdrawn());
      expect(await readAppleHealthIfEnabled()).toBe(false);
      expect(settings.stampSource).toHaveBeenCalledTimes(1);
      expect(settings.stampSource).toHaveBeenCalledWith(
        FfiSourceKind.AppleHealth,
        FfiSyncErrorReason.Internal,
        FfiSyncErrorReason.PermissionWithdrawn
      );
    });

    it('keeps the workout success when the wellness read is cancelled after the workouts ended', async () => {
      authoriseAppleHealth();
      wellnessPlatform.readWellness.mockRejectedValueOnce(new HealthReadCancelled());
      expect(await readAppleHealthIfEnabled()).toBe(true);
      expect(settings.stampSource).toHaveBeenCalledTimes(1);
      expect(settings.stampSource).toHaveBeenCalledWith(FfiSourceKind.AppleHealth, null);
    });

    it('forgets the wellness watermark when the row is removed', async () => {
      authoriseAppleHealth();
      await removeAppleHealth();
      expect(mockWellnessStore.clear).toHaveBeenCalledTimes(1);
    });

    it('turns wellness on only once the sheet was answered', async () => {
      mockAccess.mockResolvedValueOnce(false);
      expect(await enableAppleWellness()).toBe(false);
      expect(mockWellnessStore.setEnabled).not.toHaveBeenCalled();
      mockAccess.mockResolvedValueOnce(true);
      expect(await enableAppleWellness()).toBe(true);
      expect(mockWellnessStore.setEnabled).toHaveBeenCalledWith(true);
      await disableAppleWellness();
      expect(mockWellnessStore.setEnabled).toHaveBeenLastCalledWith(false);
    });
  });
});

describe('connectAppleHealth', () => {
  it('starts both reads over when the athlete allows access, as the sheet may allow more history', async () => {
    mockHealthAccess.mockResolvedValueOnce(true);
    await connectAppleHealth();
    expect(mockStore.clear).toHaveBeenCalled();
    expect(mockWellnessStore.restart).toHaveBeenCalled();
    expect(mockWellnessStore.clear).not.toHaveBeenCalled();

    mockStore.clear.mockClear();
    mockHealthAccess.mockResolvedValueOnce(false);
    await connectAppleHealth();
    expect(mockStore.clear).not.toHaveBeenCalled();
  });

  it('adds the source only once the sheet was answered', async () => {
    mockHealthAccess.mockResolvedValueOnce(false);
    expect(await connectAppleHealth()).toBe(false);
    expect(settings.addLibrarySource).not.toHaveBeenCalled();

    mockHealthAccess.mockResolvedValueOnce(true);
    expect(await connectAppleHealth()).toBe(true);
    expect(settings.addLibrarySource).toHaveBeenCalledWith(FfiSourceKind.AppleHealth, null, null);
  });

  it('asks for wellness too when allowing access on a restored library with wellness on', async () => {
    authoriseAppleHealth();
    rows[0]!.needsAccess = true;
    let asked = false;
    mockHealthAccess.mockResolvedValueOnce(true);
    mockAccess.mockImplementationOnce(async () => (asked = true));
    wellnessPlatform.wellnessGranted.mockImplementationOnce(async () => asked);
    jest.mocked(settings.addLibrarySource).mockImplementationOnce(() => {
      rows[0]!.needsAccess = false;
      return FfiSourceAdd.Unchanged.new();
    });

    await connectAppleHealth();
    await readAppleHealthIfEnabled();

    expect(mockHealthAccess).toHaveBeenCalledTimes(1);
    expect(mockAccess).toHaveBeenCalledTimes(1);
    expect(wellnessPlatform.readWellness).toHaveBeenCalledTimes(1);
  });
});

/**
 * Scenario: the build holds the native Apple Health module and the source is
 * connected, with no reader registered by the app.
 *
 * Expected behaviour: the open or pull read goes through the native page read
 * and stores each session text in the engine.
 */
describe('a build with the native module', () => {
  const nativeState = (): { present: boolean } =>
    jest.requireMock<{ mockNativeState: { present: boolean } }>(
      '@/features/health/lib/appleHealthNative'
    ).mockNativeState;
  let readNative: typeof readAppleHealthIfEnabled;

  // The reader is chosen when the source module loads, so each case loads it afresh.
  beforeEach(() => {
    mockWellnessStore.isEnabled.mockResolvedValue(false);
    nativeState().present = true;
    jest.isolateModules(() => {
      readNative = require('@/features/health/lib/appleHealthSource').readAppleHealthIfEnabled;
    });
  });

  afterEach(() => {
    nativeState().present = false;
  });

  it('reads a connected source through the native module without a registered reader', async () => {
    jest
      .mocked(settings.getLibrarySources)
      .mockReturnValue([{ kind: FfiSourceKind.AppleHealth, enabled: true, addedAt: 1 }] as never);
    mockRead.mockResolvedValue({
      sessions: ['{"recordId":"w1"}'],
      deleted: [],
      anchor: 'n',
      more: false,
    });
    expect(await readNative()).toBe(true);
    expect(mockStoreSession).toHaveBeenCalledWith(FfiSourceKind.AppleHealth, '{"recordId":"w1"}');
    expect(mockStore.save).toHaveBeenCalledWith('n');
  });
});
