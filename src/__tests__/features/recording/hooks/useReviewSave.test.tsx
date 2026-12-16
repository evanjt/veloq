import { renderHook, act } from '@testing-library/react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { FfiUploadOutcome, recordings } from 'veloqrs';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import type { RecordingLibraryEntry } from '@/types';
import { useReviewSave } from '@/features/recording/hooks/useReviewSave';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import {
  attachEngineActivity,
  saveRecording,
} from '@/features/recording/lib/storage/recordingLibrary';
import {
  buildProvisionalBody,
  writeProvisionalActivity,
} from '@/features/recording/lib/storage/provisionalActivity';
import { uploadRecordingNow } from '@/features/recording/lib/upload/intervalsUploads';
import {
  clearRecordingBackup,
  buildRecordingBackup,
  loadRecordingBackup,
  saveRecordingBackup,
} from '@/features/recording/lib/storage/recordingBackup';
import { writeRecordingFit } from '@/features/recording/lib/recordingFit';
import { router } from 'expo-router';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { shareRecordingFit } from '@/features/recording/lib/shareRecordingFit';
import type { RecordingStreams } from '@/features/recording/types';
import * as haptics from '@/shared/ui/haptics';
import { showNotice } from '@/shared/ui/Notice';
import { liveMock, settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { Alert } from 'react-native';
import {
  holdRecordingOnSignOut,
  resumeHeldRecordingForAthlete,
} from '@/features/recording/lib/holdRecordingOnSignOut';
import { promptInterruptedRecording } from '@/features/recording/lib/interruptedRecording';
import { resumeRecordingBackup } from '@/features/recording/lib/restoreRecordingBackup';
import { sessionReturnRoute } from '@/features/recording/lib/sessionReturnRoute';

/**
 * The engine decides where a ride goes from the credential and the stored settings. These tests
 * drive those through the stores, so the stand-in engine reads them the same way.
 */
beforeEach(() => {
  (recordings.recordingDestination as jest.Mock).mockImplementation(() => {
    const { authMethod, isDemoMode, athleteId } = useAuthStore.getState();
    const id = sourceFor({ authMethod, isDemoMode, athleteId })?.id;
    if (id && id !== 'intervals') {
      return 'sourceCannotUpload';
    }
    return useRecordingPreferences.getState().autoUploadEnabled ? null : 'autoUploadOff';
  });
});

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: jest.fn(),
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

jest.mock('@/features/recording/lib/recordingFit', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/recordingFit',
    [
      () => ({
        writeRecordingFit: jest.fn().mockReturnValue(new ArrayBuffer(64)),
      }),
      () => ({
        writeRecordingFit: jest.fn(() => new ArrayBuffer(8)),
      }),
      () => ({
        writeRecordingFit: jest.fn(() => new ArrayBuffer(64)),
      }),
    ]
  )
);

jest.mock('@/features/recording/lib/storage/recordingLibrary', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingLibrary',
    [
      () => ({
        saveRecording: jest.fn(),
        attachEngineActivity: jest.fn(async () => null),
      }),
      () => ({
        saveRecording: jest.fn(async () => ({ id: 'rec-man-1', kind: 'manual' })),
        attachEngineActivity: jest.fn(async () => null),
      }),
      () => ({
        saveRecording: jest.fn(),
        attachEngineActivity: jest.fn(async () => null),
        holdsRecordingStartingIn: jest.fn((from: number, to: number) => {
          if (mockLibraryUnreadable) throw new Error('engine not ready');
          return mockLibraryRows.some(
            (row) => row.kind !== 'manual' && row.startTime! >= from && row.startTime! <= to
          );
        }),
      }),
    ]
  )
);

jest.mock('@/features/recording/lib/storage/provisionalActivity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/provisionalActivity',
    [
      () => ({
        ...jest.requireActual('@/features/recording/lib/storage/provisionalActivity'),
        writeProvisionalActivity: jest.fn(async () => 'local-deadbeef'),
      }),
      () => ({
        writeProvisionalActivity: jest.fn(async () => 'local-manual'),
      }),
      () => ({
        writeProvisionalActivity: jest.fn(async () => null),
      }),
    ]
  )
);

jest.mock('@/features/recording/lib/storage/recordingBackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingBackup',
    [
      () => ({
        clearRecordingBackup: jest.fn().mockResolvedValue(undefined),
      }),
      () => ({
        clearRecordingBackup: jest.fn(async () => undefined),
      }),
      () => jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
    ]
  )
);

jest.mock('@/features/auth', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/auth', [
    () => ({
      isOAuthConfigured: () => true,
    }),
    () => ({ isOAuthConfigured: () => true }),
  ])
);

jest.mock('@/features/recording/hooks/usePermissionUpgrade', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/hooks/usePermissionUpgrade',
    [
      () => ({
        usePermissionUpgrade: () => ({
          upgradePermissions: mockUpgradeOutcome,
          isUpgrading: false,
          error: null,
        }),
      }),
      () => jest.requireActual('@/features/recording/hooks/usePermissionUpgrade'),
      () => ({
        usePermissionUpgrade: () => ({ upgradePermissions: jest.fn(), isUpgrading: false }),
      }),
    ]
  )
);

jest.mock('@/shared/native/syncRefresh', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/syncRefresh', [
    () => ({
      requestSyncRefresh: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/syncRefresh'),
  ])
);

jest.mock('@/features/recording/lib/upload/intervalsUploads', () => ({
  uploadRecordingNow: jest.fn(),
}));

jest.mock('@/features/recording/lib/shareRecordingFit', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/shareRecordingFit',
    [
      () => ({
        shareRecordingFit: jest.fn(async () => true),
      }),
      () => jest.requireActual('@/features/recording/lib/shareRecordingFit'),
    ]
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => require('@/__tests__/__shared__/setupStandIns').fileSystemLegacyStandIn(),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        documentDirectory: '/mock/docs/',
        getInfoAsync: jest.fn(async (path: string) => ({ exists: mockFiles.has(path) })),
        moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
          const content = mockFiles.get(from);
          if (content === undefined) throw new Error('ENOENT');
          mockFiles.set(to, content);
          mockFiles.delete(from);
        }),
        writeAsStringAsync: jest.fn(async (path: string, data: string) => {
          mockFiles.set(path, data);
        }),
        readAsStringAsync: jest.fn(async (path: string) => mockFiles.get(path)),
        deleteAsync: jest.fn(async (path: string) => {
          mockFiles.delete(path);
        }),
      }),
    ],
    1
  )
);

const mockUpgradeOutcome = jest.fn<Promise<{ granted: boolean; error: string | null }>, []>();

const mockRequestSyncRefresh = liveMock(() => requestSyncRefresh as jest.Mock);

const mockSaveRecording = liveMock(() => saveRecording as jest.Mock);

const mockAttachEngineActivity = liveMock(() => attachEngineActivity as jest.Mock);

const mockWriteProvisional = liveMock(() => writeProvisionalActivity as jest.Mock);

const mockUploadRecording = uploadRecordingNow as jest.Mock;

const mockClearBackup = liveMock(() => clearRecordingBackup as jest.Mock);

const mockWriteFit = liveMock(() => writeRecordingFit as jest.Mock);

const mockShareFit = liveMock(() => shareRecordingFit as jest.Mock);

const STREAMS: RecordingStreams = {
  time: [0, 1, 2],
  latlng: [
    [45.0, 10.0],
    [45.001, 10.001],
    [45.002, 10.002],
  ],
  altitude: [100, 101, 102],
  heartrate: [120, 130, 140],
  power: [0, 0, 0],
  cadence: [0, 0, 0],
  speed: [8, 8, 8],
  distance: [0, 8, 16],
};

