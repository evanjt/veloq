/**
 * Scenario: the app reads a night's sleep, resting heart rate, SDNN and body
 * mass from the phone's health store and hands one record per day to the
 * engine's platform wellness write.
 *
 * Expected behaviour: sleep stages that sum to one night belong to the day the
 * night ends, even when it spans midnight, and a night two sources both
 * recorded counts once; SDNN is handed over with its method;
 * a denied grant hands nothing over; a repeat read hands the trailing window over again;
 * what the read cannot give (sleep score, load) is never sent; a day read once
 * keeps the zone it was first cut by, so a read after a flight lands every
 * reading on the day it landed on before.
 */
import type { WellnessZoneRun } from '@/features/health/lib/platformWellness';
import {
  syncAppleWellness,
  type AppleWellnessPlatform,
  type AppleWellnessRead,
  type PlatformWellnessDay,
} from '@/features/health/lib/appleHealthWellness';

const DAY = 86400;
// 2026-03-10T00:00:00Z
const MARCH_10 = 1773100800;

function read(extra: Partial<AppleWellnessRead> = {}): AppleWellnessRead {
  return { restingHr: [], sdnn: [], bodyMass: [], sleep: [], ...extra };
}

function fixture(result: AppleWellnessRead, granted = true, since: string | null = null) {
  const written: PlatformWellnessDay[][] = [];
  const engine = {
    upsertHealthPlatformWellness: jest.fn((days: PlatformWellnessDay[]) => {
      written.push(days);
    }),
  };
  let memory = since;
  let zones: WellnessZoneRun[] | null = null;
  const store = {
    load: jest.fn(async () => memory),
    save: jest.fn(async (day: string) => {
      memory = day;
    }),
    loadZones: jest.fn(async () => zones),
    saveZones: jest.fn(async (runs: WellnessZoneRun[]) => {
      zones = runs;
    }),
  };
  const platform: AppleWellnessPlatform = {
    wellnessGranted: async () => granted,
    readWellness: jest.fn(async () => result),
  };
  return { written, engine, store, platform, since: () => memory, zones: () => zones };
}

const asleep = (startUnix: number, endUnix: number, utcOffsetSecs = 0) => ({
  startUnix,
  endUnix,
  utcOffsetSecs,
});

