import React from 'react';
import { render, act, fireEvent } from '@testing-library/react-native';
import { SyncRangePanel } from '@/features/settings/components/SyncRangePanel';
import { Alert } from 'react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { getEngine } from '@/shared/native/engine';
import { TRACK_STAGE_REREAD_MS } from '@/shared/native/useSyncStatus';
import { SyncState, FfiTrackStep, type SyncStatus, type FfiTrackStage } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts ? `${key}:${JSON.stringify(opts)}` : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { count?: number; activities?: number }) => {
          const n = options?.count ?? options?.activities;
          return n === undefined ? key : `${key}:${n}`;
        },
      }),
    }),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/features/maps', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps', [
    () => ({
      mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
        .mapDataLicenceEntries,
      TimelineSlider: () => null,
    }),
    () => {
      const { View } = require('react-native');
      return {
        mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
          .mapDataLicenceEntries,
        TimelineSlider: (props: {
          onRangeChange: (start: Date, end: Date) => void;
          resetKey?: number;
          startLabelDate?: Date;
        }) => {
          mockSliderRangeChange = props.onRangeChange;
          mockResetKeys.push(props.resetKey);
          mockStartLabelDate = props.startLabelDate;
          return <View testID="timeline-slider" />;
        },
      };
    },
    () => ({
      ...jest.requireActual('@/shared/format/syncProgress'),
      mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
        .mapDataLicenceEntries,
      TimelineSlider: () => null,
    }),
  ])
);

jest.mock('@/features/activity/hooks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity/hooks', [
    () => ({
      useActivityBoundsCache: () => ({
        cacheStats: { totalActivities: 120, oldestDate: null, newestDate: null },
        syncDateRange: jest.fn(),
      }),
    }),
    () => ({
      useActivityBoundsCache: () => ({
        progress: { status: 'idle' },
        cacheStats: { totalActivities: 120, oldestDate: null, newestDate: null },
        syncDateRange: mockSyncDateRange,
      }),
    }),
    () => jest.requireActual('@/features/activity/hooks'),
  ])
);

jest.mock('@/shared/app/useOldestActivityDate', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useOldestActivityDate', [
    () => ({
      useOldestActivityDate: () => ({ data: new Date('2015-01-01T00:00:00') }),
    }),
    () => ({
      useOldestActivityDate: () => ({ data: null }),
    }),
  ])
);

jest.mock('@/features/settings/hooks/useHistoryRangeEstimate', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useHistoryRangeEstimate',
    [
      () => ({
        useHistoryRangeEstimate: () => undefined,
      }),
      () => ({
        useHistoryRangeEstimate: (from: Date | null) =>
          from && mockEstimate ? mockEstimate(from) : undefined,
      }),
    ]
  )
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SyncDateRangeStore', [
    () => ({
      useSyncDateRange: (selector: (s: unknown) => unknown) =>
        selector({
          oldest: '2026-06-03',
          extendedFetch: { phase: 'idle', since: 0 },
          isExpansionLocked: false,
        }),
    }),
    () => jest.requireActual('@/shared/app/SyncDateRangeStore'),
  ])
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSyncStatus', [
    () => ({ useTrackStage: () => null }),
    () => jest.requireActual('@/shared/native/useSyncStatus'),
  ])
);

jest.mock('@/shared/native/useLibraryCoverage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useLibraryCoverage', [
    () => ({
      useLibraryCoverage: () => ({
        upstream: 600,
        fetched: 600,
        tracksUpstream: 600,
        tracksStored: 139,
      }),
    }),
    () => jest.requireActual('@/shared/native/useLibraryCoverage'),
  ])
);

jest.mock('@/features/settings/hooks/useBackgroundJobs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useBackgroundJobs',
    [
      () => ({
        useDailyLimit: () => mockLimit,
      }),
      () => jest.requireActual('@/features/settings/hooks/useBackgroundJobs'),
    ]
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        useRouteSettings: (selector: (s: unknown) => unknown) =>
          selector({ settings: { heatmapEnabled: false }, setHeatmapEnabled: jest.fn() }),
      }),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => null,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
  ])
);

