/**
 * Scenario: the preview render queue stops moving on a release build, where
 * every existing log in the pool has been stripped.
 * Expected behaviour: the last few dozen queue events survive in memory and
 * come out as one report the moment the watchdog has held long enough for the
 * queue to be wedged rather than busy.
 */

import {
  HOLDS_BEFORE_REPORT,
  createSnapshotQueueTrace,
  holdShouldReport,
  publishSnapshotQueueTrace,
  readSnapshotQueueReport,
  unpublishSnapshotQueueShape,
} from '@/features/maps/lib/snapshotQueueTrace';

describe('snapshotQueueTrace', () => {
  it('keeps the most recent events and drops the oldest', () => {
    const trace = createSnapshotQueueTrace(3);

    trace.record({ kind: 'enqueue', activityId: 'a1' }, 1_000);
    trace.record({ kind: 'enqueue', activityId: 'a2' }, 1_001);
    trace.record({ kind: 'enqueue', activityId: 'a3' }, 1_002);
    trace.record({ kind: 'start', activityId: 'a1', workerId: 0 }, 1_003);

    expect(trace.events().map((event) => event.activityId)).toEqual(['a2', 'a3', 'a1']);
  });

  it('reports a run of holds exactly once', () => {
    const reported = [];
    for (let holds = 1; holds <= HOLDS_BEFORE_REPORT * 3; holds++) {
      if (holdShouldReport(holds)) reported.push(holds);
    }

    expect(reported).toEqual([HOLDS_BEFORE_REPORT]);
  });

  it('does not report a hold or two, which is a busy pool rather than a stuck one', () => {
    expect(holdShouldReport(1)).toBe(false);
    expect(holdShouldReport(HOLDS_BEFORE_REPORT - 1)).toBe(false);
  });
});

describe('the published queue trace', () => {
  beforeEach(() => publishSnapshotQueueTrace(null));

  it('keeps the events after the pool goes away, so a stall can be read from another screen', () => {
    const trace = createSnapshotQueueTrace();
    trace.record({ kind: 'watchdogHeld', detail: 'worker rendering' }, 1_000);
    publishSnapshotQueueTrace(trace, () => ({ queued: 2, inFlight: 1 }));

    unpublishSnapshotQueueShape(trace);

    const report = readSnapshotQueueReport() as string;
    expect(report).toContain('watchdogHeld');
    expect(report).toContain('2 queued, 1 in flight');
  });

  it('does not let a replaced pool unpublish its successor', () => {
    const older = createSnapshotQueueTrace();
    const newer = createSnapshotQueueTrace();
    newer.record({ kind: 'enqueue', activityId: 'b2' }, 1_000);
    publishSnapshotQueueTrace(older, () => ({ queued: 0, inFlight: 0 }));
    publishSnapshotQueueTrace(newer, () => ({ queued: 4, inFlight: 0 }));

    unpublishSnapshotQueueShape(older);

    expect(readSnapshotQueueReport()).toContain('4 queued');
  });
});
