/**
 * Scenario: a ride is saved on a device with no connection, so intervals.icu
 * has never named it and cannot for hours.
 *
 * Expected behaviour: the engine holds a row for it from the save, keyed
 * under a key the device minted, with the track, the body the feed reads and
 * the metrics row the weekly summary counts. When the upload finally lands,
 * the server's id is written beside that key rather than the row being
 * rewritten, so the sync matches on it and the week does not count the ride
 * twice.
 */

import {
  writeProvisionalActivity,
  replayProvisionalWrites,
} from '@/features/recording/lib/storage/provisionalActivity';
import {
  attachEngineActivity,
  listRecordings,
} from '@/features/recording/lib/storage/recordingLibrary';
import { activities, engine } from 'veloqrs';
import type { RecordingLibraryEntry } from '@/types';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    engine: { ready: true },
    activities: {
      provisionalActivityId: jest.fn(() => 'local-deadbeef'),
      hasActivity: jest.fn(() => true),
      saveProvisionalActivity: jest.fn(async (key: string) => key),
      addActivities: jest.fn(async () => {}),
      upsertActivityBodies: jest.fn(),
    },
    settings: {
      getSetting: (key: string) => (key === '__library_id' ? mockLibraryId : ''),
      getLibrarySources: () =>
        mockSignedIn
          ? [
              {
                kind: require('@/__tests__/__shared__/veloqrsStub').FfiSourceKind.Intervals,
                accountRef: mockSignedIn,
                enabled: true,
              },
            ]
          : [],
    },
  })
);

let mockSignedIn: string | null = 'i296629';
let mockAuthMethod: 'oauth' | 'files' = 'oauth';
let mockLibraryId = '';
jest.mock('@/shared/app/AuthStore', () => ({
  getStoredCredentials: () => ({ athleteId: mockSignedIn }),
  useAuthStore: {
    getState: () => ({ athleteId: mockSignedIn, authMethod: mockAuthMethod }),
  },
}));

jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  listRecordings: jest.fn(async () => []),
  attachEngineActivity: jest.fn(async () => null),
}));

const mockList = listRecordings as jest.Mock;
const mint = activities.provisionalActivityId as unknown as jest.Mock;
const addActivities = activities.addActivities as unknown as jest.Mock;
const upsertBodies = activities.upsertActivityBodies as unknown as jest.Mock;
const hasActivity = activities.hasActivity as unknown as jest.Mock;
const saveProvisional = activities.saveProvisionalActivity as unknown as jest.Mock;

/** The stub's readiness, which is what the delegate's false actually means. */
function setReady(ready: boolean): void {
  (engine as unknown as { ready: boolean }).ready = ready;
}

const ENTRY: RecordingLibraryEntry = {
  id: '1757150000000-ab12cd',
  kind: 'fit',
  fitPath: 'file:///recordings/1757150000000-ab12cd.fit',
  activityType: 'Ride',
  name: 'Evening Ride',
  // 2026-03-08T18:30:00 local, as the recorder stamps it.
  startTime: new Date(2026, 2, 8, 18, 30, 0).getTime(),
  durationSeconds: 3600,
  distanceMeters: 28_400,
  elevationGain: 310,
  avgHeartrate: 141,
  createdAt: Date.now(),
  uploadStatus: 'localOnly',
  retryCount: 0,
};

const MANUAL: RecordingLibraryEntry = {
  ...ENTRY,
  id: '1757150000000-man001',
  kind: 'manual',
  fitPath: '',
  activityType: 'WeightTraining',
  name: 'Gym',
};

beforeEach(() => {
  mockSignedIn = 'i296629';
  mockAuthMethod = 'oauth';
  mockLibraryId = '';
  jest.clearAllMocks();
  (engine as unknown as { ready: boolean }).ready = true;
  mint.mockReturnValue('local-deadbeef');
  saveProvisional.mockReset().mockImplementation(async (key: string) => key);
  mockList.mockResolvedValue([]);
});

