/**
 * Scenario: the section card lists a direction's five best efforts and pins the selected effort
 * as a sixth row when it ranks lower.
 *
 * Expected behaviour: the rows keep the engine's order, the selected effort inside the five is
 * not repeated, one outside them is appended with its own rank, and an unranked one is not.
 */
import type { FfiSectionBestEffort, FfiSectionChartPoint } from 'veloqrs';

import { bestEffortRows } from '@/features/routes/lib/sectionBestEfforts';

const effort = (rank: number, overrides: Partial<FfiSectionBestEffort> = {}) =>
  ({
    rank,
    activityId: `a${rank}`,
    lapId: `l${rank}`,
    activityName: `Ride ${rank}`,
    activityDate: 1_700_000_000 + rank,
    timeSecs: 100 + rank,
    speed: 10,
    avgHr: null,
    avgPower: null,
    isRecord: rank === 1,
    estimated: false,
    ...overrides,
  }) as unknown as FfiSectionBestEffort;

const point = (rank: number | undefined, direction = 'same') =>
  ({
    lapId: `l${rank}`,
    activityId: `a${rank}`,
    activityName: `Ride ${rank}`,
    activityDate: 1_700_000_000 + (rank ?? 0),
    speed: 9,
    sectionTime: 100 + (rank ?? 0),
    direction,
    isBest: false,
    avgPower: 180,
    rank,
    estimated: false,
  }) as unknown as FfiSectionChartPoint;

const five = [1, 2, 3, 4, 5].map((rank) => effort(rank));

describe('bestEffortRows', () => {
  it('keeps the engine order and marks nothing pinned with no selection', () => {
    const rows = bestEffortRows(five, null, []);

    expect(rows.map((row) => row.effort.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.every((row) => !row.pinned)).toBe(true);
  });

  it('does not repeat a selected effort that is inside the five', () => {
    const rows = bestEffortRows(five, { activityId: 'a3', lapId: 'l3' }, [point(3)]);

    expect(rows).toHaveLength(5);
  });

  it('pins a selected effort outside the five as a sixth row with its own rank', () => {
    const rows = bestEffortRows(five, { activityId: 'a6', lapId: 'l6' }, [point(6)]);

    expect(rows).toHaveLength(6);
    expect(rows[5]).toMatchObject({
      pinned: true,
      effort: { rank: 6, lapId: 'l6', timeSecs: 106 },
    });
  });

  it('finds the pinned effort by its lap when an activity ran the section twice', () => {
    const second = { ...point(8), activityId: 'a6', lapId: 'l8' } as FfiSectionChartPoint;
    const rows = bestEffortRows(five, { activityId: 'a6', lapId: 'l8' }, [point(6), second]);

    expect(rows[5]?.effort.lapId).toBe('l8');
  });

  it('pins nothing for an effort that carries no rank or is not on the chart', () => {
    expect(
      bestEffortRows(five, { activityId: 'a9', lapId: 'l9' }, [point(undefined)])
    ).toHaveLength(5);
    expect(bestEffortRows(five, { activityId: 'zz', lapId: 'zz' }, [])).toHaveLength(5);
  });

  it('does not pin an effort from the other direction', () => {
    const rows = bestEffortRows(
      five,
      { activityId: 'a6', lapId: 'l6' },
      [point(6, 'reverse')],
      'forward'
    );

    expect(rows).toHaveLength(5);
  });

  it('is empty for a direction with no efforts', () => {
    expect(bestEffortRows([], null, [])).toEqual([]);
  });
});
