import {
  SyncState,
  FfiSyncStep,
  FfiHoldCause,
  FfiTrackStep,
  type FfiTrackStage,
  type SyncStatus,
} from 'veloqrs';
import {
  formatSyncProgress,
  formatTrackProgressParts,
  formatTrackStage,
} from '@/shared/format/syncProgress';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { tilePassProgress } from '@/features/routes/lib/tilePass';
import { i18n, initialiseI18n } from '@/i18n';
import type { TFunction } from 'i18next';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

const t = ((key: string, vars?: Record<string, unknown>) =>
  vars ? `${key}:${JSON.stringify(vars)}` : key) as never;

function status(partial: Partial<SyncStatus>): SyncStatus {
  return {
    state: SyncState.Syncing,
    inFlight: 1,
    completed: 0,
    total: 9,
    ...partial,
  } as SyncStatus;
}

const tSyncProgressFormat = ((key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}:${JSON.stringify(opts)}` : key) as unknown as TFunction;

function stage(
  step: FfiTrackStep,
  completed: number,
  total: number,
  percent: number
): FfiTrackStage {
  return { step, completed, total, percent };
}

function held(resumesAtMs: number, heldCause: FfiHoldCause): FfiTrackStage {
  return { step: FfiTrackStep.Held, completed: 0, total: 0, percent: 0, resumesAtMs, heldCause };
}

afterAll(settleVariants);

describe('syncProgress', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  describe('syncProgressLine', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the engine's `completed` and `total` count sync steps, the
     * endpoints `perform_sync` walks. The line drawn over them read
     * "{{completed}} of {{total}} activities", so a fresh install still on the
     * profile step said "0 of 7 activities" and the athlete reading it concluded
     * the app was fetching seven activities and had none of them.
     *
     * Expected behaviour: the line names the step the engine says it is on, and
     * the counters beside it are never called activities.
     */

    /** `t` answers with the key and its variables, so both are assertable. */

    describe('the sync progress line', () => {
      /** The first sync after an upgrade sits on one step for minutes. */
      it('shows activities done of owed while a per-activity step runs', () => {
        expect(
          formatSyncProgress(
            status({
              step: FfiSyncStep.IntervalBodies,
              completed: 6,
              stepItemsDone: 40,
              stepItemsTotal: 250,
            }),
            t
          )
        ).toBe(
          'settings.syncStepItemsProgress:{"label":"settings.syncStep.intervalBodies","completed":6,"total":9,"itemsDone":40,"itemsTotal":250}'
        );
      });

      /** An engine newer than the bundle, the case the error banner also carries. */
      it('falls back for a step this build has no string for', () => {
        expect(formatSyncProgress(status({ step: 99 as FfiSyncStep }), t)).toBe(
          'settings.syncActivities'
        );
      });

      /** The defect itself: a step count was read as a count of activities. */
      it('never calls the step counters activities', () => {
        const lines = Object.values(FfiSyncStep)
          .filter((step): step is FfiSyncStep => typeof step === 'number')
          .map((step) => formatSyncProgress(status({ step, completed: 3 }), t));

        for (const line of lines) {
          expect(line).not.toContain('syncActivitiesProgress');
        }
      });
    });
  });
});

describe('syncProgress track formatting', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Tests for sync progress formatting utilities.
   *
   * Covers: formatTrackStage, the line every surface prints for the track work
   * the engine reports.
   */

  describe('formatTrackStage', () => {
    it('renders nothing for a download the request budget holds back', () => {
      const resumesAt = new Date('2026-10-27T05:15:00Z').getTime();
      expect(
        formatTrackStage(held(resumesAt, FfiHoldCause.Budget), tSyncProgressFormat)
      ).toBeNull();
    });
  });

  /**
   * Scenario: the banner prints its line in the athlete's language.
   *
   * Expected behaviour: the line carries one figure and one typographic
   * ellipsis. The heatmap stage message used to bring its own tile figure, so
   * the banner read "Finalising heatmap... 40%... 85%".
   */

  describe('the banner line in real copy', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    it('builds the tile pass row the sync follows with a stage message carrying no figure', () => {
      const row = tilePassProgress(40, 100, i18n.t);
      expect(row).toMatchObject({ status: 'computing', percent: 85 });
      expect(row.message).not.toMatch(/\d/);
    });

    it('starts the tile range at its floor and ends it at its ceiling', () => {
      expect(tilePassProgress(0, 100, i18n.t).percent).toBe(75);
      expect(tilePassProgress(100, 100, i18n.t).percent).toBe(100);
      expect(tilePassProgress(250, 100, i18n.t).percent).toBe(100);
      expect(tilePassProgress(50, 100, i18n.t, 50, 100).percent).toBe(75);
    });
  });

  describe('formatTrackProgressParts', () => {
    test('splits the download into its label and its count', () => {
      expect(
        formatTrackProgressParts(stage(FfiTrackStep.Downloading, 120, 148, 81), tSyncProgressFormat)
      ).toEqual({
        label: 'routesScreen.downloadingGps',
        counts: '120/148',
      });
    });

    test('has no line for a download that has not counted its tracks', () => {
      expect(
        formatTrackProgressParts(stage(FfiTrackStep.Downloading, 0, 0, 0), tSyncProgressFormat)
      ).toBeNull();
    });

    test('has no line for a held download or for the other steps', () => {
      expect(
        formatTrackProgressParts(
          held(1_700_000_000_000, FfiHoldCause.Upstream),
          tSyncProgressFormat
        )
      ).toBeNull();
      expect(
        formatTrackProgressParts(stage(FfiTrackStep.Analysing, 40, 100, 40), tSyncProgressFormat)
      ).toBeNull();
      expect(
        formatTrackProgressParts(stage(FfiTrackStep.DrawingHeatmap, 3, 9, 33), tSyncProgressFormat)
      ).toBeNull();
    });
  });
});