describe('syncAppleWellness', () => {
  it('reads from the start when a type first holds data or reaches further back than before', async () => {
    const f = fixture(
      read({ sleep: [asleep(MARCH_10 - 60 * DAY, MARCH_10 - 60 * DAY + 8 * 3600)] })
    );
    let oldest: Record<string, number> | null = { bodyMass: MARCH_10 };
    const store = {
      ...f.store,
      loadOldest: async () => oldest,
      saveOldest: jest.fn(async (next: Record<string, number>) => void (oldest = next)),
    };
    const platform = {
      ...f.platform,
      oldestWellness: async () => ({ bodyMass: MARCH_10, sleep: MARCH_10 - 60 * DAY }),
    };
    await store.save('2026-03-10');
    await syncAppleWellness(platform, f.engine, store, '2026-03-12');
    expect(platform.readWellness).toHaveBeenCalledWith({ sinceDate: null, zones: [] });
    expect(f.written.flat()).toEqual([{ date: '2026-01-09', sleepSecs: 8 * 3600 }]);
    expect(oldest).toEqual({ bodyMass: MARCH_10, sleep: MARCH_10 - 60 * DAY });

    // Nothing older now: the read is windowed again.
    await syncAppleWellness(platform, f.engine, store, '2026-03-12');
    expect(platform.readWellness).toHaveBeenLastCalledWith({ sinceDate: '2026-02-23', zones: [] });

    // An older weighing than any kept reads whole again.
    await syncAppleWellness(
      { ...platform, oldestWellness: async () => ({ bodyMass: MARCH_10 - 90 * DAY }) },
      f.engine,
      store,
      '2026-03-12'
    );
    expect(platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: null,
      zones: [{ from: '2026-01-09', to: '2026-01-09', utcOffsetSecs: 0 }],
    });
    expect(oldest).toMatchObject({ bodyMass: MARCH_10 - 90 * DAY, sleep: MARCH_10 - 60 * DAY });
  });

  it('hands steps over, the counts of one day summed', async () => {
    const f = fixture(
      read({
        steps: [
          { unix: MARCH_10 + 3600, value: 3000, utcOffsetSecs: 0 },
          { unix: MARCH_10 + 7200, value: 5412, utcOffsetSecs: 0 },
          { unix: MARCH_10 + DAY + 60, value: Number.NaN, utcOffsetSecs: 0 },
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', steps: 8412 }]);
  });

  it('sums the stages of a night that crosses midnight into the day it ends', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 2 * 3600, MARCH_10 + 3600), // 22:00 to 01:00
          asleep(MARCH_10 + 2 * 3600, MARCH_10 + 7 * 3600), // 02:00 to 07:00
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('files stages that end before midnight under the day the night ends', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 2 * 3600, MARCH_10 - 3600 - 600), // 22:00 to 22:50
          asleep(MARCH_10 - 3600 - 600, MARCH_10 - 20 * 60), // 22:50 to 23:40
          asleep(MARCH_10 - 20 * 60, MARCH_10 + 6 * 3600), // 23:40 to 06:00
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('adds a nap hours after the night to its own day', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 2 * 3600, MARCH_10 + 6 * 3600), // night to 06:00
          asleep(MARCH_10 + 14 * 3600, MARCH_10 + 15 * 3600), // nap 14:00 to 15:00
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 9 * 3600 }]);
  });

  it('counts a night recorded by two sources once', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 3600, MARCH_10 + 7 * 3600),
          asleep(MARCH_10 - 3600, MARCH_10 + 7 * 3600),
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('counts the overlap of two partly agreeing sources once', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 3600, MARCH_10 + 3 * 3600),
          asleep(MARCH_10 + 1 * 3600, MARCH_10 + 7 * 3600),
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('adds nothing for a stage inside another stage of the same night', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 3600, MARCH_10 + 7 * 3600),
          asleep(MARCH_10 + 2 * 3600, MARCH_10 + 3 * 3600),
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('sums abutting stages of one source, as they do not overlap', async () => {
    const f = fixture(
      read({
        sleep: [
          asleep(MARCH_10 - 3600, MARCH_10 + 3 * 3600),
          asleep(MARCH_10 + 3 * 3600, MARCH_10 + 7 * 3600),
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('puts a night on the local day, by the offset of the interval', async () => {
    const f = fixture(read({ sleep: [asleep(MARCH_10 - 3600, MARCH_10 + 6 * 3600, -2 * 3600)] }));
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    // Ends 06:00 UTC, which is 04:00 on the 10th at -02:00; the 23:00 start is on the 9th.
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 7 * 3600 }]);
  });

  it('stores SDNN with its method, as the day mean', async () => {
    const f = fixture(
      read({
        sdnn: [
          { unix: MARCH_10 + 100, value: 40, utcOffsetSecs: 0 },
          { unix: MARCH_10 + 200, value: 60, utcOffsetSecs: 0 },
        ],
        restingHr: [{ unix: MARCH_10 + 300, value: 52, utcOffsetSecs: 0 }],
        bodyMass: [
          { unix: MARCH_10 + 400, value: 71, utcOffsetSecs: 0 },
          { unix: MARCH_10 + 500, value: 70.5, utcOffsetSecs: 0 },
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([
      { date: '2026-03-10', hrv: 50, hrvMethod: 'sdnn', restingHr: 52, weight: 70.5 },
    ]);
  });

  it('leaves the table untouched when the grant is denied', async () => {
    const f = fixture(
      read({ restingHr: [{ unix: MARCH_10, value: 50, utcOffsetSecs: 0 }] }),
      false
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).not.toHaveBeenCalled();
    expect(f.engine.upsertHealthPlatformWellness).not.toHaveBeenCalled();
    expect(f.store.save).not.toHaveBeenCalled();
  });

  it('hands nothing over when the store holds nothing', async () => {
    const f = fixture(read());
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.engine.upsertHealthPlatformWellness).not.toHaveBeenCalled();
  });

  it('reads a trailing window before the watermark and hands a settled day over again', async () => {
    const f = fixture(read({ restingHr: [{ unix: MARCH_10, value: 50, utcOffsetSecs: 0 }] }));
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({ sinceDate: null, zones: [] });
    expect(f.since()).toBe('2026-03-11');

    // The second read finds the same day again inside the trailing window and hands it over whole.
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-02-24',
      zones: [{ from: '2026-03-10', to: '2026-03-10', utcOffsetSecs: 0 }],
    });
    expect(f.written[1]).toEqual(f.written[0]);
  });

  it('hands a day again that reached the store after a later day was read', async () => {
    const f = fixture(
      read({ bodyMass: [{ unix: MARCH_10 + 2 * DAY + 3600, value: 71, utcOffsetSecs: 0 }] })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.since()).toBe('2026-03-12');

    // The watch app syncs two earlier nights after the weigh-in was read.
    (f.platform.readWellness as jest.Mock).mockResolvedValueOnce(
      read({
        bodyMass: [{ unix: MARCH_10 + 2 * DAY + 3600, value: 71, utcOffsetSecs: 0 }],
        sleep: [asleep(MARCH_10 - 3600, MARCH_10 + 7 * 3600)],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written[1]).toEqual([
      { date: '2026-03-10', sleepSecs: 8 * 3600 },
      { date: '2026-03-12', weight: 71 },
    ]);
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-02-25',
      zones: [{ from: '2026-03-12', to: '2026-03-12', utcOffsetSecs: 0 }],
    });
  });

  it('starts a trailing read a day early, so a night begun before the window is whole', async () => {
    // Watermark 2026-03-24 reads from 2026-03-10; the night began on the evening of the 9th.
    const f = fixture(
      read({
        sleep: [asleep(MARCH_10 - 2 * 3600, MARCH_10 + 6 * 3600)],
        restingHr: [{ unix: MARCH_10 - 3600, value: 49, utcOffsetSecs: 0 }],
      }),
      true,
      '2026-03-24'
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-25');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-03-09',
      zones: [],
    });
    // The 9th is read but before the window, so only the night, filed on the 10th, is handed over.
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', sleepSecs: 8 * 3600 }]);
  });

  it('writes no sleep figure for a day the read holds no sleep for', async () => {
    const f = fixture(read({ restingHr: [{ unix: MARCH_10, value: 50, utcOffsetSecs: 0 }] }));
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written.flat()).toEqual([{ date: '2026-03-10', restingHr: 50 }]);
  });

  it('keeps today open so a day that fills later is read again', async () => {
    const f = fixture(read({ restingHr: [{ unix: MARCH_10 + DAY, value: 50, utcOffsetSecs: 0 }] }));
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-11');
    expect(f.since()).toBe('2026-03-11');
  });

  it('does not move the watermark when the engine write fails', async () => {
    const f = fixture(read({ restingHr: [{ unix: MARCH_10, value: 50, utcOffsetSecs: 0 }] }));
    f.engine.upsertHealthPlatformWellness.mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12')).rejects.toThrow(
      'disk full'
    );
    expect(f.store.save).not.toHaveBeenCalled();
  });
});

