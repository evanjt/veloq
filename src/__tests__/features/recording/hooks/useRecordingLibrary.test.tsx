import { act, renderHook } from '@testing-library/react-native';
import {
  useRecordingLibrary,
  useVisibleRecording,
} from '@/features/recording/hooks/useRecordingLibrary';
import {
  listVisibleRecordings,
  getVisibleRecording,
  onRecordingsChanged,
} from '@/features/recording/lib/storage/recordingLibrary';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { getEngine } from '@/shared/native/engine';
import type { RecordingLibraryEntry } from '@/types';
import { FfiUploadOutcome } from 'veloqrs';
import { uploadRecordingNow } from '@/features/recording/lib/upload/intervalsUploads';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useFocusEffect: (effect: () => void) => require('react').useEffect(() => effect(), [effect]),
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useFocusEffect: jest.fn(),
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/features/recording/lib/upload/intervalsUploads', () => ({
  uploadRecordingNow: jest.fn(),
}));

jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  listVisibleRecordings: jest.fn(),
  getVisibleRecording: jest.fn(),
  deleteRecording: jest.fn(async () => {}),
  onRecordingsChanged: jest.fn(() => () => {}),
  recordingFitExists: jest.fn(async () => true),
  holdRecordingsOfOtherAthletes: jest.fn(async () => {}),
}));

jest.mock('@/shared/native/useEngineReady', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useEngineReady',
    [
      () => jest.requireActual('@/shared/native/useEngineReady'),
      () => ({
        useEngineReady: jest.fn(() => true),
        useEngineOpening: jest.fn(() => false),
      }),
    ],
    1
  )
);