const ENTRY = { id: 'rec-1', uploadStatus: 'pending' } as never;

function makeArgs(overrides: Record<string, unknown> = {}) {
  return {
    isManual: false,
    type: 'Ride' as const,
    name: 'Morning Ride',
    summary: { duration: 2, distance: 16, avgHeartrate: 130, elevationGain: 2 },
    notes: '',
    startTime: 1_700_000_000_000,
    pausedSecondsInWindow: 0,
    laps: [],
    pairedEventId: null,
    getTrimmedStreams: () => STREAMS,
    canTrim: false,
    trimStartIndex: 0,
    ...overrides,
  };
}

function args() {
  return {
    isManual: true,
    type: 'VirtualRide' as const,
    name: 'Turbo session',
    summary: { duration: 2700, distance: 0, avgHeartrate: 138, elevationGain: 0 },
    notes: 'trainer',
    startTime: 1_757_500_000_000,
    pausedSecondsInWindow: 0,
    laps: [],
    pairedEventId: null,
    getTrimmedStreams: () => undefined as never,
    canTrim: false,
    trimStartIndex: 0,
  };
}

const mockFiles = new Map<string, string>();

const mockLibraryRows: Partial<RecordingLibraryEntry>[] = [];

let mockLibraryUnreadable = false;

function libraryRow(
  startTime: number,
  kind: 'fit' | 'manual' = 'fit',
  athleteId: string | null = useAuthStore.getState().athleteId
) {
  const row = {
    id: `rec-${mockLibraryRows.length + 1}`,
    kind,
    startTime,
    uploadStatus: 'pending' as const,
    ...(athleteId ? { athleteId } : {}),
  };
  mockLibraryRows.push(row);
  return row;
}

const START = 1_700_000_000_000;

const reviewArgs = {
  isManual: false,
  type: 'Ride' as const,
  name: 'Morning Ride',
  summary: { duration: 2, distance: 16, avgHeartrate: 130, elevationGain: 2 },
  notes: '',
  startTime: START,
  pausedSecondsInWindow: 0,
  laps: [],
  pairedEventId: null,
  getTrimmedStreams: () => STREAMS,
  canTrim: false,
  trimStartIndex: 0,
};

function signIn(athleteId: string) {
  useAuthStore.setState({ athleteId, isAuthenticated: true });
}

function signOut() {
  useAuthStore.setState({ athleteId: null, isAuthenticated: false });
}

async function stopRide(athleteId: string) {
  useRecordingStore.setState({
    status: 'stopped',
    athleteId,
    activityType: 'Ride',
    mode: 'gps',
    startTime: START,
    stopTime: START + 2000,
    streams: STREAMS,
  });
  const backup = buildRecordingBackup(useRecordingStore.getState());
  expect(backup).not.toBeNull();
  expect(await saveRecordingBackup(backup!)).toBe(true);
}

async function signInAndSaveAnyReview(athleteId: string) {
  signIn(athleteId);
  const route = await resumeHeldRecordingForAthlete(athleteId);
  if (route) {
    const review = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => review.result.current.handleSave());
  }
  return route;
}

afterAll(settleVariants);

