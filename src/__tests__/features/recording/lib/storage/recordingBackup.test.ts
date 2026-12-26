import {
  buildRecordingBackup,
  saveRecordingBackup,
  loadRecordingBackup,
  clearRecordingBackup,
  adoptOwnerlessRecordingBackup,
  settleOwnerlessAdoptions,
} from '@/features/recording/lib/storage/recordingBackup';
import { restoreRecordingBackup } from '@/features/recording/lib/restoreRecordingBackup';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import type { RecordingStreams } from '@/features/recording/types';
import { useAuthStore } from '@/shared/app/AuthStore';
import * as replaceFileModule from '@/shared/native/replaceFile';
import { writeReviewedRideBackup } from '@/features/recording/lib/rideBackup';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { engine } from 'veloqrs';

jest.mock('@/shared/debug/debug', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/debug/debug', [
    () => ({
      debug: {
        log: () => {},
        warn: () => {},
        error: () => {},
        create: () => ({ log: () => {}, warn: () => {}, error: () => {} }),
      },
    }),
    () => jest.requireActual('@/shared/debug/debug'),
  ])
);

jest.mock('@/shared/storage/athleteDataFolders', () => ({
  ensureExcludedFolder: jest.fn(async (folder: string) => `/mock/docs/${folder}`),
}));

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: '/mock/docs/',
      getInfoAsync: jest.fn(async (path: string) => ({
        exists: mockFileStore.has(path),
        isDirectory: false,
      })),
      writeAsStringAsync: jest.fn(async (path: string, content: string) => {
        mockFileStore.set(path, content);
      }),
      readAsStringAsync: jest.fn(async (path: string) => {
        if (!mockFileStore.has(path)) throw new Error('ENOENT');
        return mockFileStore.get(path)!;
      }),
      readDirectoryAsync: jest.fn(async (dir: string) =>
        [...mockFileStore.keys()]
          .filter((path) => path.startsWith(dir))
          .map((path) => path.slice(dir.length))
          .filter((name) => !name.includes('/'))
      ),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        if (!mockFileStore.has(from)) throw new Error('ENOENT');
        mockFileStore.set(to, mockFileStore.get(from)!);
        mockFileStore.delete(from);
      }),
      deleteAsync: jest.fn(async (path: string) => {
        mockFileStore.delete(path);
      }),
    }),
    () => ({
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
    }),
  ])
);

const mockFileStore = new Map<string, string>();

const BACKUP_PATH = '/mock/docs/recording-drafts/recording_backup.json';

function makeStreams(): RecordingStreams {
  return {
    time: [0, 1, 2],
    latlng: [
      [47.0, 8.0],
      [47.0001, 8.0001],
      [47.0002, 8.0002],
    ],
    altitude: [400, 401, 402],
    heartrate: [],
    power: [],
    cadence: [],
    speed: [1, 1.1, 1.2],
    distance: [0, 10, 20],
  };
}

function makeState(overrides: Partial<Parameters<typeof buildRecordingBackup>[0]> = {}) {
  return {
    status: 'recording',
    activityType: 'Ride',
    mode: 'gps',
    startTime: 1_000_000,
    stopTime: null,
    pausedDuration: 5_000,
    streams: makeStreams(),
    laps: [],
    pairedEventId: null,
    lineId: null,
    _pauseStart: null,
    ...overrides,
  };
}

function makeVersionOneBackup() {
  const lap = { distance: 10, avgSpeed: 10, avgHeartrate: null, avgPower: null, avgCadence: null };
  return {
    version: 1,
    activityType: 'Ride',
    mode: 'gps',
    startTime: 1_000_000,
    pausedDuration: 4_000,
    streams: { ...makeStreams(), altitude: [400, null, 402] },
    laps: [
      { ...lap, index: 0, startTime: 0, endTime: 1 },
      { ...lap, index: 1, startTime: 1, endTime: 2 },
    ],
    pairedEventId: null,
    savedAt: 1_000_500,
  };
}

const mockFiles = new Map<string, string>();

const EDITS = {
  name: 'Canal loop',
  notes: 'Headwind home',
  reviewedType: 'Run' as const,
  trimStart: 1,
  trimEnd: 2,
};

function stoppedRide() {
  useRecordingStore.getState().startRecording('Ride', 'gps');
  useRecordingStore.getState().stopRecording();
}

afterAll(settleVariants);

