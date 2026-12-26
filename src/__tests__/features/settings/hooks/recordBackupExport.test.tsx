import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useExportRecordBackup } from '@/features/settings/hooks/useBackup';
import { performBackup, type BackupBackend } from '@/features/settings/lib/autobackup';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import { setBackupSealSource } from '@/features/settings/lib/backup/backupSeal';
import { FOREGROUND_BACKUP_TIMEOUT_MS } from '@/features/settings/lib/backup/backup';
import { shareExistingFile } from '@/shared/native/shareFile';
import { SEALED_KEY_ID, sealedRecordSeal } from '@/__tests__/__shared__/sealedRecord';

// The engine the mocked `getEngine` hands out, set by each describe.
let mockEngine: Record<string, unknown> | null = null;
// Whether the binding's namespaces answer through that engine, or as the closed stub.
let mockVeloqrsOverEngine = false;
// Whether the backup library's export entry points are replaced by `mockStubExport`.
let mockBackupLibStubbed = false;
const mockStubExport = jest.fn();
// Whether the cache directory reads as empty, or as the platform mock answers.
let mockReadDirectoryEmpty = true;
// Whether the auto-backup's fingerprint and carriers are the stand-ins below.
let mockAutoBackupStandIns = false;

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      mockVeloqrsOverEngine ? require('@/shared/native/engine').getEngine() : null
    )
  )
);
jest.mock('@/features/settings/lib/deviceApproval', () => ({
  requestDeviceApproval: jest.fn(async () => ({})),
}));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
// Records each notice the export names, and still raises it as the app does.
const mockInform = jest.fn();
jest.mock('@/shared/ui/dialog', () => {
  const actual = jest.requireActual('@/shared/ui/dialog');
  return {
    ...actual,
    inform: (args: Parameters<typeof actual.inform>[0]) => {
      mockInform(args);
      return actual.inform(args);
    },
  };
});

jest.mock('@/features/settings/lib/backup/backup', () => {
  const actual = jest.requireActual('@/features/settings/lib/backup/backup');
  return {
    ...actual,
    exportRecordBackup: (...args: unknown[]) =>
      mockBackupLibStubbed ? mockStubExport(...args) : actual.exportRecordBackup(...args),
    hasPendingRecordExport: () => (mockBackupLibStubbed ? false : actual.hasPendingRecordExport()),
    pendingRecordExportSettled: () =>
      mockBackupLibStubbed ? Promise.resolve() : actual.pendingRecordExportSettled(),
    resumePendingRecordExport: (...args: unknown[]) =>
      mockBackupLibStubbed
        ? Promise.resolve('nothing-pending')
        : actual.resumePendingRecordExport(...args),
  };
});

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  getNativeModule: () => null,
  isEngineReady: () => true,
}));

