/**
 * Scenario: the app reads a night's sleep, resting heart rate, SDNN, body mass
 * and steps from the phone's health store and hands the read to the engine,
 * which composes the days.
 *
 * Expected behaviour: the read is handed over as the store gave it, with SDNN
 * as the HRV and its method; a denied grant reads nothing; a repeat read starts
 * a trailing window before the watermark and a day before that, and the store
 * is given the held zones of the days it covers while the engine is given them
 * all; the watermark and the zones the engine answers with are held, and a
 * failed write holds neither.
 */
import { WELLNESS_PAGE_DAYS } from '@/features/health/lib/platformWellness';
import type {
  PlatformWellnessRead,
  PlatformWellnessStored,
  WellnessZoneRun,
} from '@/features/health/lib/platformWellness';
import {
  syncAppleWellness,
  type AppleWellnessPlatform,
  type AppleWellnessRead,
} from '@/features/health/lib/appleHealthWellness';

const DAY = 86400;
// 2026-03-10T00:00:00Z
const MARCH_10 = 1773100800;
const SYDNEY = 11 * 3600;

function read(extra: Partial<AppleWellnessRead> = {}): AppleWellnessRead {
  return { restingHr: [], sdnn: [], bodyMass: [], sleep: [], ...extra };
}

function fixture(
  result: AppleWellnessRead,
  granted = true,
  since: string | null = null,
  held: WellnessZoneRun[] | null = null
) {
  const handed: PlatformWellnessRead[] = [];
  const answers: PlatformWellnessStored[] = [];
  const engine = {
    storeHealthPlatformReadings: jest.fn(
      async (r: PlatformWellnessRead): Promise<PlatformWellnessStored> => {
        handed.push(r);
        return answers.shift() ?? {};
      }
    ),
  };
  let memory = since;
  let zones = held;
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
  return { handed, answers, engine, store, platform, since: () => memory, zones: () => zones };
}

