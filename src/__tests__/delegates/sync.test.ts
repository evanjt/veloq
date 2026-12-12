import * as sync from '../../../modules/veloqrs/src/delegates/sync';
import {
  syncPowerCurve,
  syncTimeStreams,
  syncActivityDetail,
} from '../../../modules/veloqrs/src/delegates/sync';
import type { DelegateHost } from '../../../modules/veloqrs/src/delegates/host';
import { FfiStartOutcome, isRetryableStart, hasStarted } from 'veloqrs';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

function fixture(setBackfillCapLifted: jest.Mock) {
  const host = {
    ready: true,
    engine: { sync: () => ({ setBackfillCapLifted }) },
    write: (_name: string, run: () => void) => run(),
  } as unknown as DelegateHost;
  return host;
}

function host(ready: boolean, answer: unknown): DelegateHost {
  return {
    ready,
    timed: (_label: string, run: () => unknown) => run(),
    notify: jest.fn(),
    engine: {
      sync: () => ({
        syncPowerCurve: () => answer,
        syncTimeStreams: () => answer,
        syncActivityDetail: () => answer,
      }),
    },
  } as unknown as DelegateHost;
}

afterAll(settleVariants);

describe('setBackfillCapLifted', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the Developer Dashboard's switch lifts the backfill's daily cap by
   * calling the sync delegate. The delegate is the one owner of the call on
   * SyncManager, so a missing export or a call on the wrong object fails here.
   *
   * Expected behaviour: the delegate calls SyncManager.setBackfillCapLifted once
   * with the flag, and a refusal from the engine reaches the caller.
   */

  describe('setBackfillCapLifted', () => {
    it('passes the flag to SyncManager once', () => {
      const setBackfillCapLifted = jest.fn();

      sync.setBackfillCapLifted(fixture(setBackfillCapLifted), true);

      expect(setBackfillCapLifted).toHaveBeenCalledTimes(1);
      expect(setBackfillCapLifted).toHaveBeenCalledWith(true);
    });

    it('passes the restore through as false', () => {
      const setBackfillCapLifted = jest.fn();

      sync.setBackfillCapLifted(fixture(setBackfillCapLifted), false);

      expect(setBackfillCapLifted).toHaveBeenCalledWith(false);
    });

    it('lets a refusal from the engine reach the caller', () => {
      const setBackfillCapLifted = jest.fn(() => {
        throw new Error('not a personal key');
      });

      expect(() => sync.setBackfillCapLifted(fixture(setBackfillCapLifted), true)).toThrow(
        'not a personal key'
      );
    });
  });
});

describe('onDemandFetchOutcome', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: a screen asks Rust for a power curve, a body or a set of time
   * streams. The request is refused for one of two opposite reasons: the same
   * key is already being fetched, so the next ask succeeds the moment it lands,
   * or there is no credential, so no amount of asking produces one. Both used to
   * reach TypeScript as `false`.
   *
   * Expected behaviour: the delegates carry the verdict, and only the one worth
   * retrying reads as retryable.
   */

  test('a busy key is retryable and a missing credential is not', () => {
    const busy = syncPowerCurve(host(true, { outcome: FfiStartOutcome.Busy }), 'Ride', 90);
    const unconfigured = syncPowerCurve(
      host(true, { outcome: FfiStartOutcome.NotConfigured }),
      'Ride',
      90
    );

    expect(busy).toEqual({ outcome: FfiStartOutcome.Busy });
    expect(isRetryableStart(busy)).toBe(true);
    expect(unconfigured).toEqual({ outcome: FfiStartOutcome.NotConfigured });
    expect(isRetryableStart(unconfigured)).toBe(false);
  });

  vaultTest('a backed-off key carries its retry time through the delegate', () => {
    const held = { outcome: FfiStartOutcome.Held, retryAtMs: 1_500_000 };
    expect(syncPowerCurve(host(true, held), 'Ride', 90)).toEqual(held);
  });

  test('an engine that is not open yet says so rather than refusing', () => {
    const outcome = syncActivityDetail(host(false, FfiStartOutcome.Started), 'a1');

    expect(outcome).toEqual({ outcome: FfiStartOutcome.NotReady });
    expect(isRetryableStart(outcome)).toBe(true);
  });

  test('an empty list of time streams is no work, not a refusal to do it', () => {
    const outcome = syncTimeStreams(host(true, { outcome: FfiStartOutcome.Started }), []);

    expect(outcome).toEqual({ outcome: FfiStartOutcome.NotOwed });
    expect(isRetryableStart(outcome)).toBe(false);
    expect(hasStarted(outcome)).toBe(false);
  });

  vaultTest('a started fetch reads as started', () => {
    expect(
      hasStarted(syncTimeStreams(host(true, { outcome: FfiStartOutcome.Started }), ['a1']))
    ).toBe(true);
  });
});