describe('recordingBackup', () => {
  beforeAll(() => {
    useVariant('@/shared/debug/debug', 0);
    useVariant('expo-file-system/legacy', 0);
  });

  /**
   * Tests for crash-recovery backup storage.
   *
   * Covers: buildRecordingBackup (state snapshot → backup, ongoing-pause fold,
   * non-restorable states), save/load round-trip, and schema validation
   * (version, status, stopTime).
   */

  /** The backup a version-1 build wrote: no status, stop time, pauses or owner. */

  beforeEach(async () => {
    mockFileStore.clear();
    await AsyncStorage.clear();
    jest.restoreAllMocks();
    useAuthStore.setState({ athleteId: null });
  });

  describe('buildRecordingBackup', () => {
    it('snapshots a recording session', () => {
      const backup = buildRecordingBackup(makeState());
      expect(backup).not.toBeNull();
      expect(backup!.status).toBe('recording');
      expect(backup!.pausedDuration).toBe(5_000);
      expect(backup!.stopTime).toBeNull();
      expect(backup!.streams.time).toHaveLength(3);
      expect(backup!.savedAt).toBeGreaterThan(0);
    });

    it('carries a week plan line, and none when the ride started from none', () => {
      expect(buildRecordingBackup(makeState({ lineId: 'line-1' }))).toMatchObject({
        lineId: 'line-1',
      });
      expect(buildRecordingBackup(makeState())).not.toHaveProperty('lineId');
    });

    it('loads a line back, and a backup written before lines carries none', async () => {
      await saveRecordingBackup(buildRecordingBackup(makeState({ lineId: 'line-1' }))!);
      expect((await loadRecordingBackup())?.lineId).toBe('line-1');
      await saveRecordingBackup(buildRecordingBackup(makeState())!);
      expect((await loadRecordingBackup())?.lineId).toBeUndefined();
    });

    it('carries the fix clock offset, and none when the clocks agree', () => {
      expect(buildRecordingBackup(makeState({ fixClock: { offset: -600_000 } }))).toMatchObject({
        fixClockOffset: -600_000,
      });
      expect(buildRecordingBackup(makeState({ fixClock: { offset: 0 } }))).not.toHaveProperty(
        'fixClockOffset'
      );
    });

    it('restores the offset, so the next fix lands one second after the last', () => {
      const T = 1_700_000_000_000;
      jest.useFakeTimers({ now: T + 600_000 });
      const store = useRecordingStore.getState();
      store.reset();
      store.startRecording('Ride', 'gps');
      for (let i = 1; i <= 4; i++) {
        jest.setSystemTime(T + 600_000 + i * 1000);
        store.addGpsPoint({
          latitude: 45 + i * 0.00005,
          longitude: 10,
          altitude: 100,
          accuracy: 5,
          speed: 5,
          heading: 0,
          timestamp: T + i * 1000,
        });
      }
      const backup = buildRecordingBackup(useRecordingStore.getState())!;
      store.reset();

      restoreRecordingBackup(backup, { headless: true });
      const lastTime = useRecordingStore.getState().streams.time.at(-1)!;
      useRecordingStore.getState().addGpsPoint(
        {
          latitude: 45 + 5 * 0.00005,
          longitude: 10,
          altitude: 100,
          accuracy: 5,
          speed: 5,
          heading: 0,
          timestamp: T + 5000,
        },
        { batch: true }
      );
      const { time } = useRecordingStore.getState().streams;
      expect(time.at(-1)).toBe(lastTime + 1);
      jest.useRealTimers();
    });

    it('folds an ongoing pause into pausedDuration', () => {
      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now);
      const backup = buildRecordingBackup(
        makeState({ status: 'paused', _pauseStart: now - 30_000, pausedDuration: 5_000 })
      );
      expect(backup!.pausedDuration).toBe(35_000);
      expect(backup!.status).toBe('paused');
    });

    it('does not fold _pauseStart while recording', () => {
      const backup = buildRecordingBackup(makeState({ _pauseStart: Date.now() - 30_000 }));
      expect(backup!.pausedDuration).toBe(5_000);
    });

    it('carries stopTime for a stopped session', () => {
      const backup = buildRecordingBackup(
        makeState({ status: 'stopped', stopTime: 2_000_000, _pauseStart: null })
      );
      expect(backup!.status).toBe('stopped');
      expect(backup!.stopTime).toBe(2_000_000);
    });

    it('carries the route choice, and none when there is none', () => {
      const choice = { activityType: 'Ride', routeId: 'r1' };
      expect(buildRecordingBackup({ ...makeState(), routeChoice: choice })!.routeChoice).toEqual(
        choice
      );
      expect(buildRecordingBackup(makeState())).not.toHaveProperty('routeChoice');
      expect(buildRecordingBackup({ ...makeState(), routeChoice: null })).not.toHaveProperty(
        'routeChoice'
      );
    });

    it('returns null for idle or incomplete state', () => {
      expect(buildRecordingBackup(makeState({ status: 'idle' }))).toBeNull();
      expect(buildRecordingBackup(makeState({ activityType: null }))).toBeNull();
      expect(buildRecordingBackup(makeState({ mode: null }))).toBeNull();
      expect(buildRecordingBackup(makeState({ startTime: null }))).toBeNull();
    });
  });

  describe('where the draft is kept', () => {
    it('writes inside a folder kept out of the device backup, made before the write', async () => {
      const { ensureExcludedFolder } = jest.requireMock('@/shared/storage/athleteDataFolders');
      ensureExcludedFolder.mockClear();

      await saveRecordingBackup(buildRecordingBackup(makeState())!);

      expect(ensureExcludedFolder).toHaveBeenCalledWith('recording-drafts/');
      const written = [...mockFileStore.keys()];
      expect(written.length).toBeGreaterThan(0);
      expect(written.every((path) => path.startsWith('/mock/docs/recording-drafts/'))).toBe(true);
    });

    it('brings a draft an earlier build left loose in Documents into the folder on load', async () => {
      const backup = buildRecordingBackup(makeState())!;
      await saveRecordingBackup(backup);
      const [inFolder] = [...mockFileStore.keys()];
      const loose = `/mock/docs/${inFolder.slice(inFolder.lastIndexOf('/') + 1)}`;
      mockFileStore.set(loose, mockFileStore.get(inFolder)!);
      mockFileStore.delete(inFolder);

      expect(await loadRecordingBackup()).not.toBeNull();

      expect(mockFileStore.has(loose)).toBe(false);
      expect(mockFileStore.has(inFolder)).toBe(true);
    });
  });

  describe('the route choice in a stored backup', () => {
    it('survives a save and load, a choice of no route included', async () => {
      for (const routeId of ['r1', null]) {
        const choice = { activityType: 'Ride', routeId };
        await saveRecordingBackup({ ...buildRecordingBackup(makeState())!, routeChoice: choice });
        expect((await loadRecordingBackup())?.routeChoice).toEqual(choice);
      }
    });

    it('is dropped when malformed, and the ride still loads', async () => {
      for (const bad of [{ routeId: 'r1' }, { activityType: 'Ride', routeId: 5 }, 'r1']) {
        await saveRecordingBackup({
          ...buildRecordingBackup(makeState())!,
          routeChoice: bad,
        } as never);
        const loaded = await loadRecordingBackup();
        expect(loaded).not.toBeNull();
        expect(loaded).not.toHaveProperty('routeChoice');
      }
    });
  });

  describe('save/load round-trip', () => {
    it('does not discard a newer backup through an older alert', async () => {
      const earlier = { ...buildRecordingBackup(makeState())!, athleteId: 'i1' };
      const later = {
        ...buildRecordingBackup(makeState({ startTime: 2_000_000 }))!,
        athleteId: 'i1',
      };
      useAuthStore.setState({ athleteId: 'i1' });
      await saveRecordingBackup(earlier);
      await saveRecordingBackup(later);
      await clearRecordingBackup('i1', earlier);
      expect((await loadRecordingBackup())?.startTime).toBe(later.startTime);
    });
    it('keeps a stopped ride for its athlete when another athlete writes a backup', async () => {
      const first = { ...buildRecordingBackup(makeState({ status: 'stopped' }))!, athleteId: 'i1' };
      const second = { ...buildRecordingBackup(makeState())!, athleteId: 'i2' };
      await saveRecordingBackup(first);
      await saveRecordingBackup(second);

      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.status).toBe('stopped');
      useAuthStore.setState({ athleteId: 'i2' });
      expect((await loadRecordingBackup())?.status).toBe('recording');
    });
    it('round-trips a v2 backup', async () => {
      const backup = buildRecordingBackup(makeState())!;
      await saveRecordingBackup(backup);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);

      const loaded = await loadRecordingBackup();
      expect(loaded).not.toBeNull();
      expect(loaded!.status).toBe('recording');
      expect(loaded!.startTime).toBe(1_000_000);
      expect(loaded!.streams.latlng).toHaveLength(3);
    });

    it('restores a version-1 backup paused, as the build that wrote it did', async () => {
      mockFileStore.set(BACKUP_PATH, JSON.stringify(makeVersionOneBackup()));

      const loaded = await loadRecordingBackup();
      expect(loaded?.status).toBe('paused');
      expect(loaded?.stopTime).toBeNull();
      expect(loaded?.pauseIntervals).toEqual([]);
      expect(loaded?.athleteId).toBeUndefined();
      expect(loaded?.startTime).toBe(1_000_000);
      expect(loaded?.pausedDuration).toBe(4_000);
      expect(loaded?.streams.latlng).toEqual(makeStreams().latlng);
      expect(loaded?.streams.altitude).toEqual([400, NaN, 402]);
      expect(loaded?.laps).toEqual([
        expect.objectContaining({
          startTime: 0,
          endTime: 1,
          startIndex: 0,
          endIndex: 1,
          movingEndTime: 1,
        }),
        expect.objectContaining({
          startTime: 1,
          endTime: 2,
          startIndex: 2,
          endIndex: 2,
          movingEndTime: 2,
        }),
      ]);
    });

    it('rejects a backup of a version no build wrote', async () => {
      mockFileStore.set(BACKUP_PATH, JSON.stringify({ ...makeVersionOneBackup(), version: 5 }));
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('rejects an invalid status', async () => {
      const backup = buildRecordingBackup(makeState())!;
      mockFileStore.set(BACKUP_PATH, JSON.stringify({ ...backup, version: 2, status: 'exploded' }));
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('rejects corrupt JSON', async () => {
      mockFileStore.set(BACKUP_PATH, '{not json');
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('clears the backup file', async () => {
      await saveRecordingBackup(buildRecordingBackup(makeState())!);
      await clearRecordingBackup();
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
    });
  });

  describe('a new ride starting beside an unresolved backup', () => {
    const owned = (startTime: number, overrides = {}) => ({
      ...buildRecordingBackup(makeState({ startTime, ...overrides }))!,
      athleteId: 'i1',
    });

    beforeEach(() => {
      useAuthStore.setState({ athleteId: 'i1' });
    });

    it('keeps the earlier ride recoverable when the new ride writes its first backup', async () => {
      const interrupted = owned(1_000_000, { pausedDuration: 7_000 });
      await saveRecordingBackup(interrupted);
      await saveRecordingBackup(owned(2_000_000));

      expect((await loadRecordingBackup())?.startTime).toBe(2_000_000);
      await clearRecordingBackup('i1', owned(2_000_000));

      const offered = await loadRecordingBackup();
      expect(offered?.startTime).toBe(1_000_000);
      expect(offered?.pausedDuration).toBe(7_000);
    });

    it('does not preserve anything while the same ride keeps saving', async () => {
      await saveRecordingBackup(owned(1_000_000));
      await saveRecordingBackup(owned(1_000_000, { pausedDuration: 9_000 }));
      await clearRecordingBackup('i1', owned(1_000_000));
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('keeps the first preserved ride when a third ride starts before the second resolves', async () => {
      await saveRecordingBackup(owned(1_000_000));
      await saveRecordingBackup(owned(2_000_000));
      await saveRecordingBackup(owned(3_000_000));
      await clearRecordingBackup('i1', owned(3_000_000));
      expect((await loadRecordingBackup())?.startTime).toBe(1_000_000);
    });

    it('offers every unresolved ride in turn, oldest first, as each resolves', async () => {
      await saveRecordingBackup(owned(1_000_000, { pausedDuration: 1_000 }));
      await saveRecordingBackup(owned(2_000_000, { pausedDuration: 2_000 }));
      await saveRecordingBackup(owned(3_000_000));
      await clearRecordingBackup('i1', owned(3_000_000));

      const first = await loadRecordingBackup();
      expect(first?.startTime).toBe(1_000_000);
      expect(first?.pausedDuration).toBe(1_000);
      await clearRecordingBackup('i1', first!);

      const second = await loadRecordingBackup();
      expect(second?.startTime).toBe(2_000_000);
      expect(second?.pausedDuration).toBe(2_000);
      await clearRecordingBackup('i1', second!);

      expect(await loadRecordingBackup()).toBeNull();
    });

    it('keeps every earlier ride when several more rides start in a row', async () => {
      for (let i = 1; i <= 5; i++) await saveRecordingBackup(owned(i * 1_000_000));
      await clearRecordingBackup('i1', owned(5_000_000));
      const offered: number[] = [];
      for (;;) {
        const next = await loadRecordingBackup();
        if (!next) break;
        offered.push(next.startTime);
        await clearRecordingBackup('i1', next);
      }
      expect(offered).toEqual([1_000_000, 2_000_000, 3_000_000, 4_000_000]);
    });

    describe('when the phone clock is set while the ride records', () => {
      const T = 1_700_000_000_000;
      let phoneNow = T;
      let phoneAheadOfBoot = 0;

      beforeEach(() => {
        phoneNow = T;
        phoneAheadOfBoot = 0;
        jest.spyOn(Date, 'now').mockImplementation(() => phoneNow);
        jest.spyOn(engine, 'bootElapsedMs').mockImplementation(() => phoneNow - phoneAheadOfBoot);
        useRecordingStore.getState().reset();
      });

      afterEach(() => {
        useRecordingStore.getState().reset();
      });

      const tick = (ms: number) => {
        phoneNow += ms;
      };
      const step = (ms: number) => {
        phoneAheadOfBoot += ms;
        phoneNow += ms;
        useRecordingStore.getState().observeClock();
      };
      const saveLive = async () => {
        const backup = buildRecordingBackup(useRecordingStore.getState())!;
        await saveRecordingBackup(backup);
        return backup;
      };

      it('stays one ride, so clearing it as the save does leaves nothing to offer', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await saveLive();
        tick(10_000);
        step(5_000);
        const later = await saveLive();
        expect(later.startTime).toBe(T + 5_000);

        await clearRecordingBackup('i1', later);
        expect(await loadRecordingBackup()).toBeNull();
      });

      it('stays one ride across a step either way and a second step', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await saveLive();
        tick(10_000);
        step(-600_000);
        await saveLive();
        tick(10_000);
        step(30_000);
        const last = await saveLive();

        await clearRecordingBackup('i1', last);
        expect(await loadRecordingBackup()).toBeNull();
      });

      it('still sets aside a different ride that started at the shifted start', async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await saveLive();
        tick(10_000);
        step(5_000);
        await saveLive();
        // A ride started later whose start lands where the first ride's moved to.
        await saveRecordingBackup(owned(T + 5_000, { sessionId: T + 5_000 }));

        await clearRecordingBackup('i1', owned(T + 5_000, { sessionId: T + 5_000 }));
        expect((await loadRecordingBackup())?.sessionId).toBe(T);
      });

      it('reads a ride a build before the id saved as the ride it restores to', async () => {
        const older: Record<string, unknown> = { ...owned(T), version: 3 };
        delete older.sessionId;
        mockFileStore.set(
          '/mock/docs/recording-drafts/recording_backup_i1.json',
          JSON.stringify(older)
        );
        const loaded = await loadRecordingBackup();
        expect(loaded?.sessionId).toBe(T);
        restoreRecordingBackup(loaded!, { headless: true });
        // A restored ride takes its first look at the clocks on its next stamp.
        useRecordingStore.getState().observeClock();
        tick(10_000);
        step(5_000);
        const later = await saveLive();
        expect(later.sessionId).toBe(T);

        await clearRecordingBackup('i1', later);
        expect(await loadRecordingBackup()).toBeNull();
      });
    });

    it('writes the new ride when the file on disk is unreadable', async () => {
      mockFileStore.set('/mock/docs/recording-drafts/recording_backup_i1.json', '{cut short');
      await saveRecordingBackup(owned(2_000_000));
      expect((await loadRecordingBackup())?.startTime).toBe(2_000_000);
    });
  });

  describe('savedAt stamping', () => {
    // Restore credits the savedAt→now gap as paused time, so savedAt has to be
    // the moment of the snapshot rather than the moment recording started.
    it('stamps the snapshot with the current clock, not the start time', () => {
      const now = 1_500_000;
      jest.spyOn(Date, 'now').mockReturnValue(now);
      const backup = buildRecordingBackup(makeState({ startTime: 1_000_000 }))!;
      expect(backup.savedAt).toBe(now);
    });
  });

  it('round-trips missing altitude separately from real zero', async () => {
    const streams = makeStreams();
    streams.altitude = [NaN, 0, NaN, 2, NaN];
    const backup = buildRecordingBackup(makeState({ streams }))!;
    await saveRecordingBackup(backup);
    const restored = await loadRecordingBackup();
    expect(restored?.streams.altitude).toEqual(streams.altitude);
  });

  it.each([
    ['absent', undefined],
    ['not an array', 'truncated'],
  ])('restores a backup whose altitude is %s as missing samples', async (_label, altitude) => {
    const backup = buildRecordingBackup(makeState())!;
    await saveRecordingBackup(backup);
    const stored = JSON.parse(mockFileStore.get(BACKUP_PATH)!);
    stored.streams.altitude = altitude;
    mockFileStore.set(BACKUP_PATH, JSON.stringify(stored));
    const restored = await loadRecordingBackup();
    expect(restored?.streams.latlng).toEqual(backup.streams.latlng);
    expect(restored?.streams.altitude).toEqual([NaN, NaN, NaN]);
  });

  it('round-trips missing speed separately from real zero', async () => {
    const streams = makeStreams();
    streams.speed = [NaN, 3, 0];
    const backup = buildRecordingBackup(makeState({ streams }))!;
    await saveRecordingBackup(backup);
    const restored = await loadRecordingBackup();
    expect(restored?.streams.speed).toEqual([NaN, 3, 0]);
  });

  it.each([
    ['absent', undefined],
    ['not an array', 'truncated'],
  ])('restores a backup whose speed is %s as missing samples', async (_label, speed) => {
    const backup = buildRecordingBackup(makeState())!;
    await saveRecordingBackup(backup);
    const stored = JSON.parse(mockFileStore.get(BACKUP_PATH)!);
    stored.streams.speed = speed;
    mockFileStore.set(BACKUP_PATH, JSON.stringify(stored));
    const restored = await loadRecordingBackup();
    expect(restored?.streams.speed).toEqual([NaN, NaN, NaN]);
  });

  describe('the power stream in a stored backup', () => {
    const withPower = (version: number, power: unknown) => {
      const backup = buildRecordingBackup(makeState())!;
      mockFileStore.set(
        BACKUP_PATH,
        JSON.stringify({ ...backup, version, streams: { ...backup.streams, power } })
      );
    };

    it('reads a version-2 zero as no reading, because that build recorded both as 0', async () => {
      withPower(2, [200, 0, 180]);
      const loaded = await loadRecordingBackup();
      expect(loaded?.streams.power).toEqual([200, null, 180]);
    });

    it('keeps a 0 W reading and a missing one apart in a version-3 file', async () => {
      withPower(3, [200, 0, null]);
      const loaded = await loadRecordingBackup();
      expect(loaded?.streams.power).toEqual([200, 0, null]);
    });

    it('round-trips a saved stream with coasting and a gap', async () => {
      const backup = buildRecordingBackup(
        makeState({ streams: { ...makeStreams(), power: [150, 0, null] } })
      )!;
      await saveRecordingBackup(backup);
      const loaded = await loadRecordingBackup();
      expect(loaded?.streams.power).toEqual([150, 0, null]);
    });

    it('reads a file with no power stream as all missing', async () => {
      withPower(2, undefined);
      const loaded = await loadRecordingBackup();
      expect(loaded?.streams.power).toEqual(loaded?.streams.time.map(() => null));
    });
  });

  describe('an ownerless backup from a build before the athlete stamp', () => {
    const ATHLETE_PATH = '/mock/docs/recording-drafts/recording_backup_i1.json';

    function writeOwnerless(overrides: Record<string, unknown> = {}) {
      const backup = buildRecordingBackup(makeState({ status: 'stopped', stopTime: 1_900_000 }))!;
      mockFileStore.set(BACKUP_PATH, JSON.stringify({ ...backup, version: 2, ...overrides }));
      return backup;
    }

    it('goes to the athlete whose library it was written beside, and to nobody else', async () => {
      const backup = writeOwnerless();
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      const loaded = await loadRecordingBackup();
      expect(loaded?.athleteId).toBe('i1');
      expect(loaded?.startTime).toBe(backup.startTime);
      expect(loaded?.streams.latlng).toEqual(backup.streams.latlng);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);

      useAuthStore.setState({ athleteId: 'i2' });
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('offers a version-1 ride to the athlete whose library it was written beside', async () => {
      mockFileStore.set(BACKUP_PATH, JSON.stringify(makeVersionOneBackup()));
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      const loaded = await loadRecordingBackup();
      expect(loaded?.athleteId).toBe('i1');
      expect(loaded?.status).toBe('paused');
      expect(loaded?.startTime).toBe(1_000_000);
      expect(loaded?.stopTime).toBeNull();
      expect(loaded?.streams.latlng).toEqual(makeStreams().latlng);
      expect(loaded?.streams.time).toEqual(makeStreams().time);
      expect(JSON.parse(mockFileStore.get(ATHLETE_PATH)!).version).toBe(4);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
    });

    it('stays on disk untouched and offered to nobody when no library is named', async () => {
      writeOwnerless();
      const before = mockFileStore.get(BACKUP_PATH);
      await adoptOwnerlessRecordingBackup(async () => null);

      expect(mockFileStore.get(BACKUP_PATH)).toBe(before);
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
      useAuthStore.setState({ athleteId: 'i1' });
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('runs once, so a library named later is never handed a ride it did not record', async () => {
      writeOwnerless();
      await adoptOwnerlessRecordingBackup(async () => null);
      await adoptOwnerlessRecordingBackup(async () => 'i2');

      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);
      expect(mockFileStore.has('/mock/docs/recording-drafts/recording_backup_i2.json')).toBe(false);
    });

    it("never overwrites the athlete's own newer backup", async () => {
      writeOwnerless();
      const newer = {
        ...buildRecordingBackup(makeState({ startTime: 3_000_000 }))!,
        athleteId: 'i1',
      };
      await saveRecordingBackup(newer);
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(3_000_000);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);
    });

    it('keeps the old file when the copy cannot be written', async () => {
      writeOwnerless();
      const FileSystem = require('expo-file-system/legacy');
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async () => {
        throw new Error('ENOSPC');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
    });

    it('offers the ride to the athlete it was recorded for once a failed copy can be written again', async () => {
      const backup = writeOwnerless();
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async () => {
        throw new Error('ENOSPC');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');
      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);

      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(backup.startTime);
      useAuthStore.setState({ athleteId: 'i2' });
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('offers the ride to its athlete after a copy cut short, and never to another', async () => {
      const backup = writeOwnerless();
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async (target, data) => {
        mockFileStore.set(target, data.slice(0, 40));
        throw new Error('ENOSPC');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');
      await adoptOwnerlessRecordingBackup(async () => 'i2');
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(backup.startTime);
      useAuthStore.setState({ athleteId: 'i2' });
      expect(await loadRecordingBackup()).toBeNull();
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
    });

    it('replaces an unreadable file at the athlete path with the copy', async () => {
      const backup = writeOwnerless();
      mockFileStore.set(ATHLETE_PATH, '{"athleteId":"i1","startT');
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(backup.startTime);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
    });

    it('keeps the old file and does not settle when the copy reads back wrong', async () => {
      writeOwnerless();
      const read = jest.mocked(FileSystem.readAsStringAsync).getMockImplementation()!;
      jest.mocked(FileSystem.readAsStringAsync).mockImplementation(async (path: string) => {
        const text = await read(path);
        return path === ATHLETE_PATH ? text.slice(0, 40) : text;
      });
      try {
        await adoptOwnerlessRecordingBackup(async () => 'i1');
      } finally {
        jest.mocked(FileSystem.readAsStringAsync).mockImplementation(read);
      }

      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);
      expect(await AsyncStorage.getItem('ownerless_recording_backup_settled')).toBeNull();
    });

    it('retries for the athlete the failed copy was for, not the library named at the retry', async () => {
      writeOwnerless();
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async () => {
        throw new Error('ENOSPC');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');
      await adoptOwnerlessRecordingBackup(async () => 'i2');

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      expect(mockFileStore.has('/mock/docs/recording-drafts/recording_backup_i2.json')).toBe(false);
    });

    it('does not retry once the adoptions are settled for an account change', async () => {
      writeOwnerless();
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async () => {
        throw new Error('ENOSPC');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');
      await settleOwnerlessAdoptions();
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
    });

    it('retries when the library lookup fails, then offers the ride', async () => {
      const backup = writeOwnerless();
      await adoptOwnerlessRecordingBackup(async () => {
        throw new Error('database busy');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(backup.startTime);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
    });

    it('retries when the old file cannot be read, then offers the ride', async () => {
      const backup = writeOwnerless();
      jest.mocked(FileSystem.readAsStringAsync).mockImplementationOnce(async () => {
        throw new Error('EIO');
      });
      await adoptOwnerlessRecordingBackup(async () => 'i1');
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(backup.startTime);
    });

    it('finishes a move a kill interrupted between the copy and the delete', async () => {
      const backup = writeOwnerless();
      mockFileStore.set(ATHLETE_PATH, JSON.stringify({ ...backup, athleteId: 'i1', version: 2 }));
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
      useAuthStore.setState({ athleteId: 'i1' });
      expect((await loadRecordingBackup())?.startTime).toBe(backup.startTime);
    });

    it('asks nothing of the library at a launch with no ownerless file', async () => {
      const libraryAthlete = jest.fn(async () => 'i1');
      await adoptOwnerlessRecordingBackup(libraryAthlete);
      writeOwnerless();
      await adoptOwnerlessRecordingBackup(libraryAthlete);

      expect(libraryAthlete).not.toHaveBeenCalled();
    });

    it('leaves a file it cannot read where it is', async () => {
      mockFileStore.set(BACKUP_PATH, '{not json');
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.get(BACKUP_PATH)).toBe('{not json');
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
    });

    it('is not handed to an athlete a library is named for after the adoption was settled', async () => {
      writeOwnerless();
      const before = mockFileStore.get(BACKUP_PATH);
      await settleOwnerlessAdoptions();
      await adoptOwnerlessRecordingBackup(async () => 'i2');

      expect(mockFileStore.get(BACKUP_PATH)).toBe(before);
      expect(mockFileStore.has('/mock/docs/recording-drafts/recording_backup_i2.json')).toBe(false);
      useAuthStore.setState({ athleteId: 'i2' });
      expect(await loadRecordingBackup()).toBeNull();
    });

    describe('when a settlement marker cannot be written', () => {
      const markers = [
        'ownerless_recording_backup_settled',
        'ownerless_recordings_settled',
        'athlete_recording_backups_settled',
      ];
      let written: string[];
      const setItem = AsyncStorage.setItem as jest.Mock;
      const original = setItem.getMockImplementation();

      function failWriteOf(failing: string) {
        written = [];
        setItem.mockImplementation(async (key: string) => {
          if (key === failing) throw new Error('disk full');
          written.push(key);
        });
      }

      afterEach(() => setItem.mockImplementation(original));

      it.each(markers)('rejects on %s, so no identity change follows', async (failing) => {
        failWriteOf(failing);

        await expect(settleOwnerlessAdoptions()).rejects.toThrow('disk full');
      });

      it.each(markers)('still writes the other marker when %s fails', async (failing) => {
        failWriteOf(failing);

        await expect(settleOwnerlessAdoptions()).rejects.toThrow();

        expect(written).toEqual(markers.filter((key) => key !== failing));
      });
    });

    it('settles with no ownerless file on disk, so a later one is not adopted either', async () => {
      await settleOwnerlessAdoptions();
      writeOwnerless();
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.has(BACKUP_PATH)).toBe(true);
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
    });

    it('still adopts for the athlete whose library it was when nothing settled it first', async () => {
      writeOwnerless();
      await adoptOwnerlessRecordingBackup(async () => 'i1');

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      expect(mockFileStore.has(BACKUP_PATH)).toBe(false);
    });
  });

  describe('a backup an earlier release keyed by the athlete', () => {
    const ATHLETE_PATH = '/mock/docs/recording_backup_i1.json';
    const ATHLETE_ASIDE = '/mock/docs/recording_backup_i1.interrupted.json';
    const ATHLETE_ASIDE_1 = '/mock/docs/recording_backup_i1.interrupted.1.json';
    const LIBRARY_PATH = '/mock/docs/recording_backup_lib-9.json';

    function writeAthleteRide(path: string, startTime: number) {
      const backup = buildRecordingBackup(
        makeState({ status: 'stopped', startTime, stopTime: startTime + 600_000 })
      )!;
      mockFileStore.set(path, JSON.stringify({ ...backup, athleteId: 'i1', version: 3 }));
      return backup;
    }

    it('moves to the library it is kept under, and names that library as its owner', async () => {
      const backup = writeAthleteRide(ATHLETE_PATH, 1_000_000);
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
      const loaded = await loadRecordingBackup('lib-9');
      expect(loaded?.athleteId).toBe('lib-9');
      expect(loaded?.startTime).toBe(backup.startTime);
      expect(loaded?.streams.latlng).toEqual(backup.streams.latlng);
    });

    it('keeps the set-aside rides, offering the main one first and then each in order', async () => {
      writeAthleteRide(ATHLETE_ASIDE, 1_000_000);
      writeAthleteRide(ATHLETE_ASIDE_1, 2_000_000);
      writeAthleteRide(ATHLETE_PATH, 3_000_000);
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      const offered: number[] = [];
      for (let i = 0; i < 3; i++) {
        const loaded = await loadRecordingBackup('lib-9');
        if (loaded) offered.push(loaded.startTime);
        await clearRecordingBackup('lib-9');
      }
      expect(offered).toEqual([3_000_000, 1_000_000, 2_000_000]);
      expect(await loadRecordingBackup('lib-9')).toBeNull();
    });

    it('moves the backup when the ownerless adoption settled on an earlier build', async () => {
      await AsyncStorage.setItem('ownerless_recording_backup_settled', '1');
      writeAthleteRide(ATHLETE_PATH, 1_000_000);
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      expect((await loadRecordingBackup('lib-9'))?.startTime).toBe(1_000_000);
    });

    it('waits for a library to be named, and moves nothing into none', async () => {
      writeAthleteRide(ATHLETE_PATH, 1_000_000);
      await adoptOwnerlessRecordingBackup(async () => null);

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');
      expect((await loadRecordingBackup('lib-9'))?.startTime).toBe(1_000_000);
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
    });

    it('does not put a second copy of a ride the library already holds', async () => {
      const backup = writeAthleteRide(ATHLETE_PATH, 1_000_000);
      mockFileStore.set(
        LIBRARY_PATH,
        JSON.stringify({ ...backup, athleteId: 'lib-9', version: 3 })
      );
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(false);
      expect(mockFileStore.has('/mock/docs/recording_backup_lib-9.interrupted.json')).toBe(false);
      expect((await loadRecordingBackup('lib-9'))?.startTime).toBe(1_000_000);
    });

    it('reaches the library from the files a 0.4.0 install left on disk', async () => {
      const release040 = {
        version: 2,
        athleteId: 'i1',
        activityType: 'Ride',
        mode: 'gps',
        status: 'stopped',
        startTime: 1_000_000,
        stopTime: 1_600_000,
        pausedDuration: 0,
        pauseIntervals: [],
        streams: { ...makeStreams(), altitude: [400, null, 402] },
        laps: [],
        pairedEventId: null,
        savedAt: 1_600_500,
      };
      const encoded = '/mock/docs/recording_backup_rider%2Fone.json';
      mockFileStore.set(encoded, JSON.stringify({ ...release040, startTime: 2_000_000 }));
      await AsyncStorage.setItem('ownerless_recording_backup_settled', '1');

      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      const loaded = await loadRecordingBackup('lib-9');
      expect(loaded?.athleteId).toBe('lib-9');
      expect(loaded?.status).toBe('stopped');
      expect(loaded?.streams.latlng).toEqual(makeStreams().latlng);
      expect(mockFileStore.has(encoded)).toBe(false);
      await clearRecordingBackup('lib-9');
      // 0.4.0 kept no set-aside files, so one file gives one activity.
      expect(await loadRecordingBackup('lib-9')).toBeNull();
    });

    it('adopts only the files naming the library account and leaves the rest', async () => {
      writeAthleteRide(ATHLETE_PATH, 1_000_000);
      const other = '/mock/docs/recording_backup_i2.json';
      const backup = buildRecordingBackup(
        makeState({ status: 'stopped', startTime: 2_000_000, stopTime: 2_600_000 })
      )!;
      mockFileStore.set(other, JSON.stringify({ ...backup, athleteId: 'i2', version: 3 }));
      await adoptOwnerlessRecordingBackup(
        async () => 'lib-9',
        () => 'i2'
      );

      expect((await loadRecordingBackup('lib-9'))?.startTime).toBe(2_000_000);
      expect(mockFileStore.has(other)).toBe(false);
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      expect(await AsyncStorage.getItem('athlete_recording_backups_settled')).toBe('1');
      await adoptOwnerlessRecordingBackup(
        async () => 'lib-9',
        () => 'i1'
      );
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
    });

    it('adopts nothing when no account is recorded and the files name two athletes', async () => {
      writeAthleteRide(ATHLETE_PATH, 1_000_000);
      const other = '/mock/docs/recording_backup_i2.json';
      mockFileStore.set(other, mockFileStore.get(ATHLETE_PATH)!);
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      expect(mockFileStore.has(other)).toBe(true);
      expect(await loadRecordingBackup('lib-9')).toBeNull();
      expect(await AsyncStorage.getItem('athlete_recording_backups_settled')).toBe('1');
    });

    it('adopts nothing for a library whose account is a third athlete', async () => {
      writeAthleteRide(ATHLETE_PATH, 1_000_000);
      await adoptOwnerlessRecordingBackup(
        async () => 'lib-9',
        () => 'i3'
      );
      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      expect(await loadRecordingBackup('lib-9')).toBeNull();
    });

    it('is not moved into a library once the adoptions were settled', async () => {
      await settleOwnerlessAdoptions();
      writeAthleteRide(ATHLETE_PATH, 1_000_000);
      await adoptOwnerlessRecordingBackup(async () => 'lib-9');

      expect(mockFileStore.has(ATHLETE_PATH)).toBe(true);
      expect(mockFileStore.has(LIBRARY_PATH)).toBe(false);
    });
  });

  describe.each([null, 'rider/one'])('atomic backup for %s', (athleteId) => {
    const path = athleteId
      ? `/mock/docs/recording-drafts/recording_backup_${encodeURIComponent(athleteId)}.json`
      : BACKUP_PATH;
    const tempPath = `${path}.tmp`;

    beforeEach(() => {
      useAuthStore.setState({ athleteId });
    });

    function snapshot(startTime = 1_000_000) {
      return buildRecordingBackup(makeState({ athleteId, startTime }))!;
    }

    it('writes a complete sibling before replacing the previous snapshot', async () => {
      const earlier = snapshot();
      const later = snapshot(2_000_000);
      await saveRecordingBackup(earlier);
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async (target, data) => {
        expect(target).toBe(tempPath);
        expect(JSON.parse(mockFileStore.get(path)!)).toMatchObject(earlier);
        mockFileStore.set(target, data);
      });

      expect(await saveRecordingBackup(later)).toBe(true);
      expect(FileSystem.moveAsync).toHaveBeenLastCalledWith({ from: tempPath, to: path });
      expect(await loadRecordingBackup()).toMatchObject(later);
      expect(mockFileStore.has(tempPath)).toBe(false);
    });

    it('keeps the previous ride readable after a partial write fails and can save again', async () => {
      const earlier = snapshot();
      const later = snapshot(2_000_000);
      await saveRecordingBackup(earlier);
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async (target, data) => {
        mockFileStore.set(target, data.slice(0, 20));
        throw new Error('ENOSPC');
      });

      expect(await saveRecordingBackup(later)).toBe(false);
      expect(await loadRecordingBackup()).toMatchObject(earlier);
      expect(mockFileStore.has(tempPath)).toBe(false);
      expect(await saveRecordingBackup(later)).toBe(true);
      expect(await loadRecordingBackup()).toMatchObject(later);
    });

    it('replaces the snapshot through the atomic replace primitive', async () => {
      const replace = jest.spyOn(replaceFileModule, 'replaceFile');
      expect(await saveRecordingBackup(snapshot())).toBe(true);
      expect(replace).toHaveBeenLastCalledWith(tempPath, path);
      replace.mockRestore();
    });

    it('keeps the previous snapshot when the rename fails', async () => {
      const earlier = snapshot();
      await saveRecordingBackup(earlier);
      jest.mocked(FileSystem.moveAsync).mockRejectedValueOnce(new Error('EIO'));

      expect(await saveRecordingBackup(snapshot(2_000_000))).toBe(false);
      expect(await loadRecordingBackup()).toMatchObject(earlier);
      expect(mockFileStore.has(tempPath)).toBe(false);
    });

    it('serializes a load between saves without deleting an in-flight temporary file', async () => {
      let finishWrite!: () => void;
      const writing = new Promise<void>((resolve) => {
        finishWrite = resolve;
      });
      let signalStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async (target, data) => {
        mockFileStore.set(target, data.slice(0, 20));
        signalStarted();
        await writing;
        mockFileStore.set(target, data);
      });
      const earlier = snapshot();
      const firstSave = saveRecordingBackup(earlier);
      await started;
      const load = loadRecordingBackup();
      const later = snapshot(2_000_000);
      const secondSave = saveRecordingBackup(later);
      finishWrite();

      expect(await firstSave).toBe(true);
      expect(await load).toMatchObject(earlier);
      expect(await secondSave).toBe(true);
      expect(await loadRecordingBackup()).toMatchObject(later);
    });

    it.each([false, true])(
      'discards a stale temporary file with committed backup %s',
      async (committed) => {
        const earlier = snapshot();
        if (committed) await saveRecordingBackup(earlier);
        mockFileStore.set(tempPath, JSON.stringify({ ...snapshot(2_000_000), version: 2 }));

        const loaded = await loadRecordingBackup();
        if (committed) expect(loaded).toMatchObject(earlier);
        else expect(loaded).toBeNull();
        expect(mockFileStore.has(tempPath)).toBe(false);
      }
    );

    it.each([false, true])('clears temporary files with committed backup %s', async (committed) => {
      if (committed) await saveRecordingBackup(snapshot());
      mockFileStore.set(tempPath, '{partial');

      await clearRecordingBackup();
      await clearRecordingBackup();
      expect(mockFileStore.has(path)).toBe(false);
      expect(mockFileStore.has(tempPath)).toBe(false);
    });
  });
});

describe('reviewDraft', () => {
  beforeAll(() => {
    useVariant('@/shared/debug/debug', 1);
    useVariant('expo-file-system/legacy', 1);
  });

  /**
   * Scenario: the review edits of a stopped ride live in the recording store and
   * travel in its backup.
   *
   * Expected behaviour: only a stopped, unsaved ride takes edits. Resuming the
   * ride keeps its name and notes and drops the sport and trim chosen against
   * the shorter ride. A live ride's backup carries no edits, and a stored draft
   * with a field of the wrong shape loses that field and keeps the ride.
   */

  beforeEach(() => {
    mockFiles.clear();
    useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true });
    useRecordingStore.getState().reset();
  });

  describe('the store', () => {
    it('takes edits on a stopped ride and merges them', () => {
      stoppedRide();
      useRecordingStore.getState().editReview({ name: 'Canal loop' });
      useRecordingStore.getState().editReview({ notes: 'Headwind home' });
      expect(useRecordingStore.getState().review).toEqual({
        name: 'Canal loop',
        notes: 'Headwind home',
      });
    });

    it('refuses edits on a live ride and on a saved one', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().editReview({ name: 'Canal loop' });
      expect(useRecordingStore.getState().review).toBeNull();

      useRecordingStore.getState().stopRecording();
      const { athleteId, startTime } = useRecordingStore.getState();
      useRecordingStore.getState().markSavedToLibrary(athleteId!, startTime!);
      useRecordingStore.getState().editReview({ name: 'Canal loop' });
      expect(useRecordingStore.getState().review).toBeNull();
    });

    it('keeps the name and notes when the ride resumes, and drops the sport and trim', () => {
      stoppedRide();
      useRecordingStore.getState().editReview(EDITS);
      useRecordingStore.getState().reopenStoppedRecording();
      expect(useRecordingStore.getState().review).toEqual({
        name: 'Canal loop',
        notes: 'Headwind home',
      });
    });

    it('starts the next ride with no edits', () => {
      stoppedRide();
      useRecordingStore.getState().editReview(EDITS);
      useRecordingStore.getState().reset();
      expect(useRecordingStore.getState().review).toBeNull();
      stoppedRide();
      expect(useRecordingStore.getState().review).toBeNull();
    });
  });

  describe('the backup', () => {
    it('carries a stopped ride’s edits and no live ride’s', () => {
      stoppedRide();
      useRecordingStore.getState().editReview(EDITS);
      expect(buildRecordingBackup(useRecordingStore.getState())?.review).toEqual(EDITS);
      expect(
        buildRecordingBackup({ ...useRecordingStore.getState(), status: 'paused' })?.review
      ).toBeUndefined();
    });

    it('is not written back for a ride the library holds', async () => {
      stoppedRide();
      useRecordingStore.getState().editReview(EDITS);
      const { athleteId, startTime } = useRecordingStore.getState();
      useRecordingStore.getState().markSavedToLibrary(athleteId!, startTime!);
      expect(await writeReviewedRideBackup()).toBe(false);
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('is not written when the stopped ride has no start time to back up', async () => {
      stoppedRide();
      useRecordingStore.setState({ startTime: null });
      expect(await writeReviewedRideBackup()).toBe(false);
      expect(await loadRecordingBackup()).toBeNull();
    });

    it('drops a malformed field and keeps the ride and the rest', async () => {
      stoppedRide();
      useRecordingStore.getState().editReview(EDITS);
      await writeReviewedRideBackup();
      const path = [...mockFiles.keys()][0]!;
      const stored = JSON.parse(mockFiles.get(path)!);
      stored.review = {
        name: 42,
        notes: 'Headwind home',
        reviewedType: 'Unicycle',
        trimStart: 3,
        trimEnd: 1,
      };
      await FileSystem.writeAsStringAsync(path, JSON.stringify(stored));

      const read = await loadRecordingBackup();
      expect(read?.status).toBe('stopped');
      expect(read?.review).toEqual({ notes: 'Headwind home' });
    });
  });
});
