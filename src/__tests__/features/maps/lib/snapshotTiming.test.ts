/**
 * Scenario: a preview takes seconds on a real handset and nothing on that
 * handset can say which of the five stages they went to. The worker log is
 * `__DEV__`-gated, the queue trace dumps only on a wedge, and the installed
 * debug APK is embedded with `--dev false`.
 *
 * Expected behaviour: each stage is a duration in the FFI ring, which survives
 * a release build and is what the Developer Dashboard already draws. The names
 * are stable strings a reader can find in the table, and a stand-in, a flat
 * render and a drape are three of them rather than one average.
 */

import {
  SNAPSHOT_PHASES,
  SNAPSHOT_WAIT,
  recordSnapshotPhases,
  recordSnapshotTiles,
  recordSnapshotTiming,
  snapshotPhaseMetric,
} from '@/features/maps/lib/snapshotTiming';
import {
  clearFFIMetrics,
  getFFIMetrics,
  getFFIMetricsSummary,
  setAppMetricsEnabled,
} from '@/shared/debug/renderTimer';

beforeEach(() => {
  clearFFIMetrics();
  setAppMetricsEnabled(true);
});

afterAll(() => setAppMetricsEnabled(false));

describe('what reaches the ring', () => {
  it('records nothing for a start newer than its end', () => {
    // A worker reload, a requeue and a page that posts twice all produce one.
    // A negative reading pulls the mean without showing up as anything.
    recordSnapshotTiming('snapshot.test.backwards', 2_000, 1_000);

    expect(getFFIMetricsSummary()['snapshot.test.backwards']).toBeUndefined();
  });
});

describe('the four stages inside one render', () => {
  it('ignores anything the page sends that is not a duration', () => {
    // The page is a string this module builds and a WebView runs, so a stage
    // can come back as a string, a NaN or a negative and a wrong reading in
    // the table is worse than a missing one.
    const before = SNAPSHOT_PHASES.map(
      (phase) => getFFIMetricsSummary()[snapshotPhaseMetric(phase)]?.calls ?? 0
    );

    recordSnapshotPhases({ style: '40', settle: NaN, probe: -1, encode: null });
    recordSnapshotPhases(undefined);
    recordSnapshotPhases('style=40');

    expect(
      SNAPSHOT_PHASES.map((phase) => getFFIMetricsSummary()[snapshotPhaseMetric(phase)]?.calls ?? 0)
    ).toEqual(before);
  });
});

describe('with Debug Mode off', () => {
  it('leaves the ring empty from every preview recorder', () => {
    setAppMetricsEnabled(false);
    recordSnapshotTiming(SNAPSHOT_WAIT, 1000, 1500);
    recordSnapshotPhases({ style: 10, encode: 20 });
    recordSnapshotTiles({ terrain: { loaded: 3 } });
    expect(getFFIMetrics()).toEqual([]);
  });
});
