import { FfiUploadOutcome } from 'veloqrs';
import {
  saveReviewedRecording,
  type ReviewSaveEffects,
  type ReviewSessionSnapshot,
  type ReviewedRecording,
} from '@/features/recording/lib/saveReviewedRecording';
import type { RecordingLibraryEntry } from '@/features/recording/types';

jest.mock('@/shared/native/engineError', () => ({
  engineErrorKey: (_err: unknown, fallback: string) => fallback,
}));

const entry = { id: 'rec-1', kind: 'recording' } as unknown as RecordingLibraryEntry;

const streams = {
  time: [0, 1, 2],
  distance: [0, 5, 10],
} as unknown as ReturnType<ReviewedRecording['getTrimmedStreams']>;

const review: ReviewedRecording = {
  isManual: false,
  type: 'Ride',
  name: 'Morning ride',
  summary: { duration: 2, distance: 10, avgHeartrate: null, elevationGain: 0 },
  notes: '',
  rpe: null,
  startTime: 1_000_000,
  pausedSecondsInWindow: 0,
  laps: [],
  pairedEventId: null,
  getTrimmedStreams: () => streams,
  trimStartIndex: 0,
  canTrim: false,
};

function harness(overrides: Partial<ReviewSaveEffects> = {}, sessionPatch = {}) {
  const calls: string[] = [];
  const session: ReviewSessionSnapshot = {
    athleteId: 'ath-1',
    startTime: 1_000_000,
    stopTime: 1_000_500,
    status: 'stopped',
    mode: 'ride',
    savedToLibrary: false,
    pauseIntervals: [],
    ...sessionPatch,
  };
  const effects: ReviewSaveEffects = {
    t: ((key: string) => key) as unknown as ReviewSaveEffects['t'],
    readSession: () => session,
    isAuthenticated: () => true,
    ownerId: () => 'ath-1',
    isMounted: () => true,
    savedEntry: { current: null },
    uploadPolicy: () => ({
      uploadable: true,
      staysOnDevice: false,
      withoutScope: false,
      sourceId: null,
    }),
    markSavedToLibrary: () => calls.push('markSaved'),
    resetSession: () => calls.push('reset'),
    clearBackup: async () => {
      calls.push('clearBackup');
    },
    libraryHolds: () => false,
    writeFit: () => new ArrayBuffer(8),
    saveRecording: async () => {
      calls.push('save');
      return entry;
    },
    writeProvisionalActivity: async () => null,
    attachEngineActivity: async () => null,
    uploadNow: async () => {
      calls.push('upload');
      return { outcome: FfiUploadOutcome.Uploaded } as never;
    },
    isDeviceLowOnSpace: async () => false,
    isOAuthConfigured: () => true,
    haptic: () => undefined,
    invalidateActivities: () => undefined,
    requestSyncRefresh: () => undefined,
    finish: (message) => calls.push(`finish:${message}`),
    begin: () => calls.push('begin'),
    setUploading: () => undefined,
    setError: (message) => calls.push(`error:${message}`),
    setErrorDetail: () => undefined,
    setKept: () => undefined,
    setCanRetry: (value) => calls.push(`canRetry:${value}`),
    setLowStorage: () => undefined,
    setShowPermissionFix: () => undefined,
    ...overrides,
  };
  return { effects, calls, session };
}

describe('saveReviewedRecording', () => {
  it('saves the recording to the library before its backup is cleared', async () => {
    const { effects, calls } = harness();
    await saveReviewedRecording(review, effects);
    expect(calls.indexOf('save')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('save')).toBeLessThan(calls.indexOf('clearBackup'));
    expect(calls.indexOf('clearBackup')).toBeGreaterThan(-1);
  });

  it('leaves the backup in place when the library does not take the recording', async () => {
    const { effects, calls } = harness({ saveRecording: async () => null });
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('clearBackup');
    expect(calls).not.toContain('markSaved');
    expect(calls).not.toContain('upload');
    expect(calls).toContain('canRetry:true');
  });

  it('leaves the backup in place when the save throws', async () => {
    const { effects, calls } = harness({
      saveRecording: async () => {
        throw new Error('disk full');
      },
    });
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('clearBackup');
    expect(calls).toContain('canRetry:true');
  });

  vaultIt('does not write a second entry when the library already holds the ride', async () => {
    const { effects, calls } = harness({ libraryHolds: () => true });
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('save');
    expect(calls).toContain('clearBackup');
    expect(calls.some((c) => c.startsWith('finish:'))).toBe(true);
  });

  vaultIt('settles a review left mid-save once the ride is in the library', async () => {
    const { effects, calls, session } = harness({ isMounted: () => false });
    effects.markSavedToLibrary = () => {
      session.savedToLibrary = true;
      calls.push('markSaved');
    };
    await saveReviewedRecording(review, effects);
    expect(calls).toContain('reset');
  });

  vaultIt('stops after the library write when the session was superseded', async () => {
    const { effects, calls, session } = harness();
    effects.saveRecording = async () => {
      session.startTime = 2_000_000;
      return entry;
    };
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('upload');
    expect(calls.some((c) => c.startsWith('finish:'))).toBe(false);
  });

  vaultIt('keeps the ride on the device when uploads are off', async () => {
    const { effects, calls } = harness({
      uploadPolicy: () => ({
        uploadable: false,
        staysOnDevice: false,
        withoutScope: false,
        sourceId: null,
      }),
    });
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('upload');
    expect(calls).toContain('finish:recording.savedLocally');
  });
});
