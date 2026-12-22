/**
 * Scenario: the app reads a night's sleep, resting heart rate, SDNN and body
 * mass from the phone's health store and hands one record per day to the
 * engine's platform wellness write.
 *
 * Expected behaviour: sleep stages that sum to one night belong to the day the
 * night ends, even when it spans midnight, and a night two sources both
 * recorded counts once; SDNN is handed over with its method;
 * a denied grant hands nothing over; a repeat read hands the trailing window over again;
 * what the read cannot give (sleep score, load) is never sent.
 */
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
  const store = {
    load: jest.fn(async () => memory),
    save: jest.fn(async (day: string) => {
      memory = day;
    }),
  };
  const platform: AppleWellnessPlatform = {
    wellnessGranted: async () => granted,
    readWellness: jest.fn(async () => result),
  };
  return { written, engine, store, platform, since: () => memory };
}

const asleep = (startUnix: number, endUnix: number, utcOffsetSecs = 0) => ({
  startUnix,
  endUnix,
  utcOffsetSecs,
});

describe('syncAppleWellness', () => {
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
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({ sinceDate: null });
    expect(f.since()).toBe('2026-03-11');

    // The second read finds the same day again inside the trailing window and hands it over whole.
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({ sinceDate: '2026-02-25' });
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
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({ sinceDate: '2026-02-26' });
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