jest.mock('@/features/maps/lib/heatmapTiles', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps/lib/heatmapTiles', [
    () => jest.requireActual('@/features/maps/lib/heatmapTiles'),
    () => ({
      HEATMAP_TILES_DIR: '/tmp/heatmap',
    }),
  ])
);

jest.mock('@/features/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity',
    [
      () => jest.requireActual('@/features/activity'),
      () => ({
        useActivityBoundsCache: () => ({
          cacheStats: { oldestDate: null, totalActivities: 0 },
          syncDateRange: jest.fn(),
        }),
      }),
    ],
    1
  )
);

let mockLimit: { used: number; perDay: number; resetsAtMs: number } | null = null;

const mockSyncDateRange = jest.fn();

let mockSliderRangeChange: ((start: Date, end: Date) => void) | null = null;

let mockStartLabelDate: Date | undefined;

let mockResetKeys: (number | undefined)[] = [];

let mockEstimate:
  ((from: Date) => { count: number; approximate: boolean; days?: number } | undefined) | null =
  null;

const monthlyEstimate = (from: Date) => {
  const months = (2026 - from.getFullYear()) * 12 + (5 - from.getMonth());
  return { count: months * 10, approximate: false };
};

const BIG = (from: Date) =>
  from.getFullYear() <= 2015
    ? { count: 700, approximate: false, days: 2 }
    : { count: 50, approximate: false };

const SMALL = () => ({ count: 50, approximate: false });

async function propose(start: string) {
  const view = await render(<SyncRangePanel />);
  await act(() => {
    mockSliderRangeChange?.(new Date(`${start}T00:00:00`), new Date());
  });
  return view;
}

const analysing: FfiTrackStage = {
  step: FfiTrackStep.Analysing,
  completed: 3,
  total: 8,
  percent: 40,
};

let tracks: FfiTrackStage | undefined;

const listeners = new Map<string, Set<() => void>>();

function settledSync(): SyncStatus {
  return { state: SyncState.Idle, completed: 4, total: 4, inFlight: 0, tracks } as SyncStatus;
}

function progressFill(screen: Awaited<ReturnType<typeof render>>) {
  return screen.queryByTestId('settings-sync-range-progress-fill');
}

afterAll(settleVariants);

