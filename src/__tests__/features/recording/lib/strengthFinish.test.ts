/**
 * Scenario: an athlete saves a recorded strength session from its review.
 * Expected behaviour: the lift under review is saved by the engine, in the save a lift that saves
 * itself takes, and the row it wrote is what is uploaded. The typed name goes with the save, a
 * lift with no done set is not saved, a lift a start already saved is left alone, and a row that
 * must stay on the device is never handed to the upload.
 */

import { FfiSourceKind, FfiUploadOutcome, recordings, settings, strength } from 'veloqrs';

import { finishStrengthSession, savedNoticeKey } from '@/features/recording/lib/strengthFinish';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    recordings: {
      saveReviewedLift: jest.fn(),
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

const mockPermission = { recordingWithoutScope: false };
jest.mock('@/features/recording/stores/UploadPermissionStore', () => ({
  useUploadPermissionStore: { getState: () => mockPermission },
}));

const mockSave = recordings.saveReviewedLift as jest.Mock;
const mockUpload = recordings.uploadRecording as jest.Mock;
const mockDestination = recordings.recordingDestination as jest.Mock;
const mockLive = strength.getLiveStrengthSession as jest.Mock;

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

const LIFT = 'lift-reviewed';

beforeEach(() => {
  jest.clearAllMocks();
  mockLive.mockReturnValue({ id: LIFT });
  mockDestination.mockReturnValue(null);
  mockPermission.recordingWithoutScope = false;
  mockSave.mockReturnValue({ kind: 'finished', entry: finishedRow('rec-1') });
  mockUpload.mockResolvedValue({ outcome: FfiUploadOutcome.Uploaded, heldUpstream: false });
});

describe('saving a strength session from its review', () => {
  it('saves the lift under review through the engine and uploads the row it wrote', async () => {
    const outcome = await finishStrengthSession({
      name: 'Pull day',
      nameTyped: true,
      sessionId: LIFT,
    });

    expect(mockSave).toHaveBeenCalledTimes(1);
    const input = mockSave.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      sessionId: LIFT,
      name: 'Pull day',
      nameTyped: true,
      keepOnDevice: false,
      filesRoot: 'file:///docs/',
    });
    expect(input.nowSeconds).toBeGreaterThan(1_700_000_000);
    // The review save queues the upload, so a followed lift's hold applies; only Upload now skips it.
    expect(mockUpload).toHaveBeenCalledWith('rec-1', false, 'file:///docs/');
    expect(outcome).toMatchObject({ kind: 'saved', kept: null });
    expect(outcome.kind === 'saved' && outcome.upload?.outcome).toBe(FfiUploadOutcome.Uploaded);
  });

  it('says the suggested name was left alone when the athlete did not type one', async () => {
    await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });

    expect(mockSave.mock.calls[0]?.[0].nameTyped).toBe(false);
  });

  it('ends the lock-screen surfaces once the workout is saved, and not for no sets', async () => {
    mockSave.mockReturnValue({ kind: 'noSets' });
    await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });
    expect(mockEndSurfaces).not.toHaveBeenCalled();

    mockSave.mockReturnValue({ kind: 'finished', entry: finishedRow('rec-1') });
    await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });
    expect(mockEndSurfaces).toHaveBeenCalledTimes(1);
  });

  it('saves and discards nothing when a start already saved the lift under review', async () => {
    mockLive.mockReturnValue({ id: 'lift-next' });

    const outcome = await finishStrengthSession({ name: 'Pull day', sessionId: LIFT });

    expect(outcome).toEqual({ kind: 'settled' });
    expect(mockSave).not.toHaveBeenCalled();
    expect(mockEndSurfaces).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('answers noSets and uploads nothing when no set was done', async () => {
    mockSave.mockReturnValue({ kind: 'noSets' });

    const outcome = await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });

    expect(outcome).toEqual({ kind: 'noSets' });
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

      const outcome = await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });

      expect(mockSave.mock.calls[0]?.[0].keepOnDevice).toBe(true);
      expect(mockUpload).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'saved', kept: reason, upload: null });
    }
  );

  it.each([null, 'autoUploadOff'])(
    'keeps a ride the engine answers %s for when the athlete recorded past the missing scope',
    async (answer) => {
      mockDestination.mockReturnValue(answer);
      mockPermission.recordingWithoutScope = true;

      const outcome = await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });

      expect(mockSave.mock.calls[0]?.[0].keepOnDevice).toBe(true);
      expect(mockUpload).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'saved', kept: 'noUploadScope', upload: null });
    }
  );

  it('reports a source that cannot upload even when the athlete recorded past the missing scope', async () => {
    mockDestination.mockReturnValue('sourceCannotUpload');
    mockPermission.recordingWithoutScope = true;

    const outcome = await finishStrengthSession({ name: 'Strength session', sessionId: LIFT });

    expect(outcome).toMatchObject({ kind: 'saved', kept: 'sourceCannotUpload' });
  });

  it('propagates an engine refusal so the session stays live and the screen can say so', async () => {
    mockSave.mockImplementation(() => {
      throw new Error('no strength session is live');
    });

    await expect(
      finishStrengthSession({ name: 'Strength session', sessionId: LIFT })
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
    expect(
      savedNoticeKey(saved(null, { outcome: FfiUploadOutcome.Uploaded, heldUpstream: false }))
    ).toBeNull();
  });

  it.each([
    [FfiUploadOutcome.Network, 'recording.savedQueued'],
    [FfiUploadOutcome.NotStarted, 'recording.savedQueued'],
    [FfiUploadOutcome.Rejected, 'recording.uploadRejected'],
    [FfiUploadOutcome.PermissionBlocked, 'recording.savedLocallyNoScope'],
    [FfiUploadOutcome.AuthExpired, 'recording.savedQueuedAuth'],
  ])('names where the row waits after upload outcome %s', (outcome, key) => {
    expect(savedNoticeKey(saved(null, { outcome, heldUpstream: false }))).toBe(key);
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