describe('useReviewSave', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/features/recording/lib/recordingFit', 0);
    useVariant('@/features/recording/lib/storage/recordingLibrary', 0);
    useVariant('@/features/recording/lib/storage/provisionalActivity', 0);
    useVariant('@/features/recording/lib/storage/recordingBackup', 0);
    useVariant('@/features/auth', 0);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 0);
    useVariant('@/shared/native/syncRefresh', 0);
    useVariant('@/features/recording/lib/shareRecordingFit', 0);
    useVariant('expo-file-system/legacy', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('useReviewSave', () => {
    beforeAll(() => {
      useVariant('@/shared/ui/haptics', 0);
      useVariant('@/features/recording/lib/recordingFit', 0);
      useVariant('@/features/recording/lib/storage/recordingLibrary', 0);
      useVariant('@/features/recording/lib/storage/provisionalActivity', 0);
      useVariant('@/features/recording/lib/storage/recordingBackup', 0);
      useVariant('@/features/auth', 0);
      useVariant('@/features/recording/hooks/usePermissionUpgrade', 0);
      useVariant('@/shared/native/syncRefresh', 0);
      useVariant('@/features/recording/lib/shareRecordingFit', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Orchestration tests for useReviewSave - the local-save-first save flow.
     *
     * Scenario: saving a GPS recording must persist to the library before any
     * upload attempt, clear the crash backup only after the library save
     * succeeds, and never create a duplicate entry on retry.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
      useRecordingStore.getState().reset();
      useRecordingStore.setState({
        status: 'stopped',
        athleteId: 'athlete-a',
        mode: 'gps',
        startTime: 1_700_000_000_000,
      });
      // Timers run inline so the suite leaves no open handles.
      jest.spyOn(global, 'setTimeout').mockImplementation(((cb: () => void) => {
        cb();
        return 0 as never;
      }) as never);
      mockWriteFit.mockReturnValue(new ArrayBuffer(64));
      mockSaveRecording.mockResolvedValue(ENTRY);
      useRecordingPreferences.setState({ autoUploadEnabled: true, autoUploadAsked: true });
      useUploadPermissionStore.setState({
        hasWritePermission: null,
        needsUpgrade: false,
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    describe('useReviewSave', () => {
      it('does not save an ownerless stopped ride after the handoff clears the store', async () => {
        useAuthStore.setState({ athleteId: 'athlete-b', isAuthenticated: true });
        useRecordingStore.getState().reset();

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).not.toHaveBeenCalled();
        expect(mockWriteFit).not.toHaveBeenCalled();
      });

      it("does not save another athlete's stopped ride during a pending handoff", async () => {
        useAuthStore.setState({ athleteId: 'athlete-b', isAuthenticated: true });
        useRecordingStore.setState({ status: 'stopped', athleteId: 'athlete-a' });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).not.toHaveBeenCalled();
        expect(mockWriteFit).not.toHaveBeenCalled();
      });

      vaultIt('names the missing scope when the engine keeps a ride for it', async () => {
        (recordings.recordingDestination as jest.Mock).mockReturnValue('noUploadScope');

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).toHaveBeenCalledWith(
          expect.objectContaining({ uploadStatus: 'localOnly' })
        );
        expect(showNotice).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'recording.savedLocallyNoScope' })
        );
      });

      it('asks the first save where recordings go, and Keep stores that answer', async () => {
        useRecordingPreferences.setState({ autoUploadEnabled: true, autoUploadAsked: false });
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        let saving!: Promise<void>;
        await act(() => {
          saving = result.current.handleSave();
        });

        expect(alert).toHaveBeenCalledTimes(1);
        expect(mockSaveRecording).not.toHaveBeenCalled();
        const [, , buttons] = alert.mock.calls[0] as [string, string, { onPress?: () => void }[]];
        await act(async () => {
          buttons[0]?.onPress?.();
          await saving;
        });

        expect(useRecordingPreferences.getState()).toMatchObject({
          autoUploadAsked: true,
          autoUploadEnabled: false,
        });
        expect(mockSaveRecording).toHaveBeenCalledWith(
          expect.objectContaining({ uploadStatus: 'localOnly' })
        );
        expect(mockUploadRecording).not.toHaveBeenCalled();
      });

      it('saves to the library before uploading and clears the backup after the save', async () => {
        const order: string[] = [];
        mockSaveRecording.mockImplementation(async () => {
          order.push('save');
          return ENTRY;
        });
        mockClearBackup.mockImplementation(async () => {
          order.push('clearBackup');
        });
        mockUploadRecording.mockImplementation(async () => {
          order.push('upload');
          return { outcome: FfiUploadOutcome.Uploaded };
        });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(order).toEqual(['save', 'clearBackup', 'upload']);
        expect(router.dismissTo).toHaveBeenCalledWith('/');
      });

      it('does not clear the backup when the library save fails', async () => {
        mockSaveRecording.mockResolvedValue(null);

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockClearBackup).not.toHaveBeenCalled();
        expect(mockUploadRecording).not.toHaveBeenCalled();
        expect(result.current.errorMessage).not.toBeNull();
        expect(result.current.canRetry).toBe(true);
      });

      describe('a failed save on a nearly full device', () => {
        const MB = 1024 * 1024;

        function freeSpace(bytes: number | Error) {
          return jest
            .spyOn(FileSystem, 'getFreeDiskStorageAsync')
            .mockImplementation(async () =>
              bytes instanceof Error ? Promise.reject(bytes) : bytes
            );
        }

        it('names the space and offers to free it, keeping Retry', async () => {
          freeSpace(10 * MB);
          mockSaveRecording.mockResolvedValue(null);

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(result.current.errorMessage).toBe('recording.saveErrorNoSpace');
          expect(result.current.lowStorage).toBe(true);
          expect(result.current.canRetry).toBe(true);
        });

        vaultIt('names the space for a manual entry too', async () => {
          freeSpace(10 * MB);
          mockSaveRecording.mockResolvedValue(null);
          useRecordingStore.setState({ status: 'recording', mode: 'manual' });

          const { result } = await renderHook(() => useReviewSave(makeArgs({ isManual: true })));
          await act(() => result.current.handleSave());

          expect(result.current.errorMessage).toBe('recording.saveErrorNoSpace');
          expect(result.current.lowStorage).toBe(true);
        });

        it('keeps the plain message when the device has room', async () => {
          freeSpace(4096 * MB);
          mockSaveRecording.mockResolvedValue(null);

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(result.current.errorMessage).toBe('recording.saveError');
          expect(result.current.lowStorage).toBe(false);
        });

        it('keeps the plain message when free space cannot be read', async () => {
          freeSpace(new Error('no answer from the platform'));
          mockSaveRecording.mockResolvedValue(null);

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(result.current.errorMessage).toBe('recording.saveError');
          expect(result.current.lowStorage).toBe(false);
        });

        it('drops the space action once a retry saves', async () => {
          freeSpace(10 * MB);
          mockSaveRecording.mockResolvedValueOnce(null);
          mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());
          expect(result.current.lowStorage).toBe(true);

          await act(() => result.current.handleSave());
          expect(result.current.lowStorage).toBe(false);
          expect(result.current.errorMessage).toBeNull();
        });
      });

      it('skips upload entirely when auto-upload is off', async () => {
        useRecordingPreferences.setState({ autoUploadEnabled: false, autoUploadAsked: true });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).toHaveBeenCalledWith(
          expect.objectContaining({ uploadStatus: 'localOnly' })
        );
        expect(mockUploadRecording).not.toHaveBeenCalled();
        expect(showNotice).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'recording.savedLocally' })
        );
      });

      describe('under a source that cannot upload', () => {
        beforeEach(() => {
          useAuthStore.setState({
            authMethod: 'demo',
            isDemoMode: true,
            athleteId: 'demo',
            isAuthenticated: true,
          });
          useRecordingStore.setState({ athleteId: 'demo' });
        });

        it('keeps the ride on the device with auto-upload on, and never hands it to the upload', async () => {
          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(mockSaveRecording).toHaveBeenCalledWith(
            expect.objectContaining({ uploadStatus: 'localOnly' })
          );
          expect(mockUploadRecording).not.toHaveBeenCalled();
          expect(showNotice).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'recording.savedLocallyNoUpload' })
          );
        });

        vaultIt('keeps the ride on the device with auto-upload off', async () => {
          useRecordingPreferences.setState({ autoUploadEnabled: false, autoUploadAsked: true });

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(mockSaveRecording).toHaveBeenCalledWith(
            expect.objectContaining({ uploadStatus: 'localOnly' })
          );
          expect(mockUploadRecording).not.toHaveBeenCalled();
        });

        it('keeps a manual entry on the device', async () => {
          useRecordingStore.setState({ status: 'recording', mode: 'manual' });

          const { result } = await renderHook(() => useReviewSave(makeArgs({ isManual: true })));
          await act(() => result.current.handleSave());

          expect(mockSaveRecording).toHaveBeenCalledWith(
            expect.objectContaining({ uploadStatus: 'localOnly' })
          );
          expect(mockUploadRecording).not.toHaveBeenCalled();
        });
      });

      it.each(['oauth', 'apiKey'] as const)(
        'saves a %s ride pending and hands it to the upload',
        async (authMethod) => {
          useAuthStore.setState({ authMethod, isDemoMode: false });
          mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(mockSaveRecording).toHaveBeenCalledWith(
            expect.objectContaining({ uploadStatus: 'pending' })
          );
          expect(mockUploadRecording).toHaveBeenCalledWith('rec-1');
        }
      );

      it('reuses the saved entry on retry instead of duplicating it', async () => {
        mockUploadRecording
          .mockRejectedValueOnce(new Error('socket closed'))
          .mockResolvedValueOnce({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.canRetry).toBe(true);
        expect(mockSaveRecording).toHaveBeenCalledTimes(1);

        await act(() => result.current.handleSave());
        expect(mockSaveRecording).toHaveBeenCalledTimes(1);
        expect(mockUploadRecording).toHaveBeenCalledTimes(2);
        expect(router.dismissTo).toHaveBeenCalledWith('/');
      });

      /**
       * Scenario: intervals.icu refuses the file, which the same bytes sent again
       * cannot change, so the ride parks in the library.
       *
       * Expected behaviour: no Retry, a translated line saying the ride is kept,
       * the server's words only as the secondary detail, and the kept ride offered
       * to open or share.
       */
      it('offers the kept ride rather than a retry when intervals.icu refuses the file', async () => {
        mockUploadRecording.mockResolvedValue({
          outcome: FfiUploadOutcome.Rejected,
          errorDetail: 'Duplicate activity',
        });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.canRetry).toBe(false);
        expect(result.current.errorMessage).toBe('recording.uploadRejected');
        expect(result.current.errorDetail).toBe('Duplicate activity');
        expect(result.current.keptRecording).toEqual(expect.objectContaining({ id: 'rec-1' }));

        await act(() => result.current.shareKeptRecording());
        expect(mockShareFit).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'rec-1' }),
          undefined
        );
      });

      vaultIt('leaves the detail out when the refusal carries none', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Rejected });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.errorMessage).toBe('recording.uploadRejected');
        expect(result.current.errorDetail).toBeNull();
      });

      it('offers no retry and nothing to share when the ride file is gone', async () => {
        mockUploadRecording.mockResolvedValue({
          outcome: FfiUploadOutcome.Missing,
          errorDetail: 'no such file /data/recordings/rec-1.fit',
        });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.canRetry).toBe(false);
        expect(result.current.errorMessage).toBe('recording.uploadMissing');
        expect(result.current.errorDetail).toBeNull();
        expect(result.current.keptRecording).toBeNull();
      });

      it('offers a retry for a thrown upload, in its translated line rather than the raw message', async () => {
        mockUploadRecording.mockRejectedValue(new Error('socket closed'));

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.canRetry).toBe(true);
        expect(result.current.errorMessage).toBe('recording.uploadFailed');
        expect(result.current.errorDetail).toBeNull();
        expect(result.current.keptRecording).toBeNull();
      });

      it('clears the refusal when the next save uploads', async () => {
        mockUploadRecording
          .mockResolvedValueOnce({
            outcome: FfiUploadOutcome.Rejected,
            errorDetail: 'Duplicate activity',
          })
          .mockResolvedValueOnce({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());
        await act(() => result.current.handleSave());

        expect(result.current.errorMessage).toBeNull();
        expect(result.current.errorDetail).toBeNull();
        expect(result.current.keptRecording).toBeNull();
      });

      it('explains the missing permission and offers the OAuth fix on 403', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.PermissionBlocked });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.errorMessage).toBe('recording.permissionExplanation');
        expect(result.current.showPermissionFix).toBe(true);
        expect(router.dismissTo).not.toHaveBeenCalled();
      });

      it('shows why the permission grant failed and keeps the fix on screen', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.PermissionBlocked });
        mockUpgradeOutcome.mockResolvedValue({ granted: false, error: 'login.oauthUnreachable' });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());
        await act(() => result.current.handleUpgradeToOAuth());

        expect(result.current.errorMessage).toBe('login.oauthUnreachable');
        expect(result.current.showPermissionFix).toBe(true);
        expect(mockUploadRecording).toHaveBeenCalledTimes(1);
      });

      vaultIt('shows the second failure of a repeated permission grant', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.PermissionBlocked });
        mockUpgradeOutcome.mockResolvedValue({ granted: false, error: 'login.oauthUnreachable' });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());
        await act(() => result.current.handleUpgradeToOAuth());
        await act(() => result.current.setErrorMessage(null));
        await act(() => result.current.handleUpgradeToOAuth());

        expect(result.current.errorMessage).toBe('login.oauthUnreachable');
        expect(result.current.showPermissionFix).toBe(true);
      });

      it('leaves the permission explanation and its fix when the grant is cancelled', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.PermissionBlocked });
        mockUpgradeOutcome.mockResolvedValue({ granted: false, error: null });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());
        await act(() => result.current.handleUpgradeToOAuth());

        expect(result.current.errorMessage).toBe('recording.permissionExplanation');
        expect(result.current.showPermissionFix).toBe(true);
        expect(mockUploadRecording).toHaveBeenCalledTimes(1);
      });

      it('retries the upload once the permission is granted', async () => {
        mockUploadRecording
          .mockResolvedValueOnce({ outcome: FfiUploadOutcome.PermissionBlocked })
          .mockResolvedValueOnce({ outcome: FfiUploadOutcome.Uploaded, activityId: 'i1' });
        mockUpgradeOutcome.mockResolvedValue({ granted: true, error: null });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());
        await act(() => result.current.handleUpgradeToOAuth());

        expect(result.current.showPermissionFix).toBe(false);
        expect(mockUploadRecording).toHaveBeenCalledTimes(2);
      });

      it('treats network failure as saved-and-queued, not an error', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Network });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.errorMessage).toBeNull();
        expect(showNotice).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'recording.savedQueued' })
        );
      });

      it('finishes a saved recording when its upload needs a fresh sign-in', async () => {
        useRecordingStore.setState({ status: 'stopped' });
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.AuthExpired });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(result.current.isUploading).toBe(false);
        expect(result.current.errorMessage).toBeNull();
        expect(showNotice).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'recording.savedQueuedAuth' })
        );
        expect(useRecordingStore.getState().status).toBe('idle');
        expect(router.dismissTo).toHaveBeenCalledWith('/');
        expect(mockSaveRecording).toHaveBeenCalledTimes(1);
      });

      it.each([new Date(2026, 8, 23, 7, 30).getTime(), 0, null])(
        'saves a manual entry with the same local start as its provisional activity (%s)',
        async (startTime) => {
          jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 8, 24, 1));
          mockSaveRecording.mockImplementation(async (params) => ({ ...params, id: 'manual-1' }));
          mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
          useRecordingStore.setState({ status: 'recording', mode: 'manual' });
          const { result } = await renderHook(() =>
            useReviewSave(makeArgs({ isManual: true, startTime }))
          );

          await act(() => result.current.handleSave());

          const saved = mockSaveRecording.mock.calls[0][0];
          const expectedStart = startTime ?? Date.UTC(2026, 8, 24, 1);
          expect(saved.startTime).toBe(expectedStart);
          expect(saved.manualEntry.startTime).toBe(expectedStart);
          // The engine posts the start shifted by this offset, which is the
          // wall clock the provisional activity shows.
          const wallClock = new Date(
            saved.manualEntry.startTime + saved.manualEntry.utcOffsetSeconds * 1000
          )
            .toISOString()
            .slice(0, 19);
          expect(wallClock).toBe(
            buildProvisionalBody(saved as RecordingLibraryEntry, 'local-manual').start_date_local
          );
          expect(mockWriteProvisional).toHaveBeenCalledWith(
            expect.objectContaining({ startTime: expectedStart })
          );
          if (startTime === new Date(2026, 8, 23, 7, 30).getTime()) {
            expect(wallClock).toBe('2026-09-23T07:30:00');
          }
        }
      );

      it('rebases trimmed streams so the offset is not double-counted', async () => {
        const trimmed: RecordingStreams = {
          ...STREAMS,
          time: [10, 11, 12],
          distance: [100, 108, 116],
        };
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() =>
          useReviewSave(makeArgs({ getTrimmedStreams: () => trimmed, canTrim: true }))
        );
        await act(() => result.current.handleSave());

        const fitArgs = mockWriteFit.mock.calls[0][0];
        expect(fitArgs.streams.time).toEqual([0, 1, 2]);
        expect(fitArgs.streams.distance).toEqual([0, 8, 16]);
        expect(fitArgs.startTime.getTime()).toBe(1_700_000_000_000 + 10_000);
      });

      /**
       * Scenario: a ride uploads, and the feed reads the engine, which has not
       * synced yet.
       *
       * Expected behaviour: the save asks the engine for a sync, and a sync that
       * throws does not stop the athlete reaching home.
       */
      it('starts an engine sync after a successful upload', async () => {
        mockSaveRecording.mockResolvedValue(ENTRY);
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(1);
      });

      it('still goes home when the post-upload sync request throws', async () => {
        mockSaveRecording.mockResolvedValue(ENTRY);
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
        mockRequestSyncRefresh.mockImplementationOnce(() => {
          throw new Error('engine gone');
        });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(router.dismissTo).toHaveBeenCalledWith('/');
      });

      vaultIt('requests no sync when the upload fails', async () => {
        mockSaveRecording.mockResolvedValue(ENTRY);
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Network });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockRequestSyncRefresh).not.toHaveBeenCalled();
      });

      it('writes the provisional engine row from the saved FIT, and keeps no streams copy', async () => {
        mockSaveRecording.mockResolvedValue(ENTRY);
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockWriteProvisional).toHaveBeenCalledWith(ENTRY);
        expect(mockSaveRecording.mock.calls[0][0]).not.toHaveProperty('streams');
        expect(mockAttachEngineActivity).toHaveBeenCalledWith('rec-1', 'local-deadbeef');
      });

      /**
       * Scenario: the athlete drags the effort slider to 8 and writes "legs heavy"
       * under "How did it feel?", then saves.
       *
       * Expected behaviour: both reach the library row the upload reads, now or
       * from the queue after a relaunch.
       */
      it("saves the review's notes and effort on the ride", async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() =>
          useReviewSave(makeArgs({ notes: 'legs heavy', rpe: 8 }))
        );
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).toHaveBeenCalledWith(
          expect.objectContaining({ notes: 'legs heavy', rpe: 8 })
        );
      });

      it('saves no effort when the slider was never moved', async () => {
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs({ rpe: null })));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording.mock.calls[0][0].rpe).toBeUndefined();
      });

      it('attaches the engine key to the row before the upload reads it, so the server id reaches the row', async () => {
        mockSaveRecording.mockResolvedValue(ENTRY);
        mockAttachEngineActivity.mockResolvedValue({
          id: 'rec-1',
          uploadStatus: 'pending',
          engineActivityId: 'local-deadbeef',
        });
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockAttachEngineActivity).toHaveBeenCalledWith('rec-1', 'local-deadbeef');
        expect(mockUploadRecording).toHaveBeenCalledWith('rec-1');
        expect(mockAttachEngineActivity.mock.invocationCallOrder[0]).toBeLessThan(
          mockUploadRecording.mock.invocationCallOrder[0]
        );
      });

      it('uploads anyway when no provisional row could be written', async () => {
        mockSaveRecording.mockResolvedValue(ENTRY);
        mockWriteProvisional.mockResolvedValue(null);
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockAttachEngineActivity).not.toHaveBeenCalled();
        expect(mockUploadRecording).toHaveBeenCalledWith('rec-1');
      });

      /**
       * Scenario: the engine runs the whole upload and answers with one outcome.
       *
       * Expected behaviour: the screen's branch is the one that outcome names,
       * whatever it is, and nothing else decides it.
       */
      it.each([
        [
          FfiUploadOutcome.Uploaded,
          { home: true, queued: false, error: false, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.PermissionBlocked,
          { home: false, queued: false, error: true, retry: false, fix: true },
        ],
        [
          FfiUploadOutcome.Rejected,
          { home: false, queued: false, error: true, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.Missing,
          { home: false, queued: false, error: true, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.AuthExpired,
          { home: true, queued: true, error: false, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.OtherAthlete,
          { home: true, queued: true, error: false, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.Network,
          { home: true, queued: true, error: false, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.Retriable,
          { home: true, queued: true, error: false, retry: false, fix: false },
        ],
        [
          FfiUploadOutcome.NotStarted,
          { home: true, queued: true, error: false, retry: false, fix: false },
        ],
      ])('follows the outcome the upload export answered (%s)', async (outcome, expected) => {
        mockUploadRecording.mockResolvedValue({ outcome, errorDetail: 'detail from the engine' });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockUploadRecording).toHaveBeenCalledTimes(1);
        expect(mockUploadRecording).toHaveBeenCalledWith('rec-1');
        expect((router.dismissTo as jest.Mock).mock.calls.length > 0).toBe(expected.home);
        expect((showNotice as jest.Mock).mock.calls.length > 0).toBe(expected.queued);
        expect(result.current.errorMessage !== null).toBe(expected.error);
        expect(result.current.canRetry).toBe(expected.retry);
        expect(result.current.showPermissionFix).toBe(expected.fix);
        expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(
          outcome === FfiUploadOutcome.Uploaded ? 1 : 0
        );
      });
    });

    it('clips laps to the saved GPS window and rebases their indices and clock', async () => {
      const sliced = {
        ...STREAMS,
        time: [25, 30, 40],
        distance: [50, 100, 200],
        heartrate: [NaN, 140, 160],
      };
      const lap = {
        index: 0,
        startTime: 0,
        endTime: 30,
        startIndex: 0,
        endIndex: 1,
        movingEndTime: 30,
        distance: 100,
        avgSpeed: 100 / 30,
        avgHeartrate: 70,
        avgPower: null,
        avgCadence: null,
      };
      mockSaveRecording.mockResolvedValue(ENTRY);
      const { result } = await renderHook(() =>
        useReviewSave(makeArgs({ canTrim: true, getTrimmedStreams: () => sliced, laps: [lap] }))
      );
      await act(async () => {
        await result.current.handleSave();
      });
      expect(mockWriteFit.mock.calls[0][0].laps).toEqual([
        expect.objectContaining({
          startTime: 0,
          endTime: 5,
          startIndex: 0,
          endIndex: 1,
        }),
      ]);
    });

    it('drops a lap the trim removes and keeps the next one on the saved window', async () => {
      const sliced = {
        ...STREAMS,
        time: [25, 35, 45],
        distance: [200, 300, 400],
        heartrate: [150, 0, 170],
      };
      const lap = (
        index: number,
        startTime: number,
        endTime: number,
        from: number,
        to: number
      ) => ({
        index,
        startTime,
        endTime,
        startIndex: from,
        endIndex: to,
        movingEndTime: endTime,
        distance: 999,
        avgSpeed: 999,
        avgHeartrate: 999,
        avgPower: null,
        avgCadence: null,
      });
      mockSaveRecording.mockResolvedValue(ENTRY);
      const { result } = await renderHook(() =>
        useReviewSave(
          makeArgs({
            canTrim: true,
            getTrimmedStreams: () => sliced,
            trimStartIndex: 2,
            laps: [lap(0, 0, 20, 0, 1), lap(1, 20, 50, 2, 4)],
          })
        )
      );
      await act(async () => {
        await result.current.handleSave();
      });
      expect(mockWriteFit.mock.calls[0][0].laps).toEqual([
        expect.objectContaining({
          index: 0,
          startTime: 0,
          endTime: 20,
          startIndex: 0,
          endIndex: 2,
        }),
      ]);
    });

    describe('the save haptic', () => {
      const successes = () => (haptics.success as jest.Mock).mock.calls.length;

      vaultIt(
        'plays one success once the library holds the ride, before it leaves the review',
        async () => {
          let successesAtLeave = -1;
          (router.dismissTo as jest.Mock).mockImplementationOnce(() => {
            successesAtLeave = successes();
          });
          mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

          const { result } = await renderHook(() => useReviewSave(makeArgs()));
          await act(() => result.current.handleSave());

          expect(successes()).toBe(1);
          expect(successesAtLeave).toBe(1);
        }
      );

      vaultIt('plays one success for a saved manual entry', async () => {
        useRecordingStore.setState({ status: 'recording', mode: 'manual' });
        mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });

        const { result } = await renderHook(() => useReviewSave(makeArgs({ isManual: true })));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).toHaveBeenCalledTimes(1);
        expect(successes()).toBe(1);
      });

      vaultIt('plays nothing when the library save fails', async () => {
        mockSaveRecording.mockResolvedValue(null);

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(successes()).toBe(0);
      });

      vaultIt('plays no second success when a failed upload is retried', async () => {
        mockUploadRecording.mockResolvedValue({
          outcome: FfiUploadOutcome.Rejected,
          errorDetail: 'x',
        });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).toHaveBeenCalledTimes(1);
        expect(successes()).toBe(1);
      });

      vaultIt('plays nothing for a ride the library already held', async () => {
        useRecordingStore.setState({ savedToLibrary: true });

        const { result } = await renderHook(() => useReviewSave(makeArgs()));
        await act(() => result.current.handleSave());

        expect(mockSaveRecording).not.toHaveBeenCalled();
        expect(successes()).toBe(0);
      });
    });
  });

  describe('manualEntrySavesFirst', () => {
    beforeAll(() => {
      useVariant('@/shared/ui/haptics', 1);
      useVariant('@/features/recording/lib/recordingFit', 1);
      useVariant('@/features/recording/lib/storage/recordingLibrary', 1);
      useVariant('@/features/recording/lib/storage/provisionalActivity', 1);
      useVariant('@/features/recording/lib/storage/recordingBackup', 1);
      useVariant('@/features/auth', 1);
      useVariant('@/features/recording/hooks/usePermissionUpgrade', 1);
      useVariant('@/shared/native/syncRefresh', 1);
      useVariant('@/features/recording/lib/shareRecordingFit', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the review screen's manual branch awaited the network and treated
     * the result as the save, so offline the entry existed nowhere: no row, no
     * provisional activity, and no retry on the banner.
     *
     * Expected behaviour: the manual branch saves the row first and posts second,
     * exactly as the recorded branch does, so the entry survives an offline save and
     * a relaunch, and a failed post leaves a retry.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
      useRecordingStore.getState().reset();
      useRecordingStore.getState().startRecording('VirtualRide', 'manual');
      jest.spyOn(global, 'setTimeout').mockImplementation(((cb: () => void) => {
        cb();
        return 0 as never;
      }) as never);
      (uploadRecordingNow as jest.Mock).mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
      useRecordingPreferences.setState({ autoUploadEnabled: true, autoUploadAsked: true });
      useUploadPermissionStore.setState({ hasWritePermission: true, recordingWithoutScope: false });
    });

    afterEach(() => jest.restoreAllMocks());

    describe('saving a manual entry', () => {
      it('writes the row and the provisional activity before it posts anything', async () => {
        const order: string[] = [];
        (saveRecording as jest.Mock).mockImplementation(async () => {
          order.push('save');
          return { id: 'rec-man-1', kind: 'manual' };
        });
        (writeProvisionalActivity as jest.Mock).mockImplementation(async () => {
          order.push('provisional');
          return 'local-manual';
        });
        (uploadRecordingNow as jest.Mock).mockImplementation(async () => {
          order.push('post');
          return { outcome: FfiUploadOutcome.Uploaded };
        });

        const { result } = await renderHook(() => useReviewSave(args()));
        await act(() => result.current.handleSave());

        expect(order).toEqual(['save', 'provisional', 'post']);
        expect(uploadRecordingNow).toHaveBeenCalledWith('rec-man-1');
        expect(saveRecording).toHaveBeenCalledWith(
          expect.objectContaining({
            manualEntry: expect.objectContaining({ name: 'Turbo session', elapsedSeconds: 2700 }),
            uploadStatus: 'pending',
          })
        );
      });

      it('leaves a held ride backup untouched when a manual entry saves', async () => {
        const { result } = await renderHook(() => useReviewSave(args()));
        await act(() => result.current.handleSave());
        expect(clearRecordingBackup).not.toHaveBeenCalled();
      });

      it('does not finish an old athlete’s save over a new recording', async () => {
        useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
        useRecordingStore.getState().startRecording('Yoga', 'manual');
        let finishSave!: (entry: { id: string; kind: string }) => void;
        (saveRecording as jest.Mock).mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishSave = resolve;
            })
        );
        const { result } = await renderHook(() => useReviewSave(args()));
        let pending!: Promise<void>;
        await act(async () => {
          pending = result.current.handleSave();
          useAuthStore.setState({ athleteId: 'i2', isAuthenticated: true });
          useRecordingStore.getState().reset();
          useRecordingStore.getState().startRecording('Ride', 'gps');
          finishSave({ id: 'old-manual', kind: 'manual' });
          await pending;
        });
        expect(useRecordingStore.getState().activityType).toBe('Ride');
        expect(writeProvisionalActivity).not.toHaveBeenCalled();
        expect(uploadRecordingNow).not.toHaveBeenCalled();
      });

      it('keeps the entry and offers it in place of a retry when the server refuses it', async () => {
        (uploadRecordingNow as jest.Mock).mockResolvedValue({
          outcome: FfiUploadOutcome.Rejected,
          errorDetail: 'server said no',
        });

        const { result } = await renderHook(() => useReviewSave(args()));
        await act(() => result.current.handleSave());

        expect(saveRecording).toHaveBeenCalled();
        expect(result.current.canRetry).toBe(false);
        expect(result.current.errorMessage).not.toBeNull();
        expect(result.current.errorDetail).toBe('server said no');
        expect(result.current.keptRecording).not.toBeNull();
      });

      it('leaves it to the queue when the post cannot reach the server', async () => {
        (uploadRecordingNow as jest.Mock).mockResolvedValue({
          outcome: FfiUploadOutcome.Network,
          errorDetail: 'offline',
        });

        const { result } = await renderHook(() => useReviewSave(args()));
        await act(() => result.current.handleSave());

        // The row is saved and the queue owns the retry, so the screen says so and
        // goes home rather than holding the athlete on a red banner.
        expect(saveRecording).toHaveBeenCalled();
        expect(result.current.errorMessage).toBeNull();
        expect(showNotice).toHaveBeenCalledWith(
          expect.objectContaining({ message: 'recording.savedQueued' })
        );
      });

      it('saves the row and posts nothing with auto-upload off', async () => {
        useRecordingPreferences.setState({ autoUploadEnabled: false, autoUploadAsked: true });

        const { result } = await renderHook(() => useReviewSave(args()));
        await act(() => result.current.handleSave());

        expect(saveRecording).toHaveBeenCalledWith(
          expect.objectContaining({ uploadStatus: 'localOnly' })
        );
        expect(uploadRecordingNow).not.toHaveBeenCalled();
      });

      it('saves the effort chosen after the session on the row', async () => {
        const { result } = await renderHook(() => useReviewSave({ ...args(), rpe: 7 }));
        await act(() => result.current.handleSave());

        expect(saveRecording).toHaveBeenCalledWith(expect.objectContaining({ rpe: 7 }));
      });

      vaultIt('saves no effort when none was chosen', async () => {
        const { result } = await renderHook(() => useReviewSave({ ...args(), rpe: null }));
        await act(() => result.current.handleSave());

        expect((saveRecording as jest.Mock).mock.calls[0][0].rpe).toBeUndefined();
      });
    });
  });
});

