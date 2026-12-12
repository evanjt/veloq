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
import { IDLE_EXTENDED_FETCH, isExtendedFetchRunning } from '@/shared/app/extendedFetch';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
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
      vaultIt('names the step the engine is on, with the step count beside it', () => {
        expect(formatSyncProgress(status({ step: FfiSyncStep.Athlete, completed: 0 }), t)).toBe(
          'settings.syncStepProgress:{"label":"settings.syncStep.athlete","completed":0,"total":9}'
        );
      });

      vaultIt('names every step the engine can report', () => {
        const named = Object.values(FfiSyncStep)
          .filter((step): step is FfiSyncStep => typeof step === 'number')
          .map((step) => formatSyncProgress(status({ step }), t));

        expect(named).toEqual([
          'settings.syncStepProgress:{"label":"settings.syncStep.athlete","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.sportSettings","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.wellness","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.census","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.activities","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.curves","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.intervalBodies","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.remainingActivities","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.firstActivities","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.recordActivities","completed":0,"total":9}',
          'settings.syncStepProgress:{"label":"settings.syncStep.calendar","completed":0,"total":9}',
        ]);
      });

      /** A window sync declares one step, and "1 of 1" is noise, not progress. */
      vaultIt('drops the fraction from a single-step run', () => {
        expect(formatSyncProgress(status({ step: FfiSyncStep.Activities, total: 1 }), t)).toBe(
          'settings.syncStep.activities'
        );
      });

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

      vaultIt('keeps the step line when the step owes no activities', () => {
        expect(
          formatSyncProgress(
            status({
              step: FfiSyncStep.IntervalBodies,
              completed: 6,
              stepItemsDone: 0,
              stepItemsTotal: 0,
            }),
            t
          )
        ).toBe(
          'settings.syncStepProgress:{"label":"settings.syncStep.intervalBodies","completed":6,"total":9}'
        );
      });

      vaultIt('says a sync is running before the first step begins', () => {
        expect(formatSyncProgress(status({ total: 0 }), t)).toBe('settings.syncActivities');
        expect(formatSyncProgress(null, t)).toBe('settings.syncActivities');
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

  vaultDescribe('syncProgress', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    describe('useSyncDateRange', () => {
      beforeEach(() => {
        useSyncDateRange.setState({
          extendedFetch: IDLE_EXTENDED_FETCH,
        });
      });

      it('reports the widened range running once the engine accepts the window', () => {
        const state = useSyncDateRange.getState();
        state.expandRange('2020-01-01', state.newest);
        expect(isExtendedFetchRunning(useSyncDateRange.getState().extendedFetch)).toBe(false);

        useSyncDateRange.getState().windowAccepted();
        expect(isExtendedFetchRunning(useSyncDateRange.getState().extendedFetch)).toBe(true);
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
    vaultIt('shows the download with its count and its own percent', () => {
      const result = formatTrackStage(
        stage(FfiTrackStep.Downloading, 5, 10, 50),
        tSyncProgressFormat
      )!;
      expect(result.icon).toBe('download-outline');
      expect(result.percent).toBe(50);
      expect(result.countText).toBe('5/10');
      expect(result.indeterminate).toBe(false);
      expect(result.text).toBe(
        'cache.stageProgress:{"stage":"routesScreen.downloadingGps","percent":"50%"}'
      );
    });

    vaultIt(
      'shows a download that has not counted its tracks as indeterminate, with no count',
      () => {
        const result = formatTrackStage(
          stage(FfiTrackStep.Downloading, 0, 0, 0),
          tSyncProgressFormat
        )!;
        expect(result.indeterminate).toBe(true);
        expect(result.countText).toBeNull();
        expect(result.text).toBe('routesScreen.downloadingGps');
      }
    );

    vaultIt('shows detection with its weighted percent and no count', () => {
      const result = formatTrackStage(
        stage(FfiTrackStep.Analysing, 3, 8, 30),
        tSyncProgressFormat
      )!;
      expect(result.icon).toBe('map-marker-path');
      expect(result.percent).toBe(30);
      expect(result.countText).toBeNull();
      expect(result.indeterminate).toBe(false);
    });

    vaultIt('shows detection before its first figure as indeterminate', () => {
      const result = formatTrackStage(stage(FfiTrackStep.Analysing, 0, 0, 0), tSyncProgressFormat)!;
      expect(result.indeterminate).toBe(true);
      expect(result.text).toBe('cache.analyzingRoutes');
    });

    it('renders nothing for a download the request budget holds back', () => {
      const resumesAt = new Date('2026-10-27T05:15:00Z').getTime();
      expect(
        formatTrackStage(held(resumesAt, FfiHoldCause.Budget), tSyncProgressFormat)
      ).toBeNull();
    });

    vaultIt('renders nothing for a wait intervals.icu asked for either', () => {
      const resumesAt = new Date('2026-10-27T05:15:00Z').getTime();
      expect(
        formatTrackStage(held(resumesAt, FfiHoldCause.Upstream), tSyncProgressFormat)
      ).toBeNull();
    });

    vaultIt('renders nothing for a wait the shared pool asked for', () => {
      const resumesAt = new Date('2026-10-27T05:15:00Z').getTime();
      expect(formatTrackStage(held(resumesAt, FfiHoldCause.Pool), tSyncProgressFormat)).toBeNull();
    });

    vaultIt('shows the heatmap pass with no count', () => {
      const result = formatTrackStage(
        stage(FfiTrackStep.DrawingHeatmap, 40, 100, 40),
        tSyncProgressFormat
      )!;
      expect(result.countText).toBeNull();
      expect(result.percent).toBe(40);
      expect(result.indeterminate).toBe(false);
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

    const percentSigns = (line: string) => line.split('%').length - 1;

    vaultIt('prints one percentage for the heatmap stage', () => {
      const line = formatTrackStage(stage(FfiTrackStep.DrawingHeatmap, 40, 100, 40), i18n.t)!.text;
      expect(percentSigns(line)).toBe(1);
      expect(line).toBe('Finalising heatmap… 40%');
      expect(line).not.toContain('...');
    });

    vaultIt('prints the stage alone, with no figure, before any progress', () => {
      const line = formatTrackStage(stage(FfiTrackStep.Analysing, 0, 0, 0), i18n.t)!.text;
      expect(percentSigns(line)).toBe(0);
      expect(line).toBe(i18n.t('cache.analyzingRoutes'));
    });

    vaultIt('prints the download figure once', () => {
      const line = formatTrackStage(stage(FfiTrackStep.Downloading, 3, 12, 25), i18n.t)!.text;
      expect(percentSigns(line)).toBe(1);
      expect(line).toBe('Downloading tracks… 25%');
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