jest.mock('@/shared/native/shareFile', () => ({
  shareExistingFile: jest.fn().mockResolvedValue(undefined),
  sweepStaleExports: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-file-system/legacy', () => {
  const actual = jest.requireActual('expo-file-system/legacy');
  return {
    ...actual,
    cacheDirectory: 'file:///cache/',
    documentDirectory: 'file:///docs/',
    makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
    getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
    deleteAsync: jest.fn().mockResolvedValue(undefined),
    readDirectoryAsync: (...args: unknown[]) =>
      mockReadDirectoryEmpty ? Promise.resolve([]) : actual.readDirectoryAsync(...args),
  };
});

// The stub carriers keep nothing, so every copy they hand back reads as the zip sent.
jest.mock('@/features/settings/lib/autobackup/zipFingerprint', () => {
  const actual = jest.requireActual('@/features/settings/lib/autobackup/zipFingerprint');
  return {
    ...actual,
    zipFingerprint: (...args: unknown[]) =>
      mockAutoBackupStandIns
        ? Promise.resolve({ sha256: '00', size: 4096 })
        : actual.zipFingerprint(...args),
  };
});

const mockCarriers: BackupBackend[] = [];
jest.mock('@/features/settings/lib/autobackup/backends/carriers', () => ({
  get backupCarriers() {
    return mockAutoBackupStandIns
      ? mockCarriers
      : jest.requireActual('@/features/settings/lib/autobackup/backends/carriers').backupCarriers;
  },
}));

beforeEach(() => {
  mockEngine = null;
  mockVeloqrsOverEngine = false;
  mockBackupLibStubbed = false;
  mockReadDirectoryEmpty = true;
  mockAutoBackupStandIns = false;
  (shareExistingFile as jest.Mock).mockClear();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('one export at a time', () => {
  beforeEach(() => {
    mockBackupLibStubbed = true;
    mockStubExport.mockReset();
  });

  it('shares one record archive for repeated taps while export is running', async () => {
    let finish = () => {};
    mockStubExport.mockImplementation(
      () =>
        new Promise<'complete'>((resolve) => {
          finish = () => resolve('complete');
        })
    );
    const { result } = await renderHook(() => useExportRecordBackup());

    let first: Promise<unknown> = Promise.resolve();
    await act(async () => {
      first = result.current.exportRecordBackup('encrypted');
      void result.current.exportRecordBackup('encrypted');
    });
    expect(result.current.exporting).toBe(true);
    expect(mockStubExport).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish();
      await first;
    });
    expect(result.current.exporting).toBe(false);
  });

  it('shows a failure and permits another export', async () => {
    mockStubExport.mockRejectedValueOnce(new Error('share failed'));
    mockStubExport.mockResolvedValueOnce('complete');
    const { result } = await renderHook(() => useExportRecordBackup());

    await act(async () => {
      await result.current.exportRecordBackup('encrypted');
    });
    expect(Alert.alert).toHaveBeenCalledWith(
      'backup.notSavedTitle',
      'backup.exportError',
      undefined,
      expect.objectContaining({ cancelable: true })
    );

    await act(async () => {
      await result.current.exportRecordBackup('encrypted');
    });
    expect(mockStubExport).toHaveBeenCalledTimes(2);
  });
});

/**
 * Scenario: the athlete stops Export Backup, inside the foreground wait or
 * once the row says it is still running. Rust leaves the destination as it was
 * and rejects the run with `Cancelled`.
 *
 * Expected behaviour: the stop names the running backup's own id, nothing is
 * shared, no failure is alerted, and the row says the export was cancelled.
 */
describe('stopping an export', () => {
  const mockRunRecordBackup = jest.fn<Promise<void>, [string]>();
  const mockCancelRun = jest.fn<boolean, [number]>();
  let run: number | undefined;

  /** A write that rejects as cancelled once the engine is asked to stop it. */
  function stoppableWrite() {
    let reject!: (err: unknown) => void;
    mockRunRecordBackup.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, rej) => {
          reject = rej;
        })
    );
    mockCancelRun.mockImplementation(() => {
      reject(Object.assign(new Error('Cancelled'), { tag: 'Cancelled' }));
      return true;
    });
  }

  async function flush() {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    mockRunRecordBackup.mockReset().mockResolvedValue(undefined);
    mockCancelRun.mockReset().mockReturnValue(false);
    run = 11;
    mockVeloqrsOverEngine = true;
    mockEngine = {
      runLibraryExport: (path: string) => mockRunRecordBackup(path),
      getRunningBackupRun: () => run,
      cancelRun: (id: number) => mockCancelRun(id),
    };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('stops the export inside the wait and shares nothing', async () => {
    stoppableWrite();
    const { result } = await renderHook(() => useExportRecordBackup());

    let outcome!: Promise<unknown>;
    await act(async () => {
      outcome = result.current.exportRecordBackup('encrypted');
      await jest.advanceTimersByTimeAsync(100);
    });
    await act(async () => {
      result.current.cancel();
    });

    await expect(outcome).resolves.toBe('cancelled');
    await flush();
    expect(mockCancelRun).toHaveBeenCalledWith(11);
    expect(shareExistingFile).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(result.current.cancelled).toBe(true);
  });

  it('stops an export whose wait lapsed and clears the still-running line', async () => {
    stoppableWrite();
    const { result } = await renderHook(() => useExportRecordBackup());

    await act(async () => {
      void result.current.exportRecordBackup('encrypted');
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(FOREGROUND_BACKUP_TIMEOUT_MS + 2_000);
    });
    expect(result.current.stillRunning).toBe(true);

    await act(async () => {
      result.current.cancel();
    });
    await flush();

    expect(mockCancelRun).toHaveBeenCalledWith(11);
    expect(shareExistingFile).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(result.current.stillRunning).toBe(false);
    expect(result.current.cancelled).toBe(true);
  });

  it('says which export is still going when the other form is asked for, and shares nothing', async () => {
    stoppableWrite();
    const { result } = await renderHook(() => useExportRecordBackup());

    await act(async () => {
      void result.current.exportRecordBackup('decrypted');
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(FOREGROUND_BACKUP_TIMEOUT_MS + 2_000);
    });

    let outcome!: unknown;
    await act(async () => {
      outcome = await result.current.exportRecordBackup('encrypted');
    });

    expect(outcome).toBe('busy');
    expect(mockInform).toHaveBeenCalledWith({
      title: 'backup.exportBusyTitle',
      message: 'backup.exportBusy',
    });
    expect(shareExistingFile).not.toHaveBeenCalled();

    await act(async () => {
      result.current.cancel();
    });
    await flush();
  });

  it('asks nothing of the engine with no backup running', async () => {
    run = undefined;
    const { result } = await renderHook(() => useExportRecordBackup());

    await act(async () => {
      result.current.cancel();
    });

    expect(mockCancelRun).not.toHaveBeenCalled();
    expect(result.current.cancelled).toBe(false);
  });
});

