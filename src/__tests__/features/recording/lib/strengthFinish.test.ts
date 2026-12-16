/**
 * Scenario: an athlete who logs weights in pounds finishes a recorded strength session.
 * Expected behaviour: the session is finished by the engine, which writes the FIT in the
 * athlete's own unit, and that row is what is uploaded. The effort goes with the finish, a
 * session with no done set is not finished, and a row that must stay on the device is never
 * handed to the upload.
 */

import { FfiSourceKind, FfiUploadOutcome, recordings, settings } from 'veloqrs';

import { finishStrengthSession, savedNoticeKey } from '@/features/recording/lib/strengthFinish';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    recordings: {
      finishStrengthRecording: jest.fn(),
      uploadRecording: jest.fn(),
      recordingDestination: jest.fn(),
    },
    settings: {
      getLibrarySources: jest.fn(() => [
        {
          kind: require('@/__tests__/__shared__/veloqrsStub').FfiSourceKind.Intervals,
          accountRef: 'i42',
          enabled: true,
        },
      ]),
    },
  })
);

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: 'file:///docs/',
  getInfoAsync: jest.fn(),
  makeDirectoryAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({}));

const mockAuth = { authMethod: 'oauth', isDemoMode: false, athleteId: 'i42' };
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: { getState: () => mockAuth },
  getStoredCredentials: () => ({ athleteId: 'i42' }),
  DEMO_ATHLETE_ID: 'demo',
}));

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ ready: true }),
}));

const mockEndSurfaces = jest.fn();
jest.mock('@/features/recording/lib/strengthSurfaces', () => ({
  endStrengthSurfaces: () => mockEndSurfaces(),
}));

const mockWriteProvisional = jest.fn();
jest.mock('@/features/recording/lib/storage/provisionalActivity', () => ({
  writeProvisionalActivity: (entry: unknown) => mockWriteProvisional(entry),
}));

const mockPermission = { recordingWithoutScope: false };
jest.mock('@/features/recording/stores/UploadPermissionStore', () => ({
  useUploadPermissionStore: { getState: () => mockPermission },
}));

const mockFinish = recordings.finishStrengthRecording as jest.Mock;
const mockUpload = recordings.uploadRecording as jest.Mock;
const mockDestination = recordings.recordingDestination as jest.Mock;

function finishedRow(id: string) {
  return {
    id,
    kind: 'fit',
    fitPath: `recordings/${id}.fit`,
    activityType: 'WeightTraining',
    name: 'Strength session',
    startTime: 1000,
    durationSeconds: 600,
    distanceMeters: 0,
    createdAt: 1000,
    uploadStatus: 'pending',
    retryCount: 0,
    uploads: [],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDestination.mockReturnValue(null);
  mockPermission.recordingWithoutScope = false;
  mockFinish.mockImplementation((input: { recordingId: string }) => ({
    kind: 'finished',
    entry: finishedRow(input.recordingId),
  }));
  mockUpload.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded });
});

