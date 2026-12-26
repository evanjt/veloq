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
    sessionId: 1_000_000,
    startTime: 1_000_000,
    stopTime: 1_000_500,
    streams: { time: [0, 1, 2] },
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
      garmin: false,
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
    ownActivityId: () => 'local-rec-1',
    attachEngineActivity: async () => null,
    assignPlanEntry: (activityId, write) => {
      calls.push(
        write.kind === 'assign'
          ? `assign:${write.owner}:${write.key}:${write.origin}:${activityId}`
          : `part:${activityId}`
      );
    },
    followedPlan: () => null,
    storeStepLog: () => undefined,
    uploadNow: async () => {
      calls.push('upload');
      return { outcome: FfiUploadOutcome.Uploaded } as never;
    },
    isDeviceLowOnSpace: async () => false,
    isOAuthConfigured: () => true,
    haptic: () => undefined,
    invalidateActivities: () => undefined,
    requestSyncRefresh: () => undefined,
    autoUploadAsked: () => true,
    askAutoUpload: async () => {
      calls.push('ask');
      return true;
    },
    setAutoUpload: (enabled) => {
      calls.push(`setAutoUpload:${enabled}`);
    },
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

  describe('a ride started from a week plan line', () => {
    const withEngineId = {
      writeProvisionalActivity: async () => 'eng-7',
      attachEngineActivity: async () => ({ ...entry, engineActivityId: 'eng-7' }) as never,
    };

    it('assigns the saved activity to the line and sends no paired event', async () => {
      const saved: { pairedEventId?: number | undefined }[] = [];
      const { effects, calls } = harness({
        ...withEngineId,
        saveRecording: async (params) => {
          saved.push(params);
          return entry;
        },
      });
      await saveReviewedRecording({ ...review, lineId: 'line-1' }, effects);
      expect(calls).toContain('assign:athlete:line-1:recording:eng-7');
      expect(saved[0].pairedEventId).toBeUndefined();
    });

    it('assigns nothing for a ride started from no line', async () => {
      const { effects, calls } = harness(withEngineId);
      await saveReviewedRecording(review, effects);
      expect(calls.some((c) => c.startsWith('assign:') || c.startsWith('part:'))).toBe(false);
    });

    it('keeps the source workout it started from paired, and assigns the activity to it', async () => {
      const saved: { pairedEventId?: number | undefined }[] = [];
      const { effects, calls } = harness({
        ...withEngineId,
        saveRecording: async (params) => {
          saved.push(params);
          return entry;
        },
      });
      await saveReviewedRecording({ ...review, pairedEventId: 42 }, effects);
      expect(saved[0].pairedEventId).toBe(42);
      expect(calls).toContain('assign:source:42:recording:eng-7');
    });

    it('still saves when the join is refused', async () => {
      const { effects, calls } = harness({
        ...withEngineId,
        assignPlanEntry: () => {
          throw new Error('line is gone');
        },
      });
      await saveReviewedRecording({ ...review, lineId: 'line-1' }, effects);
      expect(calls).toContain('upload');
    });
  });

  describe('a ride joined to an activity intervals.icu holds', () => {
    // The phone's own key is `local-rec-1`; the row it joined is `i200`.
    const joined = {
      ownActivityId: () => 'local-rec-1',
      writeProvisionalActivity: async () => 'i200',
      attachEngineActivity: async () => ({ ...entry, engineActivityId: 'i200' }) as never,
    };
    const uploadAnswer = (heldUpstream: boolean) => async () =>
      ({ outcome: FfiUploadOutcome.Uploaded, heldUpstream }) as never;

    it('says so on save when intervals.icu held the activity and sent nothing', async () => {
      const { effects, calls } = harness({ ...joined, uploadNow: uploadAnswer(true) });
      await saveReviewedRecording(review, effects);
      expect(calls).toContain('finish:recording.addedFromIntervals');
    });

    it('says nothing when the ride was sent', async () => {
      const { effects, calls } = harness({ ...joined, uploadNow: uploadAnswer(false) });
      await saveReviewedRecording(review, effects);
      expect(calls).toContain('finish:null');
      expect(calls).not.toContain('finish:recording.addedFromIntervals');
    });

    it('says nothing for a ride saved under its own key, held or not', async () => {
      const { effects, calls } = harness({
        ownActivityId: () => 'local-rec-1',
        writeProvisionalActivity: async () => 'local-rec-1',
        uploadNow: uploadAnswer(true),
      });
      await saveReviewedRecording(review, effects);
      expect(calls).toContain('finish:null');
    });

    it('says nothing when no engine row was written for the ride', async () => {
      const { effects, calls } = harness({
        ...joined,
        writeProvisionalActivity: async () => null,
        uploadNow: uploadAnswer(true),
      });
      await saveReviewedRecording(review, effects);
      expect(calls).toContain('finish:null');
    });
  });

  it('saves whether the athlete typed the name, false when the suggestion was left alone', async () => {
    const saved: { nameTyped?: boolean | undefined }[] = [];
    const { effects } = harness({
      saveRecording: async (params) => {
        saved.push(params);
        return null;
      },
    });
    await saveReviewedRecording(review, effects);
    await saveReviewedRecording({ ...review, nameTyped: true }, effects);

    expect(saved.map((params) => params.nameTyped)).toEqual([false, true]);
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
});