describe('syncAppleWellness across time zones', () => {
  const SYDNEY = 11 * 3600;
  const HONOLULU = -10 * 3600;
  // 07:00 on the 10th in Sydney, 20:00 on the 9th in UTC.
  const WEIGH_IN = MARCH_10 - 4 * 3600;
  // Noon on the 10th in Sydney, as the store's day total of steps sits.
  const SYDNEY_NOON = MARCH_10 + 3600;

  it('keeps a weight and the steps on the days they were first read in, after a flight', async () => {
    const f = fixture(
      read({
        bodyMass: [{ unix: WEIGH_IN, value: 71, utcOffsetSecs: SYDNEY }],
        steps: [{ unix: SYDNEY_NOON, value: 8412, utcOffsetSecs: SYDNEY }],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-10');
    expect(f.written[0]).toEqual([{ date: '2026-03-10', weight: 71, steps: 8412 }]);

    // Landed in London: the store names no zone, so the same instants come back at the phone's.
    (f.platform.readWellness as jest.Mock).mockResolvedValueOnce(
      read({
        bodyMass: [{ unix: WEIGH_IN, value: 71, utcOffsetSecs: 0 }],
        steps: [{ unix: SYDNEY_NOON, value: 8412, utcOffsetSecs: 0 }],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-11');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-02-23',
      zones: [{ from: '2026-03-10', to: '2026-03-10', utcOffsetSecs: SYDNEY }],
    });
    expect(f.written[1]).toEqual(f.written[0]);
  });

  it('keeps the day across a flight over the date line, and cuts a new day by its own zone', async () => {
    // 01:00 on the 11th in UTC: 15:00 on the 10th in Honolulu, 12:00 on the 11th in Sydney.
    const AFTERNOON = MARCH_10 + DAY + 3600;
    const f = fixture(
      read({ restingHr: [{ unix: AFTERNOON, value: 50, utcOffsetSecs: HONOLULU }] })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-10');
    expect(f.written[0]).toEqual([{ date: '2026-03-10', restingHr: 50 }]);

    // In Sydney a day later; the next morning's reading is a day the table has not held.
    const NEXT_MORNING = MARCH_10 + DAY + 23 * 3600; // 10:00 on the 12th in Sydney
    (f.platform.readWellness as jest.Mock).mockResolvedValueOnce(
      read({
        restingHr: [
          { unix: AFTERNOON, value: 50, utcOffsetSecs: SYDNEY },
          { unix: NEXT_MORNING, value: 48, utcOffsetSecs: SYDNEY },
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.written[1]).toEqual([
      { date: '2026-03-10', restingHr: 50 },
      { date: '2026-03-12', restingHr: 48 },
    ]);
    expect(f.zones()).toEqual([
      { from: '2026-03-10', to: '2026-03-10', utcOffsetSecs: HONOLULU },
      { from: '2026-03-12', to: '2026-03-12', utcOffsetSecs: SYDNEY },
    ]);
  });

  it('puts a day total the store already cut on the day it names', async () => {
    // Honolulu's 10th was held; Sydney's 11th, cut by the phone's calendar, has its noon inside it.
    const f = fixture(
      read({ restingHr: [{ unix: MARCH_10 + DAY + 3600, value: 50, utcOffsetSecs: HONOLULU }] })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-10');
    (f.platform.readWellness as jest.Mock).mockResolvedValueOnce(
      read({
        steps: [
          { unix: MARCH_10 + DAY + 3600, value: 9000, utcOffsetSecs: SYDNEY, date: '2026-03-11' },
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-11');
    expect(f.written[1]).toEqual([{ date: '2026-03-11', steps: 9000 }]);
  });

  it('holds days of one zone as one run, and a zone change as the next run', async () => {
    const f = fixture(
      read({
        restingHr: [
          { unix: MARCH_10 + 3600, value: 50, utcOffsetSecs: 0 },
          { unix: MARCH_10 + 3 * DAY + 3600, value: 49, utcOffsetSecs: 0 },
          { unix: MARCH_10 + 4 * DAY + 3600, value: 48, utcOffsetSecs: SYDNEY },
        ],
      })
    );
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-20');
    expect(f.zones()).toEqual([
      { from: '2026-03-10', to: '2026-03-13', utcOffsetSecs: 0 },
      { from: '2026-03-14', to: '2026-03-14', utcOffsetSecs: SYDNEY },
    ]);
  });

  it('records no zone when the engine write fails', async () => {
    const f = fixture(read({ restingHr: [{ unix: MARCH_10, value: 50, utcOffsetSecs: SYDNEY }] }));
    f.engine.upsertHealthPlatformWellness.mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12')).rejects.toThrow(
      'disk full'
    );
    expect(f.store.saveZones).not.toHaveBeenCalled();
  });
});