describe('finishing a strength session', () => {
  it('finishes through the engine under the athlete and uploads the row the engine wrote', async () => {
    const outcome = await finishStrengthSession({
      name: 'Strength session',
      rpe: 7,
      ownerId: 'lib-42',
    });

    expect(mockFinish).toHaveBeenCalledTimes(1);
    const input = mockFinish.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      name: 'Strength session',
      athleteId: 'i42',
      rpe: 7,
      keepOnDevice: false,
      filesRoot: 'file:///docs/',
    });
    expect(input.nowSeconds).toBeGreaterThan(1_700_000_000);
    expect(mockUpload).toHaveBeenCalledWith(input.recordingId, true, 'file:///docs/');
    expect(mockWriteProvisional).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ kind: 'saved', kept: null });
    expect(outcome.kind === 'saved' && outcome.upload?.outcome).toBe(FfiUploadOutcome.Uploaded);
  });

  vaultIt('saves no workout when the save-as-workout switch is left off', async () => {
    await finishStrengthSession({ name: 'Strength session', rpe: null, ownerId: 'lib-42' });

    expect(mockFinish.mock.calls[0]?.[0]).toMatchObject({ saveAsWorkout: false });
  });

  vaultIt('asks the engine to save a workout under the name when the switch is on', async () => {
    await finishStrengthSession({
      name: 'Upper body',
      rpe: null,
      ownerId: 'lib-42',
      saveAsWorkout: true,
    });

    expect(mockFinish.mock.calls[0]?.[0]).toMatchObject({
      name: 'Upper body',
      saveAsWorkout: true,
    });
  });

  it('leaves the effort absent when the slider was never moved', async () => {
    await finishStrengthSession({ name: 'Strength session', rpe: null, ownerId: 'lib-42' });

    expect(mockFinish.mock.calls[0]?.[0].rpe).toBeUndefined();
  });

  it('ends the lock-screen surfaces once the workout is finished, and not for no sets', async () => {
    mockFinish.mockReturnValue({ kind: 'noSets' });
    await finishStrengthSession({ name: 'Strength session', rpe: null, ownerId: 'i42' });
    expect(mockEndSurfaces).not.toHaveBeenCalled();

    mockFinish.mockReturnValue({ kind: 'finished', entry: finishedRow('rec-1') });
    await finishStrengthSession({ name: 'Strength session', rpe: null, ownerId: 'i42' });
    expect(mockEndSurfaces).toHaveBeenCalledTimes(1);
  });

  it('answers noSets and writes and uploads nothing when no set was done', async () => {
    mockFinish.mockReturnValue({ kind: 'noSets' });

    const outcome = await finishStrengthSession({
      name: 'Strength session',
      rpe: null,
      ownerId: 'lib-42',
    });

    expect(outcome).toEqual({ kind: 'noSets' });
    expect(mockWriteProvisional).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each([
    ['sourceCannotUpload', 'sourceCannotUpload'],
    ['noUploadScope', 'noUploadScope'],
    ['autoUploadOff', 'autoUploadOff'],
  ])(
    'keeps the row on the device and tries no upload when the engine says %s',
    async (answer, reason) => {
      mockDestination.mockReturnValue(answer);

      const outcome = await finishStrengthSession({
        name: 'Strength session',
        rpe: null,
        ownerId: 'lib-42',
      });

      expect(mockFinish.mock.calls[0]?.[0].keepOnDevice).toBe(true);
      expect(mockUpload).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'saved', kept: reason, upload: null });
    }
  );

  it.each([null, 'autoUploadOff'])(
    'keeps a ride the engine answers %s for when the athlete recorded past the missing scope',
    async (answer) => {
      mockDestination.mockReturnValue(answer);
      mockPermission.recordingWithoutScope = true;

      const outcome = await finishStrengthSession({
        name: 'Strength session',
        rpe: null,
        ownerId: 'lib-42',
      });

      expect(mockFinish.mock.calls[0]?.[0].keepOnDevice).toBe(true);
      expect(mockUpload).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'saved', kept: 'noUploadScope', upload: null });
    }
  );

  it('reports a source that cannot upload even when the athlete recorded past the missing scope', async () => {
    mockDestination.mockReturnValue('sourceCannotUpload');
    mockPermission.recordingWithoutScope = true;

    const outcome = await finishStrengthSession({
      name: 'Strength session',
      rpe: null,
      ownerId: 'lib-42',
    });

    expect(outcome).toMatchObject({ kind: 'saved', kept: 'sourceCannotUpload' });
  });

  it('propagates an engine refusal so the session stays live and the screen can say so', async () => {
    mockFinish.mockImplementation(() => {
      throw new Error('no strength session is live');
    });

    await expect(
      finishStrengthSession({ name: 'Strength session', rpe: null, ownerId: 'lib-42' })
    ).rejects.toThrow('no strength session is live');
    expect(mockUpload).not.toHaveBeenCalled();
  });
});

describe('the notice for a saved session', () => {
  const saved = (
    kept: Parameters<typeof savedNoticeKey>[0]['kept'],
    upload: Parameters<typeof savedNoticeKey>[0]['upload']
  ) => ({ kind: 'saved' as const, entry: {} as never, kept, upload });

  it('says nothing when the upload landed', () => {
    expect(savedNoticeKey(saved(null, { outcome: FfiUploadOutcome.Uploaded }))).toBeNull();
  });

  it.each([
    [FfiUploadOutcome.Network, 'recording.savedQueued'],
    [FfiUploadOutcome.NotStarted, 'recording.savedQueued'],
    [FfiUploadOutcome.Rejected, 'recording.uploadRejected'],
    [FfiUploadOutcome.PermissionBlocked, 'recording.savedLocallyNoScope'],
    [FfiUploadOutcome.AuthExpired, 'recording.savedQueuedAuth'],
  ])('names where the row waits after upload outcome %s', (outcome, key) => {
    expect(savedNoticeKey(saved(null, { outcome }))).toBe(key);
  });

  it.each([
    ['files library', 'files', [FfiSourceKind.Files], 'recording.savedLocallyNoUpload'],
    ['Garmin library', 'garmin', [FfiSourceKind.Garmin], 'recording.savedLocallyNoUploadGarmin'],
    [
      'Garmin library whose intervals.icu account needs sign-in',
      'oauth',
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      'recording.savedLocallyNoUploadGarmin',
    ],
  ])('saves on the phone and words it for a %s', (_name, authMethod, kinds, key) => {
    mockAuth.authMethod = authMethod;
    const read = settings.getLibrarySources as jest.Mock;
    const before = read.getMockImplementation();
    read.mockReturnValue(kinds.map((kind) => ({ kind, enabled: true })));
    try {
      expect(savedNoticeKey(saved('sourceCannotUpload', null))).toBe(key);
    } finally {
      mockAuth.authMethod = 'oauth';
      read.mockImplementation(before!);
    }
  });

  it('names why a row kept on the device was not sent', () => {
    expect(savedNoticeKey(saved('autoUploadOff', null))).toBe('recording.savedLocally');
    expect(savedNoticeKey(saved('noUploadScope', null))).toBe('recording.savedLocallyNoScope');
  });
});
