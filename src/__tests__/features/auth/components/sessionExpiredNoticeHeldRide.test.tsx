/**
 * Scenario: a forced sign-out holds a ride for the library that recorded it,
 * and the login screen says what was kept.
 *
 * Expected behaviour: the notice names the held ride and says it opens on the
 * next sign-in, and says nothing about a ride when none is held for the
 * outgoing athlete.
 */

import { renderHook, waitFor } from '@testing-library/react-native';

import { useSessionExpiryNotice } from '@/features/auth/hooks/useSessionExpiryNotice';
import { saveRecordingBackup } from '@/features/recording/lib/storage/recordingBackup';
import { useAuthStore } from '@/shared/app/AuthStore';
import type { RecordingBackup } from '@/features/recording/types';

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: '/mock/docs/',
  getInfoAsync: jest.fn(async (path: string) => ({ exists: mockFiles.has(path) })),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    mockFiles.set(to, mockFiles.get(from)!);
    mockFiles.delete(from);
  }),
  writeAsStringAsync: jest.fn(async (path: string, data: string) => {
    mockFiles.set(path, data);
  }),
  readAsStringAsync: jest.fn(async (path: string) => mockFiles.get(path)),
  deleteAsync: jest.fn(async (path: string) => {
    mockFiles.delete(path);
  }),
}));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('@/features/auth/lib/storedActivityCount', () => ({
  readLibraryOnDevice: jest.fn(async () => ({
    demo: false,
    libraryId: 'library-1',
    storedActivityCount: 0,
  })),
}));
jest.mock('@/features/recording', () =>
  require('@/__tests__/__shared__/recordingBarrelStub').withRecordingOverrides({
    ownLibraryId: () => 'library-1',
  })
);
jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  holdsRecordingStartingIn: jest.fn(() => false),
  holdRecordingsOfOtherAthletes: jest.fn(async () => undefined),
}));

const START = 1_700_000_000_000;

function backup(overrides: Partial<RecordingBackup> = {}): RecordingBackup {
  return {
    athleteId: 'library-1',
    activityType: 'Ride',
    mode: 'gps',
    status: 'stopped',
    sessionId: START,
    startTime: START,
    stopTime: START + 60_000,
    pausedDuration: 0,
    pauseIntervals: [],
    streams: {
      time: [0],
      latlng: [[45, 10]],
      altitude: [100],
      heartrate: [0],
      power: [0],
      cadence: [0],
      speed: [0],
      distance: [0],
    },
    laps: [],
    pairedEventId: null,
    savedAt: START + 60_000,
    ...overrides,
  };
}

beforeEach(() => {
  mockFiles.clear();
  useAuthStore.setState({ athleteId: null, isAuthenticated: false, sessionExpired: null });
});

describe('the notice source', () => {
  it('reads the held ride of the library the session ended in', async () => {
    await saveRecordingBackup(backup());
    useAuthStore.setState({ sessionExpired: 'signed_out', expiredAthleteId: 'i1' });
    const { result } = await renderHook(() => useSessionExpiryNotice());
    await waitFor(() => expect(result.current[0]).not.toBeNull());
    expect(result.current[0]).toEqual({
      reason: 'signed_out',
      athleteId: 'i1',
      heldRideStart: START,
    });
  });

  it('holds no ride for a backup of a live ride or of another library', async () => {
    await saveRecordingBackup(backup({ status: 'paused', stopTime: null }));
    await saveRecordingBackup(backup({ athleteId: 'library-2' }));
    useAuthStore.setState({ sessionExpired: 'signed_out', expiredAthleteId: 'i1' });
    const { result } = await renderHook(() => useSessionExpiryNotice());
    await waitFor(() => expect(result.current[0]).not.toBeNull());
    expect(result.current[0]?.heldRideStart).toBeNull();
  });
});