describe('SyncRangePanel', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/maps', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/shared/app/useOldestActivityDate', 0);
    useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/native/useLibraryCoverage', 0);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/maps/lib/heatmapTiles', 0);
    useVariant('@/features/activity', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('syncRangeDailyLimit', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/maps', 0);
      useVariant('@/features/activity/hooks', 0);
      useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 0);
      useVariant('@/shared/native/useSyncStatus', 0);
      useVariant('@/shared/native/useLibraryCoverage', 0);
      useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
      useVariant('@/features/routes/stores/RouteSettingsStore', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/maps/lib/heatmapTiles', 0);
    });

    /**
     * Scenario: the athlete opens the sync settings while the backfill has drawn
     * part of its daily allowance.
     *
     * Expected behaviour: the panel shows today's figure with the reset time, both
     * from the engine, and prints nothing about a limit where the engine reports
     * none.
     */

    describe('the sync range panel daily limit', () => {
      beforeEach(() => {
        mockLimit = null;
      });

      it('shows today’s figure and the reset while downloads are owed, with no shared-limit line', async () => {
        mockLimit = { used: 120, perDay: 650, resetsAtMs: Date.UTC(2026, 9, 31, 1, 0) };
        const view = await render(<SyncRangePanel />);

        expect(view.queryByText('settings.dailyLimitShared')).toBeNull();
        expect(view.getByText('settings.dailyLimitToday:{"used":120,"limit":650}')).toBeTruthy();
        expect(view.getByText(/^settings\.dailyLimitResets:/)).toBeTruthy();
      });

      it('counts the bar in activities', async () => {
        const view = await render(<SyncRangePanel />);

        expect(
          view.getByText(/settings\.rangeActivitiesDownloaded:{"completed":139,"total":600}/)
        ).toBeTruthy();
      });

      vaultIt('prints no limit lines where the engine reports none', async () => {
        const view = await render(<SyncRangePanel />);

        expect(view.queryByText('settings.dailyLimitShared')).toBeNull();
      });
    });
  });

  describe('syncRangeGate', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/features/maps', 1);
      useVariant('@/features/activity/hooks', 1);
      useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
      useVariant('@/shared/native/useLibraryCoverage', 1);
      useVariant('@/features/settings/hooks/useBackgroundJobs', 1);
      useVariant('@/features/routes/stores/RouteSettingsStore', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/maps/lib/heatmapTiles', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the history slider can reach the athlete's first-ever activity, so
     * one drag to the left edge could start an unbounded download.
     *
     * Expected behaviour: a drag only proposes a range and states what it costs;
     * nothing downloads until the confirm button is pressed, and a drag back to the
     * synced edge withdraws the proposal.
     */

    // The maps barrel reaches the engine binding, which registers a TurboModule at
    // import time, so the graph this renders cannot load without the stub.

    // The engine's figure: 10 a month from the proposed start to the synced edge in June 2026.

    describe('the history sheet slider', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        mockSliderRangeChange = null;
        mockResetKeys = [];
        mockEstimate = null;
      });

      vaultIt('gives the slider the proposed start as the date it labels', async () => {
        await propose('2025-01-01');

        expect(mockStartLabelDate).toEqual(new Date('2025-01-01T00:00:00'));
      });

      it('starts nothing while the slider moves, and states the cost', async () => {
        mockEstimate = SMALL;
        const view = await propose('2025-01-01');

        expect(mockSyncDateRange).not.toHaveBeenCalled();
        expect(view.getByTestId('history-range-cost')).toBeTruthy();
      });

      vaultIt('shows no cost line or confirm before the slider moves', async () => {
        const view = await render(<SyncRangePanel />);

        expect(view.queryByTestId('history-range-cost')).toBeNull();
        expect(view.queryByTestId('history-range-confirm')).toBeNull();
      });

      vaultIt('changes the cost line with the proposed range', async () => {
        mockEstimate = BIG;
        const view = await propose('2025-01-01');
        const small = view.getByTestId('history-range-cost').props.children;
        await act(() => {
          mockSliderRangeChange?.(new Date('2015-01-01T00:00:00'), new Date());
        });

        expect(view.getByTestId('history-range-cost').props.children).not.toEqual(small);
      });

      it("states the engine's figure for the proposed start, which moves with it", async () => {
        mockEstimate = monthlyEstimate;
        const view = await propose('2026-03-01');
        const text = () => view.getByTestId('history-range-cost').props.children;
        expect(text()).toBe('settings.historyCost:30');
        await act(() => {
          mockSliderRangeChange?.(new Date('2025-12-01T00:00:00'), new Date());
        });
        expect(text()).toBe('settings.historyCost:60');
        await act(() => {
          mockSliderRangeChange?.(new Date('2025-06-01T00:00:00'), new Date());
        });
        expect(text()).toBe('settings.historyCost:120');
      });

      it('names the days at the daily limit when the range outruns one day', async () => {
        mockEstimate = BIG;
        const view = await propose('2015-01-01');

        expect(view.getByTestId('history-range-days').props.children).toBe(
          'settings.largeHistoryDaysTitle:2'
        );
        expect(mockSyncDateRange).not.toHaveBeenCalled();
      });

      it('names no days when the engine counts none', async () => {
        mockEstimate = SMALL;
        const view = await propose('2025-01-01');

        expect(view.queryByTestId('history-range-days')).toBeNull();
      });

      it('starts the download once on confirm, and never opens an alert for a large range', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        mockSyncDateRange.mockReturnValue('expanded');
        mockEstimate = BIG;
        const view = await propose('2015-01-01');

        await fireEvent.press(view.getByTestId('history-range-confirm'));

        expect(mockSyncDateRange).toHaveBeenCalledTimes(1);
        expect(mockSyncDateRange.mock.calls[0][0]).toBe('2015-01-01');
        expect(alert).not.toHaveBeenCalled();
        expect(view.queryByTestId('history-range-confirm')).toBeNull();
      });

      it('expands without a count it does not have', async () => {
        mockSyncDateRange.mockReturnValue('expanded');
        mockEstimate = null;
        const view = await propose('2015-01-01');

        await fireEvent.press(view.getByTestId('history-range-confirm'));

        expect(mockSyncDateRange).toHaveBeenCalledTimes(1);
      });

      it('withdraws the proposal when the handle is dragged back to the synced edge', async () => {
        mockEstimate = SMALL;
        const view = await propose('2025-01-01');
        await act(() => {
          mockSliderRangeChange?.(new Date('2026-08-01T00:00:00'), new Date());
        });

        expect(view.queryByTestId('history-range-confirm')).toBeNull();
        expect(mockSyncDateRange).not.toHaveBeenCalled();
      });

      it('says why and puts the handle back when the expansion latch refuses the confirm', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        mockSyncDateRange.mockReturnValue('locked');
        mockEstimate = SMALL;
        const view = await propose('2025-01-01');
        const before = new Set(mockResetKeys).size;

        await fireEvent.press(view.getByTestId('history-range-confirm'));

        expect(alert).toHaveBeenCalledWith(
          'settings.rangeLockedTitle',
          'settings.rangeLockedMessage',
          undefined,
          expect.objectContaining({ cancelable: true })
        );
        expect(new Set(mockResetKeys).size).toBe(before + 1);
        expect(view.queryByTestId('history-range-confirm')).toBeNull();
      });

      it('puts the handle back after a drag that does not widen the range', async () => {
        const view = await render(<SyncRangePanel />);
        const before = new Set(mockResetKeys).size;
        await act(() => {
          mockSliderRangeChange?.(new Date('2026-08-01T00:00:00'), new Date());
        });

        expect(new Set(mockResetKeys).size).toBe(before + 1);
        expect(view.queryByTestId('history-range-confirm')).toBeNull();
      });
    });
  });
});