function shift(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

const resting = { unix: MARCH_10 + 300, value: 52, utcOffsetSecs: 0 };

describe('syncAppleWellness', () => {
  it("pages a read longer than one page, each page keeping from the last one's end", async () => {
    const f = fixture(read({ restingHr: [resting] }));
    const platform = {
      ...f.platform,
      oldestWellness: async () => ({ restingHr: MARCH_10 - 200 * DAY }),
    };
    const store = { ...f.store, loadOldest: async () => null, saveOldest: jest.fn() };
    f.answers.push({ watermark: '2025-09-01' }, { watermark: '2025-11-30' });
    await syncAppleWellness(platform, f.engine, store, '2026-03-12');
    const reads = (platform.readWellness as jest.Mock).mock.calls.map(([q]) => q);
    expect(f.handed.length).toBeGreaterThan(2);
    expect(f.handed.length).toBe(reads.length);
    expect(f.handed[0]).not.toHaveProperty('sinceDate');
    const last = f.handed.length - 1;
    expect(f.handed[last]).not.toHaveProperty('untilDate');
    f.handed.slice(0, last).forEach((page, i) => {
      const next = f.handed[i + 1];
      expect(next?.sinceDate).toBe(page.untilDate);
      // The page reads through its untilDate, a day past the last day it keeps.
      expect(reads[i].untilDate).toBe(shift(page.untilDate!, 1));
      expect(reads[i + 1].sinceDate).toBe(shift(page.untilDate!, -1));
    });
    // Each page after the first hands over the watermark the engine answered.
    expect(f.handed[1]?.watermark).toBe('2025-09-01');
    expect(f.handed[2]?.watermark).toBe('2025-11-30');
    expect(shift(f.handed[0]!.untilDate!, -WELLNESS_PAGE_DAYS)).toBe(shift(reads[0].sinceDate, 1));
  });

  it('hands the read over as the store gave it, SDNN as the HRV with its method', async () => {
    const sdnn = [
      { unix: MARCH_10 + 100, value: 40, utcOffsetSecs: 0 },
      { unix: MARCH_10 + 200, value: 60, utcOffsetSecs: 0 },
    ];
    const bodyMass = [{ unix: MARCH_10 + 400, value: 71, utcOffsetSecs: 0 }];
    const sleep = [{ startUnix: MARCH_10 - 3600, endUnix: MARCH_10 + 7 * 3600, utcOffsetSecs: 0 }];
    const steps = [{ unix: MARCH_10 + 3600, value: 8412, utcOffsetSecs: 0, date: '2026-03-10' }];
    const f = fixture(read({ restingHr: [resting], sdnn, bodyMass, sleep, steps }));
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.handed).toEqual([
      {
        restingHr: [resting],
        hrv: sdnn,
        bodyMass,
        sleep,
        steps,
        hrvMethod: 'sdnn',
        zones: [],
        today: '2026-03-12',
        scopeKinds: [],
      },
    ]);
  });

  it('hands no steps as an empty list when the store gives none', async () => {
    const f = fixture(read({ restingHr: [resting] }));
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.handed[0]?.steps).toEqual([]);
  });

  it('reads from the start when a type first holds data or reaches further back than before', async () => {
    const f = fixture(
      read({
        sleep: [
          {
            startUnix: MARCH_10 - 60 * DAY,
            endUnix: MARCH_10 - 60 * DAY + 8 * 3600,
            utcOffsetSecs: 0,
          },
        ],
      })
    );
    f.answers.push({
      watermark: '2026-01-10',
      zones: [{ from: '2026-01-09', to: '2026-01-09', utcOffsetSecs: 0 }],
    });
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
    expect(platform.readWellness).toHaveBeenCalledWith({
      sinceDate: '2026-01-08',
      untilDate: null,
      zones: [],
    });
    // A whole read is handed over with no watermark, so the engine keeps every day.
    expect(f.handed[0]).not.toHaveProperty('sinceDate');
    expect(f.handed[0]).not.toHaveProperty('watermark');
    // Nor does it move the held watermark back.
    expect(f.since()).toBe('2026-03-10');
    expect(oldest).toEqual({ bodyMass: MARCH_10, sleep: MARCH_10 - 60 * DAY });

    // Nothing older now: the read is windowed again, and the held day lies before it.
    await syncAppleWellness(platform, f.engine, store, '2026-03-12');
    expect(platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-02-23',
      untilDate: null,
      zones: [],
    });

    // An older weighing than any kept reads whole again, with every zone held.
    await syncAppleWellness(
      { ...platform, oldestWellness: async () => ({ bodyMass: MARCH_10 - 90 * DAY }) },
      f.engine,
      store,
      '2026-03-12'
    );
    expect(platform.readWellness).toHaveBeenNthCalledWith(3, {
      sinceDate: '2025-12-09',
      untilDate: '2026-03-11',
      zones: [{ from: '2026-01-09', to: '2026-01-09', utcOffsetSecs: 0 }],
    });
    expect(oldest).toMatchObject({ bodyMass: MARCH_10 - 90 * DAY, sleep: MARCH_10 - 60 * DAY });
  });

  it('leaves the table untouched when the grant is denied', async () => {
    const f = fixture(read({ restingHr: [resting] }), false);
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).not.toHaveBeenCalled();
    expect(f.engine.storeHealthPlatformReadings).not.toHaveBeenCalled();
    expect(f.store.save).not.toHaveBeenCalled();
  });

  it('hands nothing over when the store holds nothing', async () => {
    const f = fixture(read());
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.engine.storeHealthPlatformReadings).not.toHaveBeenCalled();
    expect(f.store.save).not.toHaveBeenCalled();
  });

  it('starts a trailing read a day before the window, and the engine keeps from the window', async () => {
    const f = fixture(read({ restingHr: [resting] }), true, '2026-03-24');
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-25');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-03-09',
      untilDate: null,
      zones: [],
    });
    expect(f.handed[0]).toMatchObject({
      sinceDate: '2026-03-10',
      watermark: '2026-03-24',
      today: '2026-03-25',
    });
  });

  it('gives the store the held zones the read covers, and the engine every one', async () => {
    const held = [
      { from: '2026-01-01', to: '2026-01-05', utcOffsetSecs: 0 },
      { from: '2026-03-01', to: '2026-03-20', utcOffsetSecs: SYDNEY },
    ];
    const f = fixture(read({ restingHr: [resting] }), true, '2026-03-24', held);
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-25');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-03-09',
      untilDate: null,
      zones: [{ from: '2026-03-09', to: '2026-03-20', utcOffsetSecs: SYDNEY }],
    });
    expect(f.handed[0]?.zones).toEqual(held);
  });

  it('holds the watermark and the zones the engine answers with', async () => {
    const f = fixture(read({ restingHr: [resting] }));
    const zones = [{ from: '2026-03-10', to: '2026-03-10', utcOffsetSecs: SYDNEY }];
    f.answers.push({ watermark: '2026-03-11', zones });
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.since()).toBe('2026-03-11');
    expect(f.zones()).toEqual(zones);

    // The next read is windowed from it and carries the zones held.
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).toHaveBeenLastCalledWith({
      sinceDate: '2026-02-24',
      untilDate: null,
      zones: [{ from: '2026-03-10', to: '2026-03-10', utcOffsetSecs: SYDNEY }],
    });
    expect(f.handed[1]).toMatchObject({ watermark: '2026-03-11', zones });
  });

  it('drops a held zone run dated past tomorrow or before 1970, and reads the whole history again', async () => {
    const good = { from: '2026-03-09', to: '2026-03-10', utcOffsetSecs: SYDNEY };
    const far = { from: '2026-03-11', to: '2569-03-12', utcOffsetSecs: 0 };
    const old = { from: '0008-03-10', to: '0008-03-11', utcOffsetSecs: 0 };
    const f = fixture(read({ restingHr: [resting] }), true, '2026-03-11', [good, far, old]);
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).toHaveBeenCalledWith({
      sinceDate: null,
      untilDate: null,
      zones: [good],
    });
    expect(f.handed[0]).toMatchObject({ zones: [good] });
    expect(f.handed[0]).not.toHaveProperty('sinceDate');
    expect(f.handed[0]).not.toHaveProperty('watermark');
  });

  it('keeps a zone run that ends tomorrow, and reads from the watermark', async () => {
    const edge = { from: '2026-03-12', to: '2026-03-13', utcOffsetSecs: 0 };
    const f = fixture(read({ restingHr: [resting] }), true, '2026-03-11', [edge]);
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
    expect(f.platform.readWellness).toHaveBeenCalledWith({
      sinceDate: '2026-02-24',
      untilDate: null,
      zones: [edge],
    });
  });

  it('keeps the held watermark and zones when the engine names neither', async () => {
    const f = fixture(read({ restingHr: [resting] }), true, '2026-03-20');
    await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-21');
    expect(f.store.save).not.toHaveBeenCalled();
    expect(f.store.saveZones).not.toHaveBeenCalled();
  });

  it('holds neither the watermark nor the zones when the engine write fails', async () => {
    const f = fixture(read({ restingHr: [{ ...resting, utcOffsetSecs: SYDNEY }] }));
    f.engine.storeHealthPlatformReadings.mockRejectedValueOnce(new Error('disk full'));
    await expect(syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12')).rejects.toThrow(
      'disk full'
    );
    expect(f.store.save).not.toHaveBeenCalled();
    expect(f.store.saveZones).not.toHaveBeenCalled();
  });

  describe('covering what the read asked the store for', () => {
    const holding = (names: string[]) => {
      const f = fixture(read(), true, '2026-03-11');
      const found = Object.fromEntries(names.map((n) => [n, MARCH_10 - 400 * DAY]));
      f.platform.oldestWellness = async () => found;
      return {
        ...f,
        store: {
          ...f.store,
          saveOldest: jest.fn(async () => undefined),
          // Same readings as the platform holds, so no type counts as newly widened.
          loadOldest: async () => found,
        },
      };
    };

    it('tells the engine the types when the read holds no reading', async () => {
      const f = holding(['bodyMass', 'steps']);
      await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
      expect(f.handed).toHaveLength(1);
      expect(f.handed[0]).toMatchObject({
        sinceDate: '2026-02-25',
        today: '2026-03-12',
        scopeKinds: ['weight', 'steps'],
      });
      expect(f.since()).toBe('2026-03-11');
    });

    it('covers no type the store holds nothing of, since a refused type reads empty too', async () => {
      const f = holding([]);
      await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
      expect(f.engine.storeHealthPlatformReadings).not.toHaveBeenCalled();
    });

    it('hands the covered types over beside the readings it read', async () => {
      const f = holding(['bodyMass']);
      const bodyMass = [{ unix: MARCH_10 + 3600, value: 70, utcOffsetSecs: 0 }];
      f.platform.readWellness = jest.fn(async () => read({ bodyMass }));
      await syncAppleWellness(f.platform, f.engine, f.store, '2026-03-12');
      expect(f.handed[0]).toMatchObject({ bodyMass, scopeKinds: ['weight'] });
    });
  });
});