describe('reviewSaveHeldRide', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/features/recording/lib/recordingFit', 2);
    useVariant('@/features/recording/lib/storage/recordingLibrary', 2);
    useVariant('@/features/recording/lib/storage/provisionalActivity', 2);
    useVariant('@/features/recording/lib/storage/recordingBackup', 2);
    useVariant('@/features/auth', 0);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 2);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('@/features/recording/lib/shareRecordingFit', 1);
    useVariant('expo-file-system/legacy', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a stopped ride reaches the library, and a sign-out lands before the
   * review screen lets go of it: the confirmed 401 of its own upload, an
   * explicit sign-out inside the queued toast, or one while the library write is
   * still in flight. Or the process dies between the library write and the
   * backup delete, the library cannot be read, another athlete signs in before
   * the write lands, or the athlete leaves a review whose upload failed or whose
   * write is still in flight.
   *
   * Expected behaviour: the ride is saved once, stamped with its own athlete. The
   * sign-out holds nothing, the next launch or sign-in opens no review of it, no
   * second library entry is written, and nothing is left stopped to return to.
   */

  /** A library row as `saveRecording` writes it: stamped with the ride's athlete. */

  /** A ride stopped the way the stop handler leaves it: in the store and in the backup. */

  /** What the next sign-in does for the athlete, then a Save on the review it opens. */

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockFiles.clear();
    mockLibraryRows.length = 0;
    mockLibraryUnreadable = false;
    useRecordingStore.getState().reset();
    signIn('athlete-a');
    mockSaveRecording.mockImplementation(async (params: { startTime: number; athleteId: string }) =>
      libraryRow(params.startTime, 'fit', params.athleteId)
    );
    useRecordingPreferences.setState({ autoUploadEnabled: true, autoUploadAsked: true });
    useUploadPermissionStore.setState({ hasWritePermission: null, recordingWithoutScope: false });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('does not hold or save again a ride whose upload met a rejected credential', async () => {
    await stopRide('athlete-a');
    mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.AuthExpired });
    const review = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => review.result.current.handleSave());
    expect(await loadRecordingBackup()).toBeNull();

    // The same 401 parks the sync service, whose expiry signs the athlete out
    // while the toast is still on screen.
    await holdRecordingOnSignOut('athlete-a');
    signOut();
    await review.unmount();

    expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
    expect(await loadRecordingBackup()).toBeNull();
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['network', FfiUploadOutcome.Network],
    ['retriable', FfiUploadOutcome.Retriable],
  ] as const)(
    'does not hold a saved ride on an explicit sign-out inside the %s toast',
    async (_name, outcome) => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome });
      const review = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => review.result.current.handleSave());
      expect(showNotice).toHaveBeenCalled();

      await holdRecordingOnSignOut('athlete-a');
      signOut();
      await review.unmount();
      expect(useRecordingStore.getState().status).toBe('idle');

      expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    }
  );

  it('does not hold a ride saved on the device alone when the athlete signs out in the toast', async () => {
    useRecordingPreferences.setState({ autoUploadEnabled: false, autoUploadAsked: true });
    await stopRide('athlete-a');
    const review = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => review.result.current.handleSave());
    expect(showNotice).toHaveBeenCalled();

    await holdRecordingOnSignOut('athlete-a');
    signOut();
    await review.unmount();

    expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
  });

  it('does not reopen a ride whose library write finished after the sign-out held it', async () => {
    await stopRide('athlete-a');
    mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
    let finishSave!: (entry: unknown) => void;
    mockSaveRecording.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        })
    );
    const review = await renderHook(() => useReviewSave(reviewArgs));
    let saving!: Promise<void>;
    await act(() => {
      saving = review.result.current.handleSave();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(finishSave).toBeDefined();

    await holdRecordingOnSignOut('athlete-a');
    signOut();
    await act(async () => {
      finishSave(libraryRow(START));
      await saving;
    });
    await review.unmount();

    signIn('athlete-a');
    expect(await loadRecordingBackup()).toBeNull();
    expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
  });

  it('does not hand a saved ride to its athlete again after another athlete signs in', async () => {
    await stopRide('athlete-a');
    mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Network });
    const review = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => review.result.current.handleSave());
    await review.unmount();

    // Signed in as another athlete while the saved ride still sits in the store.
    signIn('athlete-b');
    expect(await resumeHeldRecordingForAthlete('athlete-b')).toBeNull();
    expect(useRecordingStore.getState().status).toBe('idle');
    signOut();

    expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
  });

  it('still holds a stopped ride that never reached the library', async () => {
    await stopRide('athlete-a');
    mockSaveRecording.mockResolvedValue(null);
    const review = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => review.result.current.handleSave());
    expect(review.result.current.canRetry).toBe(true);

    await holdRecordingOnSignOut('athlete-a');
    signOut();
    await review.unmount();

    signIn('athlete-a');
    expect(await loadRecordingBackup()).toEqual(
      expect.objectContaining({ athleteId: 'athlete-a', status: 'stopped', startTime: START })
    );
    expect(await resumeHeldRecordingForAthlete('athlete-a')).toBe('/recording/review');
  });

  it('does not save from a second review of a ride the library already holds', async () => {
    await stopRide('athlete-a');
    mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Network });
    const first = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => first.result.current.handleSave());

    const second = await renderHook(() => useReviewSave(reviewArgs));
    await act(() => second.result.current.handleSave());
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
  });

  it('reopens nothing when the held ride stayed in memory and its save finished after', async () => {
    await stopRide('athlete-a');
    mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
    let finishSave!: (entry: unknown) => void;
    mockSaveRecording.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        })
    );
    const review = await renderHook(() => useReviewSave(reviewArgs));
    let saving!: Promise<void>;
    await act(() => {
      saving = review.result.current.handleSave();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const FileSystem = jest.requireMock('expo-file-system/legacy');
    FileSystem.writeAsStringAsync.mockRejectedValueOnce(new Error('disk full'));
    await holdRecordingOnSignOut('athlete-a');
    expect(useRecordingStore.getState().status).toBe('stopped');
    signOut();
    await act(async () => {
      finishSave(libraryRow(START));
      await saving;
    });
    await review.unmount();

    expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
    expect(useRecordingStore.getState().status).toBe('idle');
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
  });

  describe('a backup that outlived the library save of its ride', () => {
    /** The process died after the library write and before the backup delete. */
    async function killAfterLibraryWrite(rowStart = START, kind: 'fit' | 'manual' = 'fit') {
      await stopRide('athlete-a');
      libraryRow(rowStart, kind);
      useRecordingStore.getState().reset();
    }

    beforeEach(() => {
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('is not offered at launch, and the backup goes', async () => {
      await killAfterLibraryWrite();
      await promptInterruptedRecording();
      expect(Alert.alert).not.toHaveBeenCalled();
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('is not reopened by the sign-in resume', async () => {
      await killAfterLibraryWrite();
      signOut();
      expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
      expect(await loadRecordingBackup()).toBeNull();
      expect(mockSaveRecording).not.toHaveBeenCalled();
    });

    it('is not restored by the prompt Resume', async () => {
      await killAfterLibraryWrite();
      expect(await resumeRecordingBackup()).toBeNull();
      expect(useRecordingStore.getState().status).toBe('idle');
    });

    it('is found when the save trimmed the start of the ride', async () => {
      await killAfterLibraryWrite(START + 1000);
      expect(await resumeRecordingBackup()).toBeNull();
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('is offered at launch and kept while the library cannot be read', async () => {
      await killAfterLibraryWrite();
      mockLibraryUnreadable = true;
      await promptInterruptedRecording();
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect(await loadRecordingBackup()).not.toBeNull();
    });

    it('is settled as saved, not written again, when Save finds the library holds it', async () => {
      await killAfterLibraryWrite();
      mockLibraryUnreadable = true;
      expect(await resumeRecordingBackup()).toBe('/recording/review');
      mockLibraryUnreadable = false;

      const review = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => review.result.current.handleSave());

      expect(mockSaveRecording).not.toHaveBeenCalled();
      expect(mockLibraryRows).toHaveLength(1);
      expect(await loadRecordingBackup()).toBeNull();
      expect(showNotice).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'recording.savedLocally' })
      );
    });

    it('is saved when the library still cannot be read at Save', async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
      mockLibraryUnreadable = true;
      const review = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => review.result.current.handleSave());
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    });

    it('is still offered when the library holds only an earlier ride or a manual entry', async () => {
      await killAfterLibraryWrite(START - 3_600_000);
      libraryRow(START + 1000, 'manual');
      await promptInterruptedRecording();
      expect(Alert.alert).toHaveBeenCalledTimes(1);
      expect(await resumeRecordingBackup()).toBe('/recording/review');
    });
  });

  vaultIt(
    "does not reopen a saved ride held in memory through another athlete's sign-in",
    async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
      let finishSave!: (entry: unknown) => void;
      mockSaveRecording.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSave = resolve;
          })
      );
      const review = await renderHook(() => useReviewSave(reviewArgs));
      let saving!: Promise<void>;
      await act(() => {
        saving = review.result.current.handleSave();
      });
      await act(async () => {
        await Promise.resolve();
      });

      const FileSystem = jest.requireMock('expo-file-system/legacy');
      FileSystem.writeAsStringAsync.mockRejectedValueOnce(new Error('disk full'));
      await holdRecordingOnSignOut('athlete-a');
      signOut();
      signIn('athlete-b');
      FileSystem.writeAsStringAsync.mockRejectedValueOnce(new Error('disk full'));
      expect(await resumeHeldRecordingForAthlete('athlete-b')).toBeNull();
      expect(useRecordingStore.getState().status).toBe('idle');

      await act(async () => {
        finishSave(libraryRow(START));
        await saving;
      });
      await review.unmount();
      signOut();

      expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    }
  );

  describe('a review left after its upload failed', () => {
    it.each([
      ['rejected', FfiUploadOutcome.Rejected],
      ['missing', FfiUploadOutcome.Missing],
      ['permissionBlocked', FfiUploadOutcome.PermissionBlocked],
    ] as const)(
      'leaves nothing to return to once the athlete goes back after %s',
      async (_name, outcome) => {
        await stopRide('athlete-a');
        mockUploadRecording.mockResolvedValue({ outcome });
        const review = await renderHook(() => useReviewSave(reviewArgs));
        await act(() => review.result.current.handleSave());
        expect(review.result.current.errorMessage).not.toBeNull();

        await review.unmount();
        expect(sessionReturnRoute(useRecordingStore.getState())).toBeNull();
        expect(useRecordingStore.getState().status).toBe('idle');
      }
    );

    it('still retries the upload from the same review', async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockRejectedValueOnce(new Error('socket closed'));
      const review = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => review.result.current.handleSave());
      expect(review.result.current.canRetry).toBe(true);

      mockUploadRecording.mockResolvedValueOnce({ outcome: FfiUploadOutcome.Uploaded });
      await act(() => review.result.current.handleSave());
      expect(mockUploadRecording).toHaveBeenCalledTimes(2);
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
      expect(router.dismissTo).toHaveBeenCalledWith('/');
    });

    it('settles a second review of it instead of offering a Save that does nothing', async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Rejected });
      const first = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => first.result.current.handleSave());

      const second = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => second.result.current.handleSave());
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
      expect(showNotice).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'recording.savedLocally' })
      );
      expect(useRecordingStore.getState().status).toBe('idle');
      expect(router.dismissTo).toHaveBeenCalledWith('/');
    });
  });

  it('stamps a ride whose save finishes after another athlete signs in with its own library', async () => {
    await stopRide('athlete-a');
    mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
    let finishSave!: (entry: unknown) => void;
    mockSaveRecording.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        })
    );
    const review = await renderHook(() => useReviewSave(reviewArgs));
    let saving!: Promise<void>;
    await act(() => {
      saving = review.result.current.handleSave();
    });
    await act(async () => {
      await Promise.resolve();
    });

    await holdRecordingOnSignOut('athlete-a');
    signOut();
    signIn('athlete-b');
    await act(async () => {
      finishSave(libraryRow(START, 'fit', 'athlete-a'));
      await saving;
    });
    await review.unmount();

    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    expect(mockSaveRecording).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: 'athlete-a' })
    );
    expect(mockUploadRecording).not.toHaveBeenCalled();
  });

  describe('a saved ride while the library cannot be read', () => {
    it('writes no backup when its athlete signs out with the review still open', async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Rejected });
      const review = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => review.result.current.handleSave());
      expect(await loadRecordingBackup()).toBeNull();

      mockLibraryUnreadable = true;
      await holdRecordingOnSignOut('athlete-a');
      expect(await loadRecordingBackup()).toBeNull();
      signOut();
      await review.unmount();

      expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    });

    it('writes no backup when another athlete signs in while it sits in the store', async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Rejected });
      const review = await renderHook(() => useReviewSave(reviewArgs));
      await act(() => review.result.current.handleSave());
      expect(useRecordingStore.getState()).toEqual(
        expect.objectContaining({ status: 'stopped', savedToLibrary: true })
      );

      mockLibraryUnreadable = true;
      signIn('athlete-b');
      expect(await resumeHeldRecordingForAthlete('athlete-b')).toBeNull();
      expect(useRecordingStore.getState().status).toBe('idle');
      expect(await loadRecordingBackup()).toBeNull();
      await review.unmount();
      signOut();

      expect(await signInAndSaveAnyReview('athlete-a')).toBeNull();
      expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    });
  });

  describe('a review left while its library write is in flight', () => {
    async function leaveReviewMidSave(outcome: FfiUploadOutcome) {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome });
      let finishSave!: (entry: unknown) => void;
      mockSaveRecording.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSave = resolve;
          })
      );
      const review = await renderHook(() => useReviewSave(reviewArgs));
      let saving!: Promise<void>;
      await act(() => {
        saving = review.result.current.handleSave();
      });
      await act(async () => {
        await Promise.resolve();
      });
      await review.unmount();
      expect(useRecordingStore.getState().status).toBe('stopped');
      await act(async () => {
        finishSave(libraryRow(START));
        await saving;
      });
    }

    it.each([
      ['rejected', FfiUploadOutcome.Rejected],
      ['missing', FfiUploadOutcome.Missing],
      ['permissionBlocked', FfiUploadOutcome.PermissionBlocked],
    ] as const)(
      'leaves nothing to return to once the save finishes and the upload is %s',
      async (_name, outcome) => {
        await leaveReviewMidSave(outcome);
        expect(useRecordingStore.getState().status).toBe('idle');
        expect(sessionReturnRoute(useRecordingStore.getState())).toBeNull();
        expect(await loadRecordingBackup()).toBeNull();
        expect(mockSaveRecording).toHaveBeenCalledTimes(1);
      }
    );

    it('still makes the upload the save started', async () => {
      await leaveReviewMidSave(FfiUploadOutcome.Rejected);
      expect(mockUploadRecording).toHaveBeenCalledTimes(1);
      expect(mockUploadRecording).toHaveBeenCalledWith('rec-1');
    });

    it('leaves another ride started meanwhile alone', async () => {
      await stopRide('athlete-a');
      mockUploadRecording.mockResolvedValue({ outcome: FfiUploadOutcome.Rejected });
      let finishSave!: (entry: unknown) => void;
      mockSaveRecording.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSave = resolve;
          })
      );
      const review = await renderHook(() => useReviewSave(reviewArgs));
      let saving!: Promise<void>;
      await act(() => {
        saving = review.result.current.handleSave();
      });
      await act(async () => {
        await Promise.resolve();
      });
      await review.unmount();
      useRecordingStore.setState({
        status: 'stopped',
        athleteId: 'athlete-a',
        mode: 'gps',
        startTime: START + 60_000,
        savedToLibrary: true,
      });
      await act(async () => {
        finishSave(libraryRow(START));
        await saving;
      });
      expect(useRecordingStore.getState()).toEqual(
        expect.objectContaining({ status: 'stopped', startTime: START + 60_000 })
      );
    });
  });
});
