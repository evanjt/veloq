/**
 * Scenario: a library filled from files has no account, so no athlete id.
 * Expected behaviour: it records, and the ride, its backup and its strength
 * save are owned by the library's own id.
 */

import { renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useAuthStore } from '@/shared/app/AuthStore';
import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { useCanRecord } from '@/features/recording/hooks/useCanRecord';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import {
  getInterruptedOffer,
  promptInterruptedRecording,
} from '@/features/recording/lib/interruptedRecording';
import { initialiseI18n } from '@/i18n';

const mockLoadBackup = jest.fn();

jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
  loadRecordingBackup: () => mockLoadBackup(),
}));
jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  ...jest.requireActual('@/features/recording/lib/storage/recordingLibrary'),
  holdsRecordedActivity: () => false,
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

const mockSettings = new Map<string, string>();
let mockEngineReady = true;

jest.mock('veloqrs', () =>
  require('../../../__shared__/veloqrsStub').withOverrides(
    require('../../../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => mockEngineReady,
  getEngine: () => ({ getSetting: (key: string) => mockSettings.get(key) }),
}));

describe('a files library records under its library id', () => {
  beforeEach(() => {
    mockSettings.clear();
    mockSettings.set('__library_id', 'lib-9');
    mockEngineReady = true;
    useAuthStore.setState({ authMethod: 'files', athleteId: null, isAuthenticated: true });
  });

  it('can record', async () => {
    const { result } = await renderHook(() => useCanRecord());
    expect(result.current).toEqual({ canRecord: true, reason: 'ok' });
  });

  it('is owned by the library id', () => {
    expect(recordingOwnerId()).toBe('lib-9');
  });

  it('stamps a started ride with the library id', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps', undefined);
    expect(useRecordingStore.getState().athleteId).toBe('lib-9');
    useRecordingStore.getState().reset();
  });

  it('names nobody before the library is open', () => {
    mockEngineReady = false;
    expect(recordingOwnerId()).toBeNull();
  });

  it('keeps the library id when an account signs in, so a backup is the same file', () => {
    const before = recordingOwnerId();
    useAuthStore.setState({ authMethod: 'oauth', athleteId: 'i7' });
    expect(recordingOwnerId()).toBe('lib-9');
    expect(recordingOwnerId()).toBe(before);
  });
});

describe('an interrupted ride of a files library is offered back', () => {
  const START = Date.UTC(2026, 8, 30, 6, 15, 0);
  const backupFor = (athleteId: string) => ({
    athleteId,
    activityType: 'Ride',
    mode: 'gps',
    status: 'recording',
    startTime: START,
    stopTime: null,
    pausedDuration: 0,
    pauseIntervals: [],
    streams: {},
    laps: [],
    pairedEventId: null,
    savedAt: START + 3_600_000,
  });

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockSettings.set('__library_id', 'lib-9');
    mockEngineReady = true;
    useRecordingStore.getState().reset();
    useAuthStore.setState({ authMethod: 'files', athleteId: null, isAuthenticated: true });
  });

  it('offers a ride backed up under the library id', async () => {
    mockLoadBackup.mockResolvedValue(backupFor('lib-9'));
    await promptInterruptedRecording();
    expect(getInterruptedOffer()).not.toBeNull();
  });

  it('offers nothing of another library', async () => {
    mockLoadBackup.mockResolvedValue(backupFor('lib-other'));
    await promptInterruptedRecording();
    expect(getInterruptedOffer()).toBeNull();
  });
});
