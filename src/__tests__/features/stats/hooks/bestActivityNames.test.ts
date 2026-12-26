/**
 * Scenario: the Best Efforts read names the activity holding each best, with
 * its start stored as the wall clock stamped as UTC.
 *
 * Expected behaviour: a row carries that name and the start's own calendar day,
 * whatever the device's zone, and a best whose activity the device does not
 * hold carries none, so the row reads as not cached.
 */

import {
  bestEffortsOf,
  climbBestsOf,
  newBestSectionsOf,
  wallClockNowMs,
} from '@/features/stats/hooks/useSeasonBests';
import { initialiseI18n } from '@/i18n';
import { FfiBestEffortKind, type BestEffortsData } from 'veloqrs';
import type { TFunction } from 'i18next';
import { atUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';

const t = ((key: string) => key) as unknown as TFunction;

/** 2026-03-01T23:30:00 stamped as UTC: the next day when read locally east of UTC. */
const LATE_START = 1_772_407_800;

const read = {
  sports: [
    {
      sport: 'Run',
      held: true,
      fetched: true,
      efforts: [
        {
          kind: FfiBestEffortKind.Distance,
          checkpoint: 5000,
          value: 4.2,
          time: 1190,
          activityId: 'lake-loop',
          activity: { activityId: 'lake-loop', name: 'Lakeside tempo', date: LATE_START },
        },
        {
          kind: FfiBestEffortKind.Distance,
          checkpoint: 10000,
          value: 4,
          time: 2500,
          activityId: 'far-away',
          activity: undefined,
        },
        {
          kind: FfiBestEffortKind.HalfMarathon,
          checkpoint: 21097.5,
          value: undefined,
          time: undefined,
          activityId: undefined,
          activity: undefined,
        },
      ],
    },
  ],
  climbing: [
    {
      sport: 'Run',
      owed: 0,
      sourceExcluded: 0,
      bests: [
        {
          label: '15s',
          windowS: 15,
          vam: 1800,
          wattsPerKg: 4.9,
          activityId: 'quarry',
          activity: { activityId: 'quarry', name: 'Quarry repeats', date: LATE_START },
        },
        { label: '5m', windowS: 300, vam: 900, wattsPerKg: 2.4, activityId: 'gone' },
      ],
    },
  ],
} as unknown as BestEffortsData;

/** The clock the best-effort rows are read against, fixed so a time since a start is stable. */
const NOW_MS = Date.UTC(2026, 8, 20, 12);

describe('the activity a best names', () => {
  it('carries the name and the start day of a pace best', () => {
    const [fiveK] = bestEffortsOf(read, 'Running', t, NOW_MS);

    expect(fiveK.activity).toEqual({ name: 'Lakeside tempo', date: '2026-03-01' });
  });

  it.each([10, -8])('keeps the start day on a device at UTC%+d', (offsetHours) => {
    const [fiveK] = atUtcOffset(offsetHours, () => bestEffortsOf(read, 'Running', t, NOW_MS));

    expect(fiveK.activity?.date).toBe('2026-03-01');
  });

  it('names nothing for a best the device does not hold, and nothing for no best', () => {
    const [, tenK, half] = bestEffortsOf(read, 'Running', t, NOW_MS);

    expect(tenK.activityId).toBe('far-away');
    expect(tenK.activity).toBeUndefined();
    expect(half.activity).toBeUndefined();
  });

  it('carries the name and start day of a climbing best', () => {
    const [short, long] = climbBestsOf(read, 'Running', NOW_MS);

    expect(short.activity).toEqual({ name: 'Quarry repeats', date: '2026-03-01' });
    expect(long.activity).toBeUndefined();
  });
});

describe('the age of a new best', () => {
  beforeAll(async () => {
    await initialiseI18n();
  });

  it('reads the wall-clock start against the wall clock, whatever the device zone', () => {
    // 07:00 local on the 21st, stamped as UTC, read at 09:00 local on a UTC+10 device.
    const start = Date.UTC(2026, 8, 21, 7) / 1000;
    const newRun = {
      sports: [
        {
          sport: 'Run',
          held: true,
          fetched: true,
          efforts: [
            {
              kind: FfiBestEffortKind.Distance,
              checkpoint: 5000,
              value: 4.2,
              time: 1190,
              isNew: true,
              activityId: 'dawn',
              activity: { activityId: 'dawn', name: 'Dawn run', date: start },
            },
          ],
        },
      ],
      climbing: [],
    } as unknown as BestEffortsData;
    const deviceNow = Date.UTC(2026, 8, 20, 23);

    const [fiveK] = atUtcOffset(
      10,
      () => bestEffortsOf(newRun, 'Running', t, wallClockNowMs()),
      deviceNow
    );

    expect(fiveK.activity?.date).toMatch(/2 hours/);
  });
});

describe('the sections a new best sits in', () => {
  const sports = (flags: Record<string, boolean>) =>
    Object.entries(flags).map(([sport, isNew]) => ({
      sport,
      fetched: true,
      efforts: [{ kind: FfiBestEffortKind.Distance, checkpoint: 5000, isNew }],
    }));
  const readOf = (flags: Record<string, boolean>, climbNew: boolean) =>
    ({
      sports: sports(flags),
      climbing: [
        { sport: 'Run', owed: 0, sourceExcluded: 0, bests: [{ windowS: 15, isNew: climbNew }] },
      ],
    }) as unknown as BestEffortsData;

  it('names each section with a new best, in the order the page draws them', () => {
    const data = readOf({ Ride: false, Run: true, Swim: false }, true);

    expect(newBestSectionsOf(data, true)).toEqual(['running', 'climbing']);
  });

  it('leaves climbing out while the page hides it, and names none when nothing is new', () => {
    const running = readOf({ Ride: false, Run: true, Swim: false }, true);
    const none = readOf({ Ride: false, Run: false, Swim: false }, false);

    expect(newBestSectionsOf(running, false)).toEqual(['running']);
    expect(newBestSectionsOf(none, true)).toEqual([]);
  });
});