vaultDescribe('backgroundAnalysisProgress', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('react-i18next', 2);
    useVariant('@/shared/app', 2);
    useVariant('@/features/maps', 2);
    useVariant('@/features/activity/hooks', 2);
    useVariant('@/shared/app/useOldestActivityDate', 1);
    useVariant('@/features/settings/hooks/useHistoryRangeEstimate', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('@/shared/native/useLibraryCoverage', 1);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/features/maps/lib/heatmapTiles', 0);
    useVariant('@/features/activity', 1);
  });

  /**
   * Scenario: a sync settles while detection is still running in Rust, and
   * nothing on the TypeScript side is following the run any more.
   *
   * Expected behaviour: the range panel on sync settings keeps showing that the
   * analysis is running for as long as the engine's sync status carries it, and
   * drops it when the status no longer does.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    tracks = undefined;
    listeners.clear();
    (getEngine as jest.Mock).mockReturnValue({
      getSyncStatus: () => settledSync(),
      subscribe: (channel: string, listener: () => void) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(listener);
        return () => listeners.get(channel)?.delete(listener);
      },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows detection the engine is running after the sync settled, until it ends', async () => {
    const screen = await render(<SyncRangePanel />);
    expect(progressFill(screen)).toBeNull();

    tracks = analysing;
    await act(() => listeners.get('syncProgress')?.forEach((listener) => listener()));
    expect(progressFill(screen)).not.toBeNull();
    expect(progressFill(screen)?.props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ width: '40%' })])
    );

    tracks = undefined;
    await act(() => {
      jest.advanceTimersByTime(TRACK_STAGE_REREAD_MS);
    });
    expect(progressFill(screen)).toBeNull();
  });
});