describe('writeProvisionalActivity', () => {
  it('writes the track from the FIT, the body and the metrics under a minted key', async () => {
    const key = await writeProvisionalActivity(ENTRY);

    expect(key).toBe('local-deadbeef');
    expect(saveProvisional).toHaveBeenCalledTimes(1);
    const [id, fitPath, row] = saveProvisional.mock.calls[0];
    expect(id).toBe('local-deadbeef');
    expect(fitPath).toBe(ENTRY.fitPath);
    expect(row.activityId).toBe('local-deadbeef');
    expect(addActivities).not.toHaveBeenCalled();
    expect(upsertBodies).not.toHaveBeenCalled();
    const body = JSON.parse(row.raw);
    expect(body.id).toBe('local-deadbeef');
    expect(body.name).toBe('Evening Ride');
    expect(body.type).toBe('Ride');
    expect(body.start_date_local).toBe('2026-03-08T18:30:00');
    expect(body.moving_time).toBe(3600);
    expect(body.distance).toBe(28_400);
    expect(body.total_elevation_gain).toBe(310);
    expect(body.average_heartrate).toBe(141);

    expect(saveProvisional.mock.calls[0]).toHaveLength(3);
    expect(row.date).toBe(Date.UTC(2026, 2, 8, 18, 30, 0) / 1000);
  });

  it('writes a row with no file for a manual entry', async () => {
    const key = await writeProvisionalActivity(MANUAL);

    expect(key).toBe('local-deadbeef');
    expect(addActivities).not.toHaveBeenCalled();
    expect(saveProvisional.mock.calls[0][1]).toBeUndefined();
    expect(saveProvisional).toHaveBeenCalledTimes(1);
  });

  it("carries the review's notes and effort on the row the feed reads", async () => {
    await writeProvisionalActivity({ ...ENTRY, notes: 'legs heavy', rpe: 8 });
    const body = JSON.parse(saveProvisional.mock.calls[0][2].raw);
    expect(body.description).toBe('legs heavy');
    expect(body.icu_rpe).toBe(8);
  });

  vaultIt('carries no effort the athlete never set', async () => {
    await writeProvisionalActivity(ENTRY);
    const body = JSON.parse(saveProvisional.mock.calls[0][2].raw);
    expect(body).not.toHaveProperty('icu_rpe');
    expect(body).not.toHaveProperty('description');
  });

  it('writes nothing and answers null when the engine is not open', async () => {
    (engine as unknown as { ready: boolean }).ready = false;

    expect(await writeProvisionalActivity(ENTRY)).toBeNull();
    expect(addActivities).not.toHaveBeenCalled();
    expect(upsertBodies).not.toHaveBeenCalled();
  });

  it('answers null rather than throwing when a write fails, so the save still stands', async () => {
    saveProvisional.mockImplementationOnce(() => {
      throw new Error('engine closed mid-write');
    });

    expect(await writeProvisionalActivity(ENTRY)).toBeNull();
  });

  vaultIt('answers null when no key can be minted', async () => {
    mint.mockReturnValue('');

    expect(await writeProvisionalActivity(ENTRY)).toBeNull();
    expect(addActivities).not.toHaveBeenCalled();
  });

  it('waits for the worker to commit before answering a saved key', async () => {
    let commit!: (stored: string) => void;
    saveProvisional.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        commit = resolve;
      })
    );
    const saved = writeProvisionalActivity(ENTRY);
    let settled = false;
    void saved.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    commit('local-deadbeef');
    expect(await saved).toBe('local-deadbeef');
  });

  it('reuses the stored activity key on a retry', async () => {
    expect(await writeProvisionalActivity({ ...ENTRY, engineActivityId: 'local-existing' })).toBe(
      'local-existing'
    );
    expect(mint).not.toHaveBeenCalled();
    expect(saveProvisional.mock.calls[0][0]).toBe('local-existing');
  });

  it('can retry after an atomic write fails', async () => {
    saveProvisional.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    expect(await writeProvisionalActivity(ENTRY)).toBeNull();
    expect(await writeProvisionalActivity(ENTRY)).toBe('local-deadbeef');
  });

  vaultIt('answers null when the engine closes before the atomic write', async () => {
    saveProvisional.mockReturnValueOnce(null);
    expect(await writeProvisionalActivity(ENTRY)).toBeNull();
  });

  it('uses the same key when the same recording is saved twice', async () => {
    const first = await writeProvisionalActivity(ENTRY);
    const second = await writeProvisionalActivity(ENTRY);
    expect([first, second]).toEqual(['local-deadbeef', 'local-deadbeef']);
    expect(mint).toHaveBeenNthCalledWith(1, ENTRY.id);
    expect(mint).toHaveBeenNthCalledWith(2, ENTRY.id);
  });
});

/**
 * Scenario: the engine write at save failed, or the engine was closed, so the
 * ride is in the library with no row in the engine. It misses the feed, the
 * week and section detection until it uploads and syncs back.
 *
 * Expected behaviour: the next launch writes the row from the ride's own FIT,
 * records the key on the entry, and writes an id the upload already has onto
 * it, so the sync does not store the ride a second time.
 */
