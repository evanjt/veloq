/**
 * Scenario: a section's record is older than the default six-month range, so the
 * section header carries a best of the range beside the record. The demo library
 * needs one section in that state.
 *
 * Expected behaviour: one hike older than the range is faster than every other
 * hike on its route by a margin the demo time stream cannot close, and the route
 * has hikes inside the range, so the range best differs from the record.
 */

import { getActivities } from '@/data/demo/fixtures';
import { DEFAULT_PERIOD, PERIOD_DAYS } from '@/shared/app/period';

const OLD_RECORD_ID = 'demo-test-10';
const MARGIN = 0.9;
const DAY_MS = 86_400_000;

type Routed = { id: string; start_date_local: string; moving_time: number; _routeId?: string };

const activities = getActivities() as unknown as Routed[];
const record = activities.find((a) => a.id === OLD_RECORD_ID);
const rivals = activities.filter((a) => a.id !== OLD_RECORD_ID && a._routeId === record?._routeId);

describe('the demo record activity older than the default range', () => {
  it('is a tracked hike with rivals on its route', () => {
    expect(record).toBeDefined();
    expect(record?._routeId).toBe('route-lauterbrunnen-hike-3');
    expect(rivals.length).toBeGreaterThan(5);
  });

  it('starts before the default range, with rivals inside it', () => {
    const rangeStart = Date.now() - PERIOD_DAYS[DEFAULT_PERIOD] * DAY_MS;
    expect(new Date(record!.start_date_local).getTime()).toBeLessThan(rangeStart);
    expect(
      rivals.filter((a) => new Date(a.start_date_local).getTime() >= rangeStart).length
    ).toBeGreaterThan(0);
  });

  it('is faster than every rival by a margin jitter cannot close', () => {
    const fastestRival = Math.min(...rivals.map((a) => a.moving_time));
    expect(record!.moving_time).toBeLessThanOrEqual(fastestRival * MARGIN);
  });
});
