import { getRoutesStatusData } from '../../../modules/veloqrs/src/delegates/routesStatus';
import type { DelegateHost } from '../../../modules/veloqrs/src/delegates/host';
import { routesStatus } from '../__shared__/routesStatusStub';
import {
  FfiCutoverPhase,
  FfiDetectionStatus,
  FfiElevationBackfillPhase,
  FfiStreamBackfillPhase,
} from '../../../modules/veloqrs/src/generated/veloqrs';

jest.mock('../../../modules/veloqrs/src/generated/veloqrs', () => ({
  ...jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs'),
  getRoutesStatusData: () => mockStatus(),
}));

const mockStatus = jest.fn();

const host = {
  ready: true,
  timed: <T>(_name: string, run: () => T) => run(),
} as unknown as DelegateHost;

/** The bundle as the engine answers it, every phase and status an enum. */
function crossed(cutover = FfiCutoverPhase.Idle) {
  const status = routesStatus({});
  return {
    ...status,
    detectionOutcome: FfiDetectionStatus.Complete,
    stream: { ...status.stream, phase: FfiStreamBackfillPhase.AwaitingConsent },
    elevation: { ...status.elevation, phase: FfiElevationBackfillPhase.Waiting },
    cutover: { phase: cutover, running: false },
  };
}

/**
 * Scenario: the engine answers its phases and the last detect's outcome as
 * enums, and the screens name them as words.
 *
 * Expected behaviour: each reaches the surfaces as itself. A failure after the
 * cutover's apply read as idle would say nothing at all.
 */

describe('the routes status across the bridge', () => {
  it('names each phase and the last outcome', () => {
    mockStatus.mockReturnValue(crossed(FfiCutoverPhase.FailedAfterApply));
    const status = getRoutesStatusData(host);
    expect(status?.cutover.phase).toBe('failed_after_apply');
    expect(status?.stream.phase).toBe('awaiting_consent');
    expect(status?.elevation.phase).toBe('waiting');
    expect(status?.detectionOutcome).toBe('complete');
  });
});

vaultDescribe('routesStatusShape', () => {
  /**
   * Scenario: the routes status bundle is polled on a timer.
   *
   * Expected behaviour: it carries only figures a follower reads. The tile pass
   * reads its own progress, so the bundle holds no tile counts.
   */

  describe('the routes status bundle', () => {
    it('carries no tile counts', () => {
      mockStatus.mockReturnValue({ ...crossed(), heatmapTiles: [3, 9] });
      expect(getRoutesStatusData(host)).not.toHaveProperty('heatmapTiles');
    });
  });
});