jest.mock('@/shared/debug/debug', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/debug',
    [
      () => jest.requireActual('@/shared/debug/debug'),
      () => ({
        debug: { create: () => ({ log: () => {}, warn: () => {}, error: () => {} }) },
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/lib/storage/recordingTrack', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingTrack',
    [
      () => jest.requireActual('@/features/recording/lib/storage/recordingTrack'),
      () => ({
        readRecordingTrack: jest.fn(async () => [[8.5, 47.4]]),
      }),
    ],
    1
  )
);

const mockList = listVisibleRecordings as jest.Mock;

const mockGetEngine = getEngine as jest.Mock;

const OPEN = { id: 'open-handle' };

const HILL_REPEATS: RecordingLibraryEntry = {
  id: 'rec-hill',
  kind: 'fit',
  fitPath: 'file:///recordings/rec-hill.fit',
  activityType: 'Ride',
  name: 'Hill repeats',
  startTime: Date.parse('2026-08-02T05:00:00Z'),
  durationSeconds: 2400,
  distanceMeters: 16_000,
  createdAt: Date.parse('2026-08-02T06:00:00Z'),
  uploadStatus: 'localOnly',
  retryCount: 0,
};

const A = 'i100';

const B = 'i200';

const mockGetVisibleRecording = getVisibleRecording as jest.Mock;

const mockUploadNow = uploadRecordingNow as jest.Mock;

function ride(athleteId: string): RecordingLibraryEntry {
  return {
    id: `rec-${athleteId}`,
    kind: 'fit',
    fitPath: `file:///recordings/rec-${athleteId}.fit`,
    activityType: 'Ride',
    name: 'Morning Ride',
    startTime: Date.parse('2026-09-30T06:30:00Z'),
    durationSeconds: 3600,
    distanceMeters: 28_400,
    createdAt: Date.parse('2026-09-30T07:30:00Z'),
    uploadStatus: 'localOnly',
    retryCount: 0,
    athleteId,
  };
}

async function pressUpload(entry: RecordingLibraryEntry) {
  mockGetVisibleRecording.mockResolvedValue(entry);
  const { result } = await renderHook(() => useRecordingLibrary());
  let outcome: Awaited<ReturnType<typeof result.current.uploadNow>> = null;
  await act(async () => {
    outcome = await result.current.uploadNow(entry.id);
  });
  return outcome;
}

const mockGet = getVisibleRecording as jest.Mock;

afterAll(settleVariants);

describe('recordingLibraryLoad', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/debug/debug', 0);
    useVariant('@/features/recording/lib/storage/recordingTrack', 0);
  });

  /**
   * Scenario: My Recordings opens from a notification tap, so its first read can
   * reach the engine before the root layout has opened it, or reach an engine
   * whose read throws.
   *
   * Expected behaviour: every load ends loaded, empty or failed. A read that
   * throws ends the load with the error kept for the screen to show beside a
   * Retry. An engine not open yet is a load still under way, and the list is
   * read the moment it opens.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    useEngineStatus.setState({ initFailed: false, readyNonce: 0 });
    mockGetEngine.mockReturnValue(OPEN);
  });

  describe('loading My Recordings', () => {
    it('ends the load with the error kept when the list read throws', async () => {
      const failure = { tag: 'Database', message: 'disk I/O error' };
      mockList.mockRejectedValue(failure);

      const { result } = renderHook(() => useRecordingLibrary());
      await act(async () => {});

      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBe(failure);
      expect(result.current.entries).toEqual([]);
    });

    it('clears the error when a retry reads the list', async () => {
      mockList.mockRejectedValueOnce(new Error('busy')).mockResolvedValue([HILL_REPEATS]);

      const { result } = renderHook(() => useRecordingLibrary());
      await act(async () => {});
      expect(result.current.error).toBeTruthy();

      await act(async () => {
        await result.current.refresh();
      });

      expect(result.current.error).toBeNull();
      expect(result.current.entries.map((e) => e.id)).toEqual(['rec-hill']);
    });

    it('keeps loading while the engine is not open, then reads the list when it opens', async () => {
      mockGetEngine.mockReturnValue(null);
      mockList.mockRejectedValue(new Error('Engine not initialised'));

      const { result } = renderHook(() => useRecordingLibrary());
      await act(async () => {});
      expect(result.current.isLoading).toBe(true);
      expect(result.current.error).toBeNull();

      mockGetEngine.mockReturnValue(OPEN);
      mockList.mockResolvedValue([HILL_REPEATS]);
      await act(async () => {
        useEngineStatus.getState().markEngineReady();
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.entries.map((e) => e.id)).toEqual(['rec-hill']);
    });

    it('reads the list again when the engine closes and opens again', async () => {
      mockList.mockResolvedValue([]);
      const { result } = renderHook(() => useRecordingLibrary());
      await act(async () => {});
      expect(mockList).toHaveBeenCalledTimes(1);

      mockGetEngine.mockReturnValue(null);
      await act(async () => {
        useEngineStatus.getState().markEngineReady();
      });
      mockGetEngine.mockReturnValue(OPEN);
      mockList.mockResolvedValue([HILL_REPEATS]);
      await act(async () => {
        useEngineStatus.getState().markEngineReady();
      });

      expect(mockList).toHaveBeenCalledTimes(2);
      expect(result.current.entries.map((e) => e.id)).toEqual(['rec-hill']);
    });

    it('ends the load as failed when the engine failed to open', async () => {
      mockGetEngine.mockReturnValue(null);
      useEngineStatus.setState({ initFailed: true });
      const failure = { tag: 'NotInitialized' };
      mockList.mockRejectedValue(failure);

      const { result } = renderHook(() => useRecordingLibrary());
      await act(async () => {});

      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBe(failure);
    });
  });
});

describe('recordingLibraryUploadOwner', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/useEngineReady', 1);
    useVariant('@/shared/debug/debug', 1);
    useVariant('@/features/recording/lib/storage/recordingTrack', 0);
  });

  /**
   * Scenario: athlete A's ride is stamped A and held `localOnly` in the library.
   * Athlete B signs in on the same phone, opens My Recordings and taps Upload on
   * it.
   *
   * Expected behaviour: the screen offers only what the visible read returns, and
   * a ride it offers goes to the engine's one upload export by id. The engine
   * checks the owner and requeues a parked ride itself, so the hook takes no
   * verdict of its own: it answers what the engine said.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockUploadNow.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
  });

  describe('Upload in My Recordings', () => {
    it('hands the ride to the one upload export by id and answers its result', async () => {
      const outcome = await pressUpload(ride(B));

      expect(mockUploadNow).toHaveBeenCalledTimes(1);
      expect(mockUploadNow).toHaveBeenCalledWith(`rec-${B}`);
      expect(outcome).toEqual({ outcome: FfiUploadOutcome.Uploaded });
    });

    it("answers the engine refusing another athlete's ride as the engine gave it", async () => {
      mockUploadNow.mockResolvedValue({ outcome: FfiUploadOutcome.OtherAthlete });

      const outcome = await pressUpload(ride(A));

      expect(mockUploadNow).toHaveBeenCalledWith(`rec-${A}`);
      expect(outcome).toEqual({ outcome: FfiUploadOutcome.OtherAthlete });
    });

    it.each(['uploaded', 'uploading'] as const)(
      'answers the engine not starting a ride now %s',
      async (status) => {
        mockUploadNow.mockResolvedValue({ outcome: FfiUploadOutcome.NotStarted });

        const outcome = await pressUpload({ ...ride(B), uploadStatus: status });

        expect(mockUploadNow).toHaveBeenCalledWith(`rec-${B}`);
        expect(outcome).toEqual({ outcome: FfiUploadOutcome.NotStarted });
      }
    );

    it('clears the uploading mark and refreshes the list when the export throws', async () => {
      mockUploadNow.mockRejectedValue(new Error('engine closed'));
      mockGetVisibleRecording.mockResolvedValue(ride(B));
      const { result } = await renderHook(() => useRecordingLibrary());
      jest.mocked(listVisibleRecordings).mockClear();

      await act(async () => {
        await expect(result.current.uploadNow(`rec-${B}`)).rejects.toThrow('engine closed');
      });

      expect(result.current.uploadingId).toBeNull();
      expect(listVisibleRecordings).toHaveBeenCalledTimes(1);
    });
  });

  describe('the list in My Recordings', () => {
    it("is the visible read, so another athlete's held ride never reaches the screen", async () => {
      jest.mocked(listVisibleRecordings).mockResolvedValue([ride(B)]);
      const { result } = await renderHook(() => useRecordingLibrary());
      await act(async () => {
        await result.current.refresh();
      });

      expect(result.current.entries.map((e) => e.id)).toEqual([`rec-${B}`]);
      expect(listVisibleRecordings).toHaveBeenCalled();
    });

    it("does not upload a ride the visible read does not return (another athlete's)", async () => {
      mockGetVisibleRecording.mockResolvedValue(null);
      const { result } = await renderHook(() => useRecordingLibrary());
      let outcome: Awaited<ReturnType<typeof result.current.uploadNow>> = null;
      await act(async () => {
        outcome = await result.current.uploadNow(`rec-${A}`);
      });

      expect(outcome).toBeNull();
      expect(mockUploadNow).not.toHaveBeenCalled();
    });
    it('reads the list again when the engine moves a recording, and stops on unmount', async () => {
      jest.mocked(listVisibleRecordings).mockResolvedValue([ride(B)]);
      const off = jest.fn();
      jest.mocked(onRecordingsChanged).mockReturnValue(off);
      const { result, unmount } = await renderHook(() => useRecordingLibrary());
      await act(async () => {});
      expect(listVisibleRecordings).not.toHaveBeenCalled();

      const changed = jest.mocked(onRecordingsChanged).mock.calls[0]![0];
      await act(async () => {
        changed();
      });

      expect(listVisibleRecordings).toHaveBeenCalledTimes(1);
      expect(result.current.entries.map((e) => e.id)).toEqual([`rec-${B}`]);
      await unmount();
      expect(off).toHaveBeenCalled();
    });
  });
});

describe('visibleRecordingLoad', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/debug/debug', 0);
    useVariant('@/features/recording/lib/storage/recordingTrack', 1);
  });

  /**
   * Scenario: a recording's detail opens from a notification tap before the
   * root layout has opened the engine, so its first read throws.
   *
   * Expected behaviour: the load stays under way with no error while the engine
   * is closed, and the recording is read the moment it opens.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    useEngineStatus.setState({ initFailed: false, readyNonce: 0 });
  });

  describe('loading one recording', () => {
    it('keeps loading while the engine is closed, then reads the recording when it opens', async () => {
      mockGetEngine.mockReturnValue(null);
      mockGet.mockRejectedValue(new Error('Engine not initialised'));

      const { result } = renderHook(() => useVisibleRecording('rec-hill'));
      await act(async () => {});
      expect(result.current.isLoading).toBe(true);
      expect(result.current.error).toBeNull();

      mockGetEngine.mockReturnValue({ id: 'open-handle' });
      mockGet.mockResolvedValue(HILL_REPEATS);
      await act(async () => {
        useEngineStatus.getState().markEngineReady();
      });

      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.entry?.id).toBe('rec-hill');
      expect(result.current.coordinates).toEqual([[8.5, 47.4]]);
    });

    it('ends the load as failed when the engine failed to open', async () => {
      mockGetEngine.mockReturnValue(null);
      useEngineStatus.setState({ initFailed: true });
      const failure = { tag: 'NotInitialized' };
      mockGet.mockRejectedValue(failure);

      const { result } = renderHook(() => useVisibleRecording('rec-hill'));
      await act(async () => {});

      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBe(failure);
    });
  });
});