/**
 * A library whose preference and first-ride question live in one place, as the
 * store holds them: the answer sets the preference and marks the question asked.
 */
function libraryHarness(answer: boolean, { staysOnDevice = false } = {}) {
  let asked = false;
  let autoUpload = true;
  const { effects, calls } = harness({
    autoUploadAsked: () => asked,
    askAutoUpload: async () => {
      calls.push('ask');
      return answer;
    },
    setAutoUpload: (enabled) => {
      asked = true;
      autoUpload = enabled;
      calls.push(`setAutoUpload:${enabled}`);
    },
    uploadPolicy: () => ({
      uploadable: autoUpload && !staysOnDevice,
      staysOnDevice,
      withoutScope: false,
      garmin: false,
    }),
    saveRecording: async (params) => {
      calls.push(`save:${params.uploadStatus}`);
      return entry;
    },
  });
  return { effects, calls };
}

describe('the first ride asks where recordings go', () => {
  it('asks once, and the answer governs the first ride and the preference after it', async () => {
    const { effects, calls } = libraryHarness(true);
    await saveReviewedRecording(review, effects);
    await saveReviewedRecording(review, effects);
    expect(calls.filter((c) => c === 'ask')).toHaveLength(1);
    expect(calls.indexOf('ask')).toBeLessThan(calls.indexOf('setAutoUpload:true'));
    expect(calls.indexOf('setAutoUpload:true')).toBeLessThan(calls.indexOf('save:pending'));
    expect(calls).toContain('upload');
  });

  it('does not ask a ride recorded past the missing scope', async () => {
    const { effects, calls } = harness({
      autoUploadAsked: () => false,
      uploadPolicy: () => ({
        uploadable: false,
        staysOnDevice: false,
        withoutScope: true,
        garmin: false,
      }),
    });
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('ask');
    expect(calls).toContain('finish:recording.savedLocallyNoScope');
  });

  it('keeps the first ride on the device when the athlete answers no', async () => {
    const { effects, calls } = libraryHarness(false);
    await saveReviewedRecording(review, effects);
    expect(calls).toContain('setAutoUpload:false');
    expect(calls).toContain('save:localOnly');
    expect(calls).not.toContain('upload');
    expect(calls).toContain('finish:recording.savedLocally');
  });

  it('keeps the ride when the answer to keep it could not be stored', async () => {
    const { effects, calls } = libraryHarness(false);
    // The engine still reads the stored preference, which says upload.
    effects.setAutoUpload = () => Promise.resolve(false);
    effects.autoUploadAsked = () => false;
    await saveReviewedRecording(review, effects);
    expect(calls).toContain('save:localOnly');
    expect(calls).not.toContain('upload');
  });

  it.each([
    [true, 'finish:recording.savedLocallyNoUploadGarmin'],
    [false, 'finish:recording.savedLocallyNoUpload'],
  ])('words a ride kept on the device for a Garmin library: %s', async (garmin, finished) => {
    const { effects, calls } = harness({
      uploadPolicy: () => ({
        uploadable: false,
        staysOnDevice: true,
        withoutScope: false,
        garmin,
      }),
    });
    await saveReviewedRecording(review, effects);
    expect(calls).toContain(finished);
  });

  it('never asks a library that has nowhere to send a ride', async () => {
    const { effects, calls } = libraryHarness(true, { staysOnDevice: true });
    await saveReviewedRecording(review, effects);
    expect(calls).not.toContain('ask');
    expect(calls).not.toContain('upload');
  });
});
