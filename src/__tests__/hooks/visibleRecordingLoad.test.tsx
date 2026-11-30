/**
 * Scenario: a recording's detail opens from a notification tap before the
 * root layout has opened the engine, so its first read throws.
 *
 * Expected behaviour: the load stays under way with no error while the engine
 * is closed, and the recording is read the moment it opens.
 */

import { act, renderHook } from '@testing-library/react-native';

import { useVisibleRecording } from '@/features/recording/hooks/useRecordingLibrary';
import { getVisibleRecording } from '@/features/recording/lib/storage/recordingLibrary';
import { useEngineStatus } from '@/features/routes/stores/EngineStatusStore';
import { getEngine } from '@/shared/native/engine';
import type { RecordingLibraryEntry } from '@/types';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: (effect: () => void) => require('react').useEffect(() => effect(), [effect]),
}));

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('@/features/recording/lib/upload/intervalsUploads', () => ({
  uploadRecordingNow: jest.fn(),
}));

jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  listVisibleRecordings: jest.fn(),
  getVisibleRecording: jest.fn(),
  deleteRecording: jest.fn(async () => {}),
  onRecordingsChanged: jest.fn(() => () => {}),
  recordingFitExists: jest.fn(async () => true),
}));

jest.mock('@/features/recording/lib/storage/recordingTrack', () => ({
  readRecordingTrack: jest.fn(async () => [[8.5, 47.4]]),
}));

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

const mockGet = getVisibleRecording as jest.Mock;
const mockGetEngine = getEngine as jest.Mock;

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