describe('replayProvisionalWrites', () => {
  const mockAttach = attachEngineActivity as jest.Mock;

  it('writes the row a failed save never wrote, from the FIT', async () => {
    mockList.mockResolvedValue([ENTRY]);
    mockAttach.mockResolvedValue({ ...ENTRY, engineActivityId: 'local-deadbeef' });

    expect(await replayProvisionalWrites()).toBe(1);
    expect(saveProvisional).toHaveBeenCalledWith(
      'local-deadbeef',
      ENTRY.fitPath,
      expect.anything()
    );
    expect(mockAttach).toHaveBeenCalledWith(ENTRY.id, 'local-deadbeef');
  });

  it('replays the row of a ride whose upload already landed', async () => {
    const uploaded = {
      ...ENTRY,
      uploadStatus: 'uploaded' as const,
      uploads: [
        {
          target: 'intervals',
          accountRef: 'i296629',
          state: 'uploaded',
          upstreamRef: 'i123',
          attempts: 0,
          linked: false,
          effortSent: false,
        },
      ],
    };
    mockList.mockResolvedValue([uploaded]);

    expect(await replayProvisionalWrites()).toBe(1);
    expect(mockAttach).toHaveBeenCalledWith(uploaded.id, 'local-deadbeef');
  });

  vaultIt('skips a ride marked uploaded with no id to put on its row', async () => {
    mockList.mockResolvedValue([{ ...ENTRY, uploadStatus: 'uploaded' as const }]);

    expect(await replayProvisionalWrites()).toBe(0);
    expect(saveProvisional).not.toHaveBeenCalled();
  });

  it('leaves an entry that already has its row alone', async () => {
    mockList.mockResolvedValue([{ ...ENTRY, engineActivityId: 'local-existing' }]);
    expect(await replayProvisionalWrites()).toBe(0);
    expect(saveProvisional).not.toHaveBeenCalled();
  });

  it('records the row the engine joined the ride to, not the key it minted', async () => {
    mockList.mockResolvedValue([ENTRY]);
    saveProvisional.mockResolvedValueOnce('src-garmin-5101');

    expect(await replayProvisionalWrites()).toBe(1);
    expect(saveProvisional).toHaveBeenCalledWith(
      'local-deadbeef',
      ENTRY.fitPath,
      expect.anything()
    );
    expect(mockAttach).toHaveBeenCalledWith(ENTRY.id, 'src-garmin-5101');
  });

  it('writes the row of an entry whose key has no engine row', async () => {
    const keyed = { ...ENTRY, engineActivityId: 'local-existing' };
    mockList.mockResolvedValue([keyed]);
    hasActivity.mockReturnValueOnce(false);

    expect(await replayProvisionalWrites()).toBe(1);
    expect(saveProvisional).toHaveBeenCalledWith(
      'local-existing',
      ENTRY.fitPath,
      expect.anything()
    );
    expect(mockAttach).not.toHaveBeenCalled();
  });

  it('leaves the entry for the next launch when the write fails again', async () => {
    mockList.mockResolvedValue([ENTRY, MANUAL]);
    saveProvisional.mockImplementationOnce(() => {
      throw new Error('FIT unreadable');
    });
    mockAttach.mockResolvedValue(null);

    expect(await replayProvisionalWrites()).toBe(1);
    expect(mockAttach).toHaveBeenCalledTimes(1);
    expect(mockAttach).toHaveBeenCalledWith(MANUAL.id, 'local-deadbeef');
  });

  it("replays a files library's ride, which names no account", async () => {
    mockAuthMethod = 'files';
    mockSignedIn = null;
    mockLibraryId = 'lib-1';
    mockList.mockResolvedValue([{ ...ENTRY, athleteId: undefined }]);

    expect(await replayProvisionalWrites()).toBe(1);
    expect(mockAttach).toHaveBeenCalledWith(ENTRY.id, 'local-deadbeef');
  });

  it("leaves another athlete's held ride out of the signed-in athlete's library", async () => {
    mockList.mockResolvedValue([
      { ...ENTRY, athleteId: 'i100001', uploadStatus: 'localOnly' as const },
    ]);
    expect(await replayProvisionalWrites()).toBe(0);
    expect(saveProvisional).not.toHaveBeenCalled();

    mockSignedIn = 'i100001';
    expect(await replayProvisionalWrites()).toBe(1);
  });

  vaultIt('does nothing while the engine is closed', async () => {
    setReady(false);
    mockList.mockResolvedValue([ENTRY]);
    expect(await replayProvisionalWrites()).toBe(0);
    expect(saveProvisional).not.toHaveBeenCalled();
  });
});
