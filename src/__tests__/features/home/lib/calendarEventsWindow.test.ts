/**
 * Scenario: the engine stamps each calendar event's `start_date_local` as wall
 * clock read as UTC, and the read built its window from the true instant of
 * local midnight, so west of UTC today's midnight workout fell before the
 * window and east of it last evening's events fell inside.
 *
 * Expected behaviour: an event is returned for its own day and not for the day
 * either side, whatever the device timezone.
 */

import { readCalendarEvents, readPlannedWorkouts } from '@/features/home/lib/calendarEvents';
import { getEngine } from '@/shared/native/engine';
import { startDateLocalToEpochSeconds } from '@/shared/time/startDate';
import { atUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';
import { plannedEvent } from '@/__tests__/__shared__/plannedEvent';
import { FfiPlanOwner, type FfiPlannedEvent } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const EVENTS = [
  '2026-09-22T23:00:00',
  '2026-09-23T00:00:00',
  '2026-09-23T15:00:00',
  '2026-09-23T23:00:00',
  '2026-09-24T00:00:00',
];

/** The engine's `WHERE date >= ? AND date <= ?` over wall-clock stamps. */
const engine = {
  getPlannedEvents: (from: number, to: number) =>
    EVENTS.filter((start) => {
      const stamp = startDateLocalToEpochSeconds(start)!;
      return stamp >= from && stamp <= to;
    }).map((start, i) => plannedEvent({ id: i, name: start, day: start.slice(0, 10) })),
};

beforeEach(() => {
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
});

describe.each([
  ['UTC-7', -7],
  ['UTC+10', 10],
  ['UTC', 0],
])('at %s', (_zone, offset) => {
  it("returns today's events, from midnight to the last hour, and no others", () => {
    const ids = atUtcOffset(offset, () => readCalendarEvents('2026-09-23', '2026-09-23')).map(
      (e) => e.name
    );

    expect(ids).toEqual(['2026-09-23T00:00:00', '2026-09-23T15:00:00', '2026-09-23T23:00:00']);
  });

  it('spans a multi-day window inclusive of both ends', () => {
    const ids = atUtcOffset(offset, () => readCalendarEvents('2026-09-22', '2026-09-24')).map(
      (e) => e.name
    );

    expect(ids).toEqual(EVENTS);
  });
});

vaultIt(
  "leaves the athlete's own lines out of the workouts the Record screen and Insights start",
  () => {
    const { id: _sourceId, ...workout } = plannedEvent({
      id: 0,
      name: 'Easy run',
      day: '2026-09-23',
    });
    const line: FfiPlannedEvent = { ...workout, owner: FfiPlanOwner.Athlete, key: 'plan-1' };
    const source = plannedEvent({ id: 7001, name: 'Threshold', day: '2026-09-23' });
    mockGetEngine.mockReturnValue({
      getPlannedEvents: () => [source, line],
    } as unknown as ReturnType<typeof getEngine>);

    expect(readPlannedWorkouts('2026-09-23', '2026-09-23').map((e) => e.key)).toEqual(['7001']);
  }
);
