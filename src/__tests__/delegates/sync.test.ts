import * as sync from '../../../modules/veloqrs/src/delegates/sync';
import * as fitness from '../../../modules/veloqrs/src/delegates/fitness';
import * as sections from '../../../modules/veloqrs/src/delegates/sections';
import * as strength from '../../../modules/veloqrs/src/delegates/strength';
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
});

/**
 * Scenario: screens read the plan, the watch and the recorder through bound namespaces.
 * Expected behaviour: each read exists as a delegate, answers its typed default while the engine
 * is closed and reaches the engine once it is open.
 */
describe('the plan, watch and recorder reads', () => {
  const call = jest.fn((..._args: unknown[]) => 'engine');
  const engine = {
    fitness: () => ({
      startableEntries: call,
      getPlanRace: call,
      getPlanReminderDays: call,
      sharePlanFile: call,
    }),
    sections: () => ({ watchPlan: call, watchSectionList: call, watchSectionSetChoice: call }),
    strength: () => ({ discardUntickedStrengthLift: call }),
    sync: () => ({ scanWatchImport: call }),
  };
  const open = {
    ready: true,
    engine,
    timed: (_n: string, run: () => unknown) => run(),
    timedAsync: (_n: string, run: () => unknown) => run(),
    write: (_n: string, run: () => void) => run(),
  } as unknown as DelegateHost;
  const closed = { ...open, ready: false } as unknown as DelegateHost;
  const owner = { tag: 'Mine' } as never;

  it('answers the closed defaults', async () => {
    expect(fitness.startableEntries(closed, '2026-01-05')).toEqual([]);
    expect(fitness.getPlanRace(closed, owner, 'k', '2026-01-05', '2026-01-05')).toBeNull();
    expect(fitness.getPlanReminderDays(closed, '2026-01-05', 7)).toEqual([]);
    expect(fitness.sharePlanFile(closed, 'a', 'b', 0 as never, true, true, 't').content).toBe('');
    await expect(sections.watchPlan(closed, 'w', 't')).resolves.toBeUndefined();
    await expect(sections.watchSectionList(closed, 'w', 1)).resolves.toEqual([]);
    expect(strength.discardUntickedStrengthLift(closed, 'x')).toBe(false);
    const scan = await sync.scanWatchImport(closed, 'p', 'd', undefined, []);
    expect(scan.imported).toBe(false);
    expect(scan.halt).toBeDefined();
  });

  it('reaches the engine when open', async () => {
    expect(fitness.startableEntries(open, 't')).toBe('engine');
    expect(fitness.getPlanRace(open, owner, 'k', 'w', 't')).toBe('engine');
    expect(fitness.getPlanReminderDays(open, 't', 7)).toBe('engine');
    expect(fitness.sharePlanFile(open, 'a', 'b', 0 as never, true, true, 't')).toBe('engine');
    await expect(sections.watchPlan(open, 'w', 't')).resolves.toBe('engine');
    await expect(sections.watchSectionList(open, 'w', 1)).resolves.toBe('engine');
    sections.watchSectionSetChoice(open, 's', undefined);
    expect(strength.discardUntickedStrengthLift(open, 'x')).toBe('engine');
    await expect(sync.scanWatchImport(open, 'p', 'd', undefined, [])).resolves.toBe('engine');
  });
});