/**
 * Scenario: the athlete taps Export Backup while another write holds the
 * backup slot for longer than the foreground ceiling.
 *
 * Expected behaviour: at the ceiling the row stops waiting and reports that
 * the export is still running, without an error. When the write ends the
 * archive is offered to the share sheet once, on the screen that is still
 * mounted or on the next mount.
 */
describe('an export past the foreground ceiling', () => {
  const mockRunRecordBackup = jest.fn<Promise<void>, [string]>();
  let releaseHolder: () => void = () => {};

  function holdSlot(): Promise<void> {
    return inBackupSlot(
      () =>
        new Promise<void>((resolve) => {
          releaseHolder = resolve;
        })
    );
  }

  async function pastCeiling() {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(FOREGROUND_BACKUP_TIMEOUT_MS + 2_000);
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    mockRunRecordBackup.mockReset().mockResolvedValue(undefined);
    mockEngine = { runLibraryExport: (path: string) => mockRunRecordBackup(path) };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports still running at the ceiling and shares once the slot holder ends', async () => {
    const holder = holdSlot();
    const { result } = await renderHook(() => useExportRecordBackup());

    await act(async () => {
      void result.current.exportRecordBackup('encrypted');
    });
    await pastCeiling();

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(result.current.exporting).toBe(false);
    expect(result.current.stillRunning).toBe(true);
    expect(shareExistingFile).not.toHaveBeenCalled();

    await act(async () => {
      releaseHolder();
      await holder;
      await jest.advanceTimersByTimeAsync(1_000);
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(shareExistingFile).toHaveBeenCalledTimes(1);
    expect(shareExistingFile).toHaveBeenCalledWith(expect.stringMatching(/\.zip$/), 'zip', {
      anchor: undefined,
    });
    expect(result.current.stillRunning).toBe(false);
  });

  it('offers the archive on the next mount when the screen was left', async () => {
    const holder = holdSlot();
    const first = await renderHook(() => useExportRecordBackup());
    await act(async () => {
      void first.result.current.exportRecordBackup('encrypted');
    });
    await pastCeiling();
    await first.unmount();

    await act(async () => {
      releaseHolder();
      await holder;
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(shareExistingFile).not.toHaveBeenCalled();

    const second = await renderHook(() => useExportRecordBackup());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });

    expect(shareExistingFile).toHaveBeenCalledTimes(1);
    expect(second.result.current.stillRunning).toBe(false);
  });

  it('alerts when the lapsed write fails', async () => {
    const holder = holdSlot();
    mockRunRecordBackup.mockRejectedValue(new Error('disk full'));
    const { result } = await renderHook(() => useExportRecordBackup());
    await act(async () => {
      void result.current.exportRecordBackup('encrypted');
    });
    await pastCeiling();

    await act(async () => {
      releaseHolder();
      await holder;
      await jest.advanceTimersByTimeAsync(1_000);
    });

    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(shareExistingFile).not.toHaveBeenCalled();
    expect(result.current.stillRunning).toBe(false);
  });

  it('does not offer the archive a second time when the share sheet stays open past the ceiling', async () => {
    let closeSheet: () => void = () => {};
    (shareExistingFile as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          closeSheet = resolve;
        })
    );
    const { result } = await renderHook(() => useExportRecordBackup());
    await act(async () => {
      void result.current.exportRecordBackup('encrypted');
      await jest.advanceTimersByTimeAsync(1_000);
    });
    await pastCeiling();
    await act(async () => {
      closeSheet();
      await jest.advanceTimersByTimeAsync(1_000);
    });

    expect(shareExistingFile).toHaveBeenCalledTimes(1);
    expect(result.current.stillRunning).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: the auto-backup is writing its record archive when the athlete
 * taps Export Backup. Rust holds one backup slot for both and refuses a second
 * claim with `Busy`.
 *
 * Expected behaviour: the export waits for the auto-backup to end, then writes
 * and shares its own archive. No error is shown for a backup that is working.
 */
describe('an export during the auto-backup', () => {
  const settings = new Map<string, string>();
  const claims = jest.fn<void, [string]>();
  let slotHeld = false;
  let releaseFirst: (() => void) | null = null;

  /** Rust's slot: the first claim holds until released, a claim while held is refused. */
  function claimSlot(path: string): Promise<void> {
    claims(path);
    if (slotHeld) {
      return Promise.reject({ tag: 'Busy', inner: { msg: 'A backup is already running' } });
    }
    slotHeld = true;
    if (claims.mock.calls.length > 1) {
      slotHeld = false;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      releaseFirst = () => {
        slotHeld = false;
        resolve();
      };
    });
  }

  const testBackend: BackupBackend = {
    id: 'test-export-during-auto',
    name: 'Test Export During Auto',
    isRemote: false,
    takes: () => true,
    isAvailable: async () => true,
    listBackups: async () => [],
    upload: async () => 'veloq-backup.zip',
    download: async () => {},
    putObject: async () => {},
    listObjects: async () => [],
    fetchObject: async () => {},
  };

  async function untilClaimed(nth: number) {
    for (let i = 0; i < 300 && claims.mock.calls.length < nth; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (claims.mock.calls.length < nth) throw new Error(`claim ${nth} never made`);
  }

  beforeEach(() => {
    settings.clear();
    settings.set('__auto_backup_enabled', '1');
    claims.mockClear();
    slotHeld = false;
    releaseFirst = null;
    mockReadDirectoryEmpty = false;
    mockAutoBackupStandIns = true;
    mockCarriers.splice(0, mockCarriers.length, testBackend);
    mockEngine = {
      getSetting: (key: string) => settings.get(key),
      engineInstall: () => 1,
      setSetting: (key: string, value: string) => settings.set(key, value),
      runRecordBackup: (path: string) => claimSlot(path),
      runLibraryExport: (path: string) => claimSlot(path),
      sealedKeyId: async () => SEALED_KEY_ID,
    };
    setBackupSealSource(async () => sealedRecordSeal());
  });

  it('waits for a running auto-backup and then shares its own archive', async () => {
    const auto = performBackup(true);
    await untilClaimed(1);

    const { result } = await renderHook(() => useExportRecordBackup());
    let exporting: Promise<unknown> = Promise.resolve();
    await act(async () => {
      exporting = result.current.exportRecordBackup('encrypted');
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(shareExistingFile).not.toHaveBeenCalled();
    expect(result.current.exporting).toBe(true);

    await act(async () => {
      releaseFirst?.();
      await auto;
      await exporting;
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(claims).toHaveBeenCalledTimes(2);
    expect(shareExistingFile).toHaveBeenCalledTimes(1);
    expect(shareExistingFile).toHaveBeenCalledWith(expect.stringMatching(/\.zip$/), 'zip', {
      anchor: undefined,
    });
    expect(result.current.exporting).toBe(false);
  });

  it('exports at once once the auto-backup has ended', async () => {
    const auto = performBackup(true);
    await untilClaimed(1);
    releaseFirst?.();
    await auto;

    const { result } = await renderHook(() => useExportRecordBackup());
    await act(async () => {
      await result.current.exportRecordBackup('encrypted');
    });

    expect(Alert.alert).not.toHaveBeenCalled();
    expect(shareExistingFile).toHaveBeenCalledTimes(1);
  });
});

/**
 * Scenario: the athlete exports the library and the engine names a ride whose kept original
 * failed its check.
 *
 * Expected behaviour: the hook reports that ride after the export, nothing after an export
 * that left none out, and clears it when the next export starts.
 */
describe('rides whose original the export left out', () => {
  const runExport = jest.fn();

  const outcome = (unreadableOriginals: { key: string; source: string; start: number }[]) => ({
    rides: 2,
    originals: 1,
    tables: 0,
    totalBytes: 10,
    unreadableOriginals,
  });

  beforeEach(() => {
    runExport.mockReset();
    mockEngine = { runLibraryExport: (path: string) => runExport(path) };
  });

  it('reports the rides the export left an original out for, then clears them', async () => {
    const ride = { key: 'ride-a', source: 'import', start: 1_700_000_000 };
    runExport.mockResolvedValueOnce(outcome([ride])).mockResolvedValueOnce(outcome([]));
    const { result } = await renderHook(() => useExportRecordBackup());
    expect(result.current.unreadableOriginals).toEqual([]);

    await act(async () => {
      await result.current.exportRecordBackup('decrypted');
    });
    expect(result.current.unreadableOriginals).toEqual([ride]);

    await act(async () => {
      await result.current.exportRecordBackup('decrypted');
    });
    expect(result.current.unreadableOriginals).toEqual([]);
  });

  it('reports nothing when the engine answers without a list', async () => {
    runExport.mockResolvedValueOnce(undefined);
    const { result } = await renderHook(() => useExportRecordBackup());

    await act(async () => {
      await result.current.exportRecordBackup('decrypted');
    });
    expect(result.current.unreadableOriginals).toEqual([]);
  });
});
