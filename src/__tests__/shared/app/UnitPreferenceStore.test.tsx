import React from 'react';
import { render, screen, act, fireEvent, renderHook, waitFor } from '@testing-library/react-native';
import { FfiThresholdPaceSource, RangeCoverage, settings } from 'veloqrs';
import { initialiseI18n } from '@/i18n';
import {
  useUnitPreference,
  resolveIsMetric,
  initialiseUnitPreference,
} from '@/shared/app/UnitPreferenceStore';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAthlete } from '@/shared/app/useAthlete';
import { useAuthStore } from '@/shared/app/AuthStore';
import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';
import { PaceCurveChart } from '@/features/stats/components/PaceCurveChart';
import { StyleSheet } from 'react-native';
import { Line } from '@shopify/react-native-skia';
import { CurveChart } from '@/shared/charts/CurveChart';
import { PowerCurveChart } from '@/features/stats/components/PowerCurveChart';
import { colourTokens, layout } from '@/theme';
import type { PowerCurve } from '@/types';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { GpsSignalIndicator } from '@/features/recording/components/GpsSignalIndicator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import { eachCorruptPayloadRecovers } from '@/__tests__/__shared__/storeCorruptionHelper';
import {
  useRouteSettings,
  isRouteMatchingEnabled,
  initialiseRouteSettings,
} from '@/features/routes/stores/RouteSettingsStore';
import {
  useSportPreference,
  initialiseSportPreference,
} from '@/features/fitness/stores/SportPreferenceStore';
import {
  useDashboardPreferences,
  initialiseDashboardPreferences,
  getMetricDefinition,
  AVAILABLE_METRICS,
  type MetricId,
  type SummaryCardPreferences,
} from '@/features/settings/stores/summaryCardPreferences';
import {
  MapPreferencesProvider,
  useMapPreferences,
} from '@/features/settings/stores/MapPreferencesContext';
import { useHeatmapPreference } from '@/features/maps/stores/HeatmapPreferenceStore';
import { useSensorStore } from '@/features/sensors/store';
import { useComputedFigures } from '@/features/settings/hooks/useComputedFigures';
import { useFormDisplay } from '@/features/settings/hooks/useFormDisplay';
import { useTileCacheSettings } from '@/features/maps/lib/storage/tileCacheSettings';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { useNotificationPrompt } from '@/features/settings/stores/NotificationPromptStore';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useLanguageStore } from '@/shared/app/LanguageStore';
import { useSupportStore } from '@/shared/app/SupportStore';
import { setThemePreference, useThemePreferenceStore } from '@/shared/app/ThemeProvider';
import { watchRefusedSettings } from '@/shared/app/refusedSettingNotice';
import { writeSettingNow } from '@/shared/storage/settingsStorage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { navigateTo } from '@/shared/app/navigation';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: jest.fn(),
}));

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => jest.requireActual('@/features/stats/hooks/usePaceCurve'),
    () => ({
      usePaceCurve: ({ sport }: { sport: string }) => ({
        data: sport === 'Swim' ? mockPace.swim : mockPace.run,
        isLoading: false,
        error: null,
      }),
    }),
    () => ({
      usePaceCurve: ({ sport }: { sport: string }) => ({
        data: sport === 'Swim' ? mockPaceCurveThresholdLabel.swim : mockPaceCurveThresholdLabel.run,
        isLoading: false,
        error: null,
      }),
    }),
    () => ({
      usePaceCurve: ({ days, gap }: { days: number; gap: boolean }) => ({
        data: gap ? gradeAdjusted : days === 365 ? fullYear : sixWeeks,
        isLoading: false,
        error: null,
      }),
    }),
  ])
);

jest.mock('@/shared/charts', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/charts', [
    () => jest.requireActual('@/shared/charts'),
    () => ({
      ...jest.requireActual('@/shared/charts'),
      CurveChart: (props: NonNullable<typeof chartProps.current>) => {
        chartProps.current = props;
        return null;
      },
    }),
    () => ({
      ...jest.requireActual('@/shared/charts'),
      CurveChart: (props: NonNullable<typeof chartPropsPaceCurveHeldPoint.current>) => {
        chartPropsPaceCurveHeldPoint.current = props;
        return null;
      },
    }),
  ])
);

jest.mock('@/features/stats/hooks/usePowerCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/usePowerCurve',
    [
      () => jest.requireActual('@/features/stats/hooks/usePowerCurve'),
      () => ({
        usePowerCurve: () => ({ data: mockPower.current, isLoading: false, error: null }),
      }),
      () => ({
        usePowerCurve: () => ({ data: curve, isLoading: false, error: null }),
      }),
    ]
  )
);

jest.mock('@/features/activity/hooks/useActivities', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/hooks/useActivities',
    [
      () => jest.requireActual('@/features/activity/hooks/useActivities'),
      () => ({
        useActivities: () => ({ data: [], isLoading: false }),
      }),
    ]
  )
);

const ENGINE_PACE = {
  speed: 4.2,
  source: FfiThresholdPaceSource.Curve,
  metricText: '4:01',
  imperialText: '6:27',
};

function renderRunning(props: {
  thresholdPace?: typeof ENGINE_PACE | undefined;
  runLthr?: number;
}) {
  return render(
    <FitnessTrendSections
      sportMode="Running"
      timeRange="1m"
      powerZones={undefined}
      hrZones={undefined}
      periodCoverage={RangeCoverage.Loaded}
      eftpTrend={undefined}
      eftpCoverage={RangeCoverage.Loaded}
      thresholdPace={props.thresholdPace}
      runLthr={props.runLthr}
      decouplingSource={null}
    />
  );
}

interface PaceText {
  metricText: string;
  imperialText: string;
}

interface Curve {
  distances: number[];
  times: number[];
  pace: number[];
  pace_texts: (PaceText | undefined)[];
  criticalSpeed?: number | undefined;
  criticalPace?: PaceText | undefined;
  dPrime?: number;
  r2?: number;
  days: number;
}

const RUN: Curve = {
  distances: [400, 1000, 5000],
  times: [80, 220, 1200],
  pace: [5, 4.55, 4.17],
  pace_texts: [
    { metricText: '7:11', imperialText: '7:12' },
    { metricText: '7:21', imperialText: '7:22' },
    { metricText: '7:31', imperialText: '7:32' },
  ],
  criticalSpeed: 4.1667,
  criticalPace: { metricText: '9:41', imperialText: '9:42' },
  days: 42,
};

const SWIM: Curve = {
  distances: [100, 200, 400],
  times: [70, 150, 320],
  pace: [1.43, 1.33, 1.25],
  pace_texts: [
    { metricText: '5:11', imperialText: '5:12' },
    { metricText: '5:21', imperialText: '5:22' },
    undefined,
  ],
  criticalSpeed: 1.25,
  criticalPace: { metricText: '6:41', imperialText: '6:42' },
  days: 365,
};

const mockPace: { run: Curve; swim: Curve } = { run: RUN, swim: SWIM };

interface ChartPoint {
  distance: number;
}

const chartProps: {
  current: {
    data: readonly ChartPoint[];
    describePoint: (point: ChartPoint) => string;
    referenceLine: { label: string } | null;
    reading: { notes?: string[] };
  } | null;
} = { current: null };

function described(distance: number): string {
  const chart = chartProps.current!;
  return chart.describePoint(chart.data.find((p) => p.distance === distance)!);
}

interface CurveCurveThresholdLabel {
  distances: number[];
  times: number[];
  pace: number[];
  criticalSpeed?: number | undefined;
  criticalPace?: { metricText: string; imperialText: string } | undefined;
  dPrime?: number | undefined;
  r2?: number | undefined;
  days?: number | undefined;
}

const RUNCurveThresholdLabel: CurveCurveThresholdLabel = {
  distances: [400, 1000, 5000, 10000],
  times: [80, 220, 1200, 2500],
  pace: [5, 4.55, 4.17, 4],
  criticalSpeed: 4.1667,
  criticalPace: { metricText: '4:00', imperialText: '6:26' },
  dPrime: 180,
  r2: 0.98,
  days: 42,
};

const SWIMCurveThresholdLabel: CurveCurveThresholdLabel = {
  distances: [100, 200, 400, 800],
  times: [70, 150, 320, 680],
  pace: [1.43, 1.33, 1.25, 1.18],
  criticalSpeed: 1.25,
  criticalPace: { metricText: '1:20', imperialText: '1:13' },
  days: 365,
};

const mockPaceCurveThresholdLabel: {
  run: CurveCurveThresholdLabel;
  swim: CurveCurveThresholdLabel;
} = { run: RUNCurveThresholdLabel, swim: SWIMCurveThresholdLabel };

const mockPower: { current: PowerCurve } = {
  current: {
    type: 'power',
    sport: 'Ride',
    secs: [5, 60, 300, 1200, 3600],
    watts: [800, 500, 350, 300, 260],
  },
};

type Tree = Awaited<ReturnType<typeof render>>;

const MIN_PLOT_HEIGHT = 140;

function referenceRules(tree: Tree) {
  return tree
    .UNSAFE_queryAllByType(Line)
    .map((l) => l.props)
    .filter(
      (p) =>
        p.p1.y === p.p2.y && p.color === colourTokens.light['chart-reference'] && p.children != null
    );
}

interface CurvePaceCurveHeldPoint {
  distances: number[];
  times: number[];
  pace: number[];
  activity_ids: string[];
  activities: Record<string, { id: string; name: string; start_date_local: string }>;
  days: number;
}

interface HeldChartPoint {
  distance: number;
}

const START = '2026-03-01T07:00:00';

const sixWeeks: CurvePaceCurveHeldPoint = {
  distances: [400, 1000, 5000, 10000],
  times: [80, 220, 1200, 2500],
  pace: [5, 4.55, 4.17, 4],
  activity_ids: ['harbour-400', 'harbour-1k', 'harbour-5k', 'harbour-10k'],
  activities: {
    'harbour-5k': { id: 'harbour-5k', name: 'Harbour loop', start_date_local: START },
    'harbour-10k': { id: 'harbour-10k', name: 'Harbour long loop', start_date_local: START },
  },
  days: 42,
};

const fullYear: CurvePaceCurveHeldPoint = {
  distances: [400, 1000, 5000, 10000, 21097.5],
  times: [78, 215, 1180, 2460, 5400],
  pace: [5.13, 4.65, 4.24, 4.07, 3.91],
  activity_ids: ['ridge-400', 'ridge-1k', 'ridge-5k', 'ridge-10k', 'ridge-half'],
  activities: {
    'ridge-half': { id: 'ridge-half', name: 'Ridge half', start_date_local: START },
  },
  days: 365,
};

const gradeAdjusted: CurvePaceCurveHeldPoint = {
  distances: [400, 1000, 5000, 15000],
  times: [79, 218, 1190, 3800],
  pace: [5.06, 4.59, 4.2, 3.95],
  activity_ids: ['harbour-400', 'harbour-1k', 'harbour-5k', 'lighthouse-15k'],
  activities: {
    'harbour-5k': { id: 'harbour-5k', name: 'Harbour loop', start_date_local: START },
    'lighthouse-15k': {
      id: 'lighthouse-15k',
      name: 'Lighthouse out and back',
      start_date_local: START,
    },
  },
  days: 42,
};

const chartPropsPaceCurveHeldPoint: {
  current: {
    data: readonly HeldChartPoint[];
    onSelect: (point: HeldChartPoint) => void;
    onInteractionChange: (active: boolean) => void;
  } | null;
} = { current: null };

async function scrubTo(distance: number) {
  const chart = chartPropsPaceCurveHeldPoint.current!;
  const point = chart.data.find((p) => p.distance === distance)!;
  await act(() => {
    chart.onInteractionChange(true);
    chart.onSelect(point);
  });
}

async function release() {
  await act(() => chartPropsPaceCurveHeldPoint.current!.onInteractionChange(false));
}

function expectHeader(distance: number, time: number, activity: string | null) {
  expect(screen.getByText(formatDistance(distance, true))).toBeTruthy();
  expect(screen.getByText(formatDuration(time))).toBeTruthy();
  if (activity) expect(screen.getByRole('button', { name: activity })).toBeTruthy();
}

const curve: PowerCurve = {
  type: 'power',
  sport: 'Ride',
  secs: [5, 60, 300, 1200, 3600],
  watts: [800, 500, 350, 300, 260],
  watts_per_kg: [10, 6.25, 4.375, 3.75, 3.25],
  weight: 80,
};

const UNIT_PREFERENCE_KEY = 'veloq-unit-preference';

const ROUTE_SETTINGS_KEY = 'veloq-route-settings';

const SPORT_PREFERENCE_KEY = 'veloq-primary-sport';

const MAP_PREFS_KEY = 'veloq-map-preferences';

const DEFAULT_ROUTE_SETTINGS = {
  enabled: true,
};

const DEFAULT_SUMMARY_CARD: SummaryCardPreferences = {
  enabled: true,
  heroMetric: 'fitness',
  showSparkline: true,
  supportingMetrics: ['ftp', 'weekHours', 'weight'],
};

const mapWrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(MapPreferencesProvider, null, children);

afterAll(settleVariants);

describe('fitnessThresholdSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/shared/charts', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/activity/hooks/useActivities', 0);
  });

  /**
   * Scenario: with no run pace and no LTHR the Running block was not rendered at
   * all, which reads as a broken screen rather than as data that has not arrived.
   *
   * Expected behaviour: the section stays, and names the inputs the threshold
   * comes from rather than blaming a run count it never checks.
   */

  /** Text that differs from what the formatter would print, so only the engine's can match. */

  describe('the running threshold section', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    vaultIt('stays on screen with neither a pace nor an LTHR', async () => {
      const tree = await renderRunning({});

      expect(tree.getByTestId('fitness-section-threshold')).toBeTruthy();
      expect(tree.getByTestId('fitness-threshold-empty')).toBeTruthy();
    });

    vaultIt(
      'names the missing LTHR and pace curve, not a run count, for an athlete with runs',
      async () => {
        const tree = await renderRunning({});

        const empty = tree.getByTestId('fitness-threshold-empty');
        expect(empty).not.toHaveTextContent(/not enough runs/i);
        expect(empty).toHaveTextContent(/LTHR/);
        expect(empty).toHaveTextContent(/pace curve/i);
      }
    );

    it('opens the threshold settings from the empty state', async () => {
      const tree = await renderRunning({});

      fireEvent.press(tree.getByTestId('fitness-threshold-empty'));

      expect(navigateTo).toHaveBeenCalledWith('/athlete-thresholds');
    });

    it("prints the engine's kilometre text when metric", async () => {
      useUnitPreference.setState({ unitPreference: 'metric' });
      const tree = await renderRunning({ thresholdPace: ENGINE_PACE });

      expect(tree.queryByTestId('fitness-threshold-empty')).toBeNull();
      expect(tree.getAllByText('4:01/km').length).toBeGreaterThan(0);
    });

    it("prints the engine's mile text when imperial", async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      const tree = await renderRunning({ thresholdPace: ENGINE_PACE });

      expect(tree.getAllByText('6:27/mi').length).toBeGreaterThan(0);
      expect(tree.queryByText('4:01/km')).toBeNull();
    });

    vaultIt('prints the pace once, in the tile, with no header figure', async () => {
      useUnitPreference.setState({ unitPreference: 'metric' });
      const tree = await renderRunning({ thresholdPace: ENGINE_PACE });

      expect(tree.queryByTestId('fitness-threshold-value')).toBeNull();
      expect(tree.getAllByText('4:01/km')).toHaveLength(1);
    });

    vaultIt(
      'names critical speed and LTHR under Threshold, not lactate threshold pace',
      async () => {
        useUnitPreference.setState({ unitPreference: 'metric' });
        const tree = await renderRunning({ thresholdPace: ENGINE_PACE, runLthr: 172 });

        expect(tree.getByText('Threshold')).toBeTruthy();
        expect(tree.queryByText(/lactate/i)).toBeNull();
        expect(tree.getByText('Critical speed')).toBeTruthy();
        expect(tree.getByText('LTHR')).toBeTruthy();
      }
    );

    it('names a pace the athlete set a threshold pace, not a critical speed', async () => {
      const tree = await renderRunning({
        thresholdPace: { ...ENGINE_PACE, source: FfiThresholdPaceSource.Set },
      });

      expect(tree.getByText('Threshold pace')).toBeTruthy();
      expect(tree.queryByText('Critical speed')).toBeNull();
    });

    it.each([FfiThresholdPaceSource.Curve, FfiThresholdPaceSource.Stored])(
      'names a measured pace a critical speed (%s)',
      async (source) => {
        const tree = await renderRunning({ thresholdPace: { ...ENGINE_PACE, source } });

        expect(tree.getByText('Critical speed')).toBeTruthy();
        expect(tree.queryByText('Threshold pace')).toBeNull();
      }
    );
  });
});

describe('curvePaceText', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 1);
    useVariant('@/shared/charts', 1);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/activity/hooks/useActivities', 0);
  });

  /**
   * Scenario: the run and swim pace curves print a pace in their header, in the
   * scrubbed point's spoken description, in the threshold's label and in the
   * model footer. The engine writes each of those as text in both unit systems
   * with the curve read.
   *
   * Expected behaviour: every one of them prints the engine's text for the unit
   * system shown, with its unit, and none works a pace out from the speed: the
   * texts here differ from what the speeds would give, and a point or threshold
   * the engine wrote no text for prints the absent mark.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    mockPace.run = RUN;
    mockPace.swim = SWIM;
    chartProps.current = null;
  });

  describe('the run pace curve', () => {
    it('prints the engine text in the header, the description and the threshold', async () => {
      await render(<PaceCurveChart />);

      expect(screen.getByText(/^7:31\/km$/)).toBeTruthy();
      expect(described(1000)).toMatch(/7:21\/km$/);
      expect(chartProps.current!.referenceLine!.label).toBe('CS 9:41/km');
      expect(screen.queryByText(/^CS 9:41\/km/)).toBeNull();
    });

    it("lists the fit's D' and R² in the Show data notes, not under the plot", async () => {
      mockPace.run = { ...RUN, dPrime: 180, r2: 0.98 };
      await render(<PaceCurveChart />);

      expect(chartProps.current!.reading.notes).toEqual(["D' 180 m", 'R² 0.9800']);
      expect(screen.queryByText(/D' 180/)).toBeNull();
      expect(screen.queryByText(/R²/)).toBeNull();
    });

    it('prints the imperial text per mile when imperial', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      await render(<PaceCurveChart />);

      expect(screen.getByText(/^7:32\/mi$/)).toBeTruthy();
      expect(described(1000)).toMatch(/7:22\/mi$/);
      expect(chartProps.current!.referenceLine!.label).toBe('CS 9:42/mi');
    });

    it('prints the absent mark where the engine wrote no text', async () => {
      mockPace.run = { ...RUN, pace_texts: [], criticalPace: undefined };
      await render(<PaceCurveChart />);

      expect(screen.getByText(/^--:--\/km$/)).toBeTruthy();
      expect(described(1000)).toMatch(/--:--\/km$/);
      expect(chartProps.current!.referenceLine!.label).toBe('CS --:--/km');
    });
  });

  describe('the swim pace curve', () => {
    it('prints the engine text in the description and the threshold', async () => {
      await render(<PaceCurveChart sport="Swim" />);

      expect(described(100)).toMatch(/5:11\/100m$/);
      expect(chartProps.current!.referenceLine!.label).toBe('CSS 6:41/100m');
    });

    it('prints the imperial text per 100 yd when imperial', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      await render(<PaceCurveChart sport="Swim" />);

      expect(described(200)).toMatch(/5:22\/100yd$/);
      expect(chartProps.current!.referenceLine!.label).toBe('CSS 6:42/100yd');
    });

    it('prints the header pace of the longest effort, the absent mark where it has no text', async () => {
      await render(<PaceCurveChart sport="Swim" />);

      expect(screen.getByText(/^--:--\/100m$/)).toBeTruthy();
    });
  });
});

describe('curveThresholdLabel', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 2);
    useVariant('@/shared/charts', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 1);
    useVariant('@/features/activity/hooks/useActivities', 1);
  });

  /**
   * Scenario: the power, pace and swim pace curves each draw a dashed rule at
   * the athlete's threshold. The rule was named only in a legend row under the
   * plot, in a grey copied into each chart; the pace axis runs faster at the top
   * with nothing saying so; the pace distance axis read kilometres in every unit
   * setting; and each card shared one fixed height with its header, values and
   * footer, so the plot took what the chrome left.
   *
   * Expected behaviour: the rule is drawn in the reference colour and carries its
   * own label on the line, with no legend row; an inverted pace axis says faster
   * is at the top in its title; the pace axis reads the athlete's distance unit;
   * and the plot is given a height of its own.
   */

  // 4.1667 m/s is 4:00/km and 6:26/mi, inside the plotted paces.

  // 1.25 m/s is 1:20/100m, inside the plotted paces.

  // The chart names the activity behind the selected point, which is a query of
  // its own and not what this is about.

  // The solid baseline shares the reference grey in the light theme; the rule is the dashed one.

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    mockPaceCurveThresholdLabel.run = RUNCurveThresholdLabel;
    mockPaceCurveThresholdLabel.swim = SWIMCurveThresholdLabel;
  });

  describe('the pace curve threshold', () => {
    vaultIt(
      'labels the critical speed on its line, in the reference colour, with no legend row',
      async () => {
        const tree = await render(<PaceCurveChart />);
        await layoutViews(tree, 320, 200);

        expect(screen.getByTestId('pace-curve-cs-label')).toHaveTextContent(/^CS 4:00\/km$/);
        expect(screen.queryByTestId('pace-curve-cs-legend')).toBeNull();
        expect(referenceRules(tree)).toHaveLength(1);
      }
    );

    it('reads the critical speed per mile when imperial', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      const tree = await render(<PaceCurveChart />);
      await layoutViews(tree, 320, 200);

      expect(screen.getByTestId('pace-curve-cs-label')).toHaveTextContent(/^CS 6:26\/mi$/);
    });

    it('draws no rule and no label for a curve with no critical speed', async () => {
      mockPaceCurveThresholdLabel.run = {
        ...RUNCurveThresholdLabel,
        criticalSpeed: undefined,
        criticalPace: undefined,
      };
      const tree = await render(<PaceCurveChart />);
      await layoutViews(tree, 320, 200);

      expect(screen.queryByTestId('pace-curve-cs-label')).toBeNull();
      expect(referenceRules(tree)).toHaveLength(0);
    });
  });

  describe('the pace curve axes', () => {
    vaultIt('says faster is at the top of the inverted pace axis', async () => {
      const tree = await render(<PaceCurveChart />);
      await layoutViews(tree, 320, 200);

      expect(screen.getByTestId('pace-curve-plot-axis-title')).toHaveTextContent(
        'min/km, faster at the top'
      );
    });

    vaultIt('marks the distance axis in miles for an imperial athlete', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      const tree = await render(<PaceCurveChart />);
      await layoutViews(tree, 320, 200);

      expect(screen.getByText('1 mi')).toBeTruthy();
      expect(screen.queryByText('1km')).toBeNull();
      expect(screen.queryByText('1 km')).toBeNull();
    });
  });

  describe('the curve plot height', () => {
    vaultIt.each([
      ['pace', () => <PaceCurveChart />],
      ['swim', () => <PaceCurveChart sport="Swim" />],
      ['power', () => <PowerCurveChart ftp={300} />],
    ])('gives the %s plot a height of its own beside the header and footer', async (_, chart) => {
      const tree = await render(chart());

      const plot = tree.UNSAFE_getByType(CurveChart);
      expect(plot.props.plotHeight).toBeGreaterThanOrEqual(MIN_PLOT_HEIGHT);
    });

    vaultIt(
      'lays the plot out at the height it was given, whatever its parent leaves',
      async () => {
        const tree = await render(
          <CurveChart
            testID="plot"
            data={[
              { x: 0, y: 1 },
              { x: 1, y: 2 },
            ]}
            yDomain={[0, 3]}
            color={colourTokens.light['stream-power']}
            xLabels={[]}
            formatY={String}
            plotHeight={MIN_PLOT_HEIGHT}
            reading={{ title: 'Load', xHeader: 'Day', formatX: String, shape: 'series' }}
          />
        );

        const style = StyleSheet.flatten(tree.getByTestId('plot').props.style);
        expect(style.flex).toBeUndefined();
        expect(style.height).toBeGreaterThan(MIN_PLOT_HEIGHT);
      }
    );
  });

  describe('the power and swim curve thresholds', () => {
    vaultIt('labels the FTP on its line and draws no legend row', async () => {
      const tree = await render(<PowerCurveChart ftp={300} />);
      await layoutViews(tree, 320, 200);

      expect(screen.getByTestId('power-curve-ftp-label')).toHaveTextContent('FTP setting 300 W');
      expect(screen.queryByTestId('power-curve-ftp-legend')).toBeNull();
      expect(referenceRules(tree)).toHaveLength(1);
    });

    vaultIt('labels the CSS on its line', async () => {
      const tree = await render(<PaceCurveChart sport="Swim" />);
      await layoutViews(tree, 320, 200);

      expect(screen.getByTestId('swim-pace-curve-css-label')).toHaveTextContent(/^CSS 1:20\/100m$/);
      expect(referenceRules(tree)).toHaveLength(1);
    });

    it('leaves the label off a rule that falls outside the plotted range', async () => {
      const tree = await render(<PowerCurveChart ftp={2000} />);
      await layoutViews(tree, 320, 200);

      expect(screen.queryByTestId('power-curve-ftp-label')).toBeNull();
      expect(referenceRules(tree)).toHaveLength(0);
    });
  });

  describe('the swim curve distance readout', () => {
    it('reads pool distances in metres whatever the unit setting', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      const tree = await render(<PaceCurveChart sport="Swim" />);
      const plot = tree.UNSAFE_getByType(CurveChart);

      expect(plot.props.reading.formatX(Math.log10(100))).toBe('100 m');
      expect(plot.props.reading.formatX(Math.log10(1500))).toBe('1.5 km');
      expect(
        plot.props.describePoint({ distance: 100, time: 70, paceMs: 1.43 }).split(', ')[0]
      ).toBe('100 m');
    });
  });
});

describe('paceCurveHeldPoint', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 3);
    useVariant('@/shared/charts', 2);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/activity/hooks/useActivities', 0);
  });

  /**
   * Scenario: the pace curve keeps the last scrubbed point in its header after
   * the finger lifts. The athlete then turns on GAP or changes the range, and a
   * different curve is drawn.
   *
   * Expected behaviour: a held point belongs to the curve it was scrubbed on.
   * Once another curve is drawn the header reads that curve's longest effort and
   * names its activity from the curve read itself, and a held point survives a
   * re-render of the same curve.
   */

  /** A curve read's entry for an activity it names. */

  // Each query answers with one stable curve object, as the query cache does.

  // The scrub gesture lives in the shared chart; this drives the two callbacks
  // the pace chart hands it, with the points it was given.

  beforeEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
    chartPropsPaceCurveHeldPoint.current = null;
  });

  describe('the pace curve activity row', () => {
    vaultIt('opens the activity from a tap-target row whose label carries no arrow', async () => {
      await render(<PaceCurveChart days={42} />);

      const row = screen.getByRole('button', { name: 'Harbour long loop' });
      expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(
        layout.minTapTarget
      );
      expect(screen.queryAllByText(/→/, { includeHiddenElements: true })).toEqual([]);
    });
  });

  describe('the pace curve held point', () => {
    it('stays on screen after release while the same curve is drawn', async () => {
      const { rerender } = await render(<PaceCurveChart days={42} />);
      await scrubTo(5000);
      await release();
      await rerender(<PaceCurveChart days={42} />);

      expectHeader(5000, 1200, 'Harbour loop');
    });

    it('gives way to the new curve when the range changes', async () => {
      const { rerender } = await render(<PaceCurveChart days={42} />);
      await scrubTo(5000);
      await release();
      await rerender(<PaceCurveChart days={365} />);

      expectHeader(21097.5, 5400, 'Ridge half');
      expect(screen.queryByText(formatDistance(5000, true))).toBeNull();
      expect(screen.queryByLabelText('Harbour loop')).toBeNull();
    });

    it('gives way to the grade adjusted curve when GAP is turned on', async () => {
      await render(<PaceCurveChart days={42} />);
      await scrubTo(5000);
      await release();
      await fireEvent(screen.getByRole('switch'), 'valueChange', true);

      expectHeader(15000, 3800, 'Lighthouse out and back');
      expect(screen.queryByText(formatDuration(1200))).toBeNull();
      expect(screen.queryByLabelText('Harbour loop')).toBeNull();
    });

    it('drops a point scrubbed on a curve that was replaced mid-scrub', async () => {
      const { rerender } = await render(<PaceCurveChart days={42} />);
      await scrubTo(5000);
      await rerender(<PaceCurveChart days={365} />);

      expectHeader(21097.5, 5400, 'Ridge half');

      await release();

      expectHeader(21097.5, 5400, 'Ridge half');
      expect(screen.queryByLabelText('Harbour loop')).toBeNull();
    });

    it('holds a point scrubbed on the new curve after a change', async () => {
      const { rerender } = await render(<PaceCurveChart days={42} />);
      await scrubTo(5000);
      await release();
      await rerender(<PaceCurveChart days={365} />);
      await scrubTo(5000);
      await release();

      expectHeader(5000, 1180, null);
    });
  });
});

describe('imperialShortSurfaces', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/shared/charts', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 2);
    useVariant('@/features/activity/hooks/useActivities', 0);
  });

  /**
   * Scenario: the live GPS accuracy header and the power curve's per-kilogram
   * FTP label printed metres and kilograms whatever unit the athlete had chosen.
   *
   * Expected behaviour: both follow the unit preference, so an imperial athlete
   * reads feet and pounds and a metric one reads metres and kilograms.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  afterEach(() => {
    useUnitPreference.setState({ unitPreference: 'metric' });
  });

  describe('the GPS accuracy header', () => {
    vaultIt('reads metres for a metric athlete', async () => {
      useUnitPreference.setState({ unitPreference: 'metric' });
      await render(<GpsSignalIndicator accuracy={12} />);

      expect(screen.getByText('12 m')).toBeTruthy();
    });

    it('reads feet for an imperial athlete', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });
      await render(<GpsSignalIndicator accuracy={12} />);

      expect(screen.getByText('39 ft')).toBeTruthy();
      expect(screen.queryByText(/m$/)).toBeNull();
    });
  });

  describe('the power curve per-kilogram FTP label', () => {
    async function showPerKg() {
      const tree = await render(<PowerCurveChart ftp={300} />);
      await layoutViews(tree, 300, 200);
      await fireEvent.press(screen.getByTestId('power-curve-unit-per-kg'));
      return screen.getByTestId('power-curve-ftp-label');
    }

    vaultIt('names the weight in kilograms for a metric athlete', async () => {
      useUnitPreference.setState({ unitPreference: 'metric' });

      expect(await showPerKg()).toHaveTextContent(/at 80 kg$/);
    });

    it('names the weight in pounds for an imperial athlete', async () => {
      useUnitPreference.setState({ unitPreference: 'imperial' });

      const legend = await showPerKg();
      expect(legend).toHaveTextContent(/at 176 lb$/);
      expect(legend).not.toHaveTextContent(/\d kg/);
    });
  });
});

describe('preferenceStores', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/shared/charts', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/activity/hooks/useActivities', 0);
  });

  /**
   * Preference Stores Tests
   *
   * Consolidated tests for preference-related stores.
   * Each section tests unique behaviours; shared patterns (init, corrupt JSON, persist)
   * are tested once thoroughly in RouteSettingsStore as the representative.
   *
   * - UnitPreferenceStore (three-tier metric/imperial resolution)
   * - RouteSettingsStore (clamping logic, setter isolation, optimistic updates)
   * - SportPreferenceStore (sport API types, colors, validation)
   * - summaryCardPreferences (reorder algorithm, metric toggle, sport defaults)
   * - MapPreferencesContext (React Context, style resolution, batch updates)
   */

  // Storage keys

  // ================================================================
  // UnitPreferenceStore
  // ================================================================

  describe('UnitPreferenceStore', () => {
    beforeEach(async () => {
      useUnitPreference.setState({
        unitPreference: 'auto',
        resolvedUnitSystem: null,
        isLoaded: false,
      });
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    describe('initialise()', () => {
      vaultIt('defaults to auto when nothing stored', async () => {
        await initialiseUnitPreference();
        expect(useUnitPreference.getState().unitPreference).toBe('auto');
      });

      it('restores valid values from storage', async () => {
        await AsyncStorage.setItem(UNIT_PREFERENCE_KEY, 'imperial');
        await useUnitPreference.getState().initialise();
        expect(useUnitPreference.getState().unitPreference).toBe('imperial');
      });
    });

    describe('resolveIsMetric() - the engine resolves', () => {
      const profileAnswering = (unitSystem: string | null, unitSystemSource = 'intervals.icu') =>
        (settings.getAthleteProfile as jest.Mock).mockReturnValue(
          unitSystem ? { unitSystem, unitSystemSource } : null
        );

      afterEach(() => {
        (settings.getAthleteProfile as jest.Mock).mockReset();
      });

      it('returns true for metric, false for imperial', async () => {
        await useUnitPreference.getState().setUnitPreference('metric');
        expect(resolveIsMetric()).toBe(true);

        await useUnitPreference.getState().setUnitPreference('imperial');
        expect(resolveIsMetric()).toBe(false);
      });

      it("answers from the record's unit system and what decided it", async () => {
        profileAnswering('imperial');
        await useUnitPreference.getState().setUnitPreference('auto');
        expect(resolveIsMetric()).toBe(false);
        expect(useUnitPreference.getState().resolvedUnitSystem).toEqual({
          system: 'imperial',
          decidedBy: 'intervals.icu',
        });

        profileAnswering('metric', 'athlete');
        await useUnitPreference.getState().setUnitPreference('metric');
        expect(resolveIsMetric()).toBe(true);
        expect(useUnitPreference.getState().resolvedUnitSystem?.decidedBy).toBe('athlete');
      });

      it('keeps the switched system when the profile is drawn from cache again', async () => {
        useAuthStore.setState({ isAuthenticated: true });
        const client = new QueryClient();
        const wrapper = ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        );
        profileAnswering('imperial');
        await useUnitPreference.getState().setUnitPreference('auto');
        const first = await renderHook(() => useAthlete(), { wrapper });
        await waitFor(() => expect(first.result.current.data?.unitSystem).toBe('imperial'));

        profileAnswering('metric', 'athlete');
        await useUnitPreference.getState().setUnitPreference('metric');
        expect(resolveIsMetric()).toBe(true);
        await renderHook(() => useAthlete(), { wrapper });

        expect(resolveIsMetric()).toBe(true);
        client.clear();
      });

      it('holds no copy of the intervals.icu preference', () => {
        const state = useUnitPreference.getState() as unknown as Record<string, unknown>;
        expect(state).not.toHaveProperty('intervalsPreferences');
        expect(state).not.toHaveProperty('setIntervalsPreferences');
      });

      it('hands the device system to the engine rather than the resolved answer', async () => {
        await useUnitPreference.getState().setUnitPreference('imperial');
        await initialiseUnitPreference();
        expect(await AsyncStorage.getItem('veloq-resolved-unit-system')).toBeNull();
        expect(await AsyncStorage.getItem('veloq-device-unit-system')).toBe('imperial');
      });

      describe('auto with no profile record reads the platform measurement system', () => {
        const getLocales = Localization.getLocales as jest.Mock;
        const withLocale = (regionCode: string | null, measurementSystem: unknown) => {
          getLocales.mockReturnValue([
            { languageTag: 'en', languageCode: 'en', regionCode, measurementSystem },
          ]);
          useUnitPreference.setState({ unitPreference: 'auto', resolvedUnitSystem: null });
        };

        afterEach(() => {
          getLocales.mockReset();
          getLocales.mockReturnValue([
            { languageTag: 'en-US', languageCode: 'en', regionCode: 'US' },
          ]);
        });

        it('takes the system setting over the region', () => {
          withLocale('AU', 'us');
          expect(resolveIsMetric()).toBe(false);
          withLocale('AU', 'uk');
          expect(resolveIsMetric()).toBe(false);
          withLocale('US', 'metric');
          expect(resolveIsMetric()).toBe(true);
        });

        it('falls back to the region when the system is not reported', () => {
          withLocale('US', null);
          expect(resolveIsMetric()).toBe(false);
          withLocale('AU', undefined);
          expect(resolveIsMetric()).toBe(true);
          withLocale(null, null);
          expect(resolveIsMetric()).toBe(true);
        });

        vaultIt('resolves metric when there is no locale at all', () => {
          getLocales.mockReturnValue([]);
          useUnitPreference.setState({ unitPreference: 'auto', resolvedUnitSystem: null });
          expect(resolveIsMetric()).toBe(true);
        });
      });
    });
  });

  // ================================================================
  // RouteSettingsStore - Most thorough (representative for persistence patterns)
  // ================================================================

  describe('RouteSettingsStore', () => {
    beforeEach(async () => {
      useRouteSettings.setState({
        settings: { ...DEFAULT_ROUTE_SETTINGS },
        isLoaded: false,
      });
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    describe('initialise() - Corruption Recovery', () => {
      vaultIt('loads valid settings', async () => {
        await AsyncStorage.setItem(
          ROUTE_SETTINGS_KEY,
          JSON.stringify({
            enabled: false,
          })
        );
        await initialiseRouteSettings();
        const state = useRouteSettings.getState();
        expect(state.settings.enabled).toBe(false);
        expect(state.isLoaded).toBe(true);
      });

      // typeof [] === 'object', so the array case verifies the type guard rejects arrays too.
      it('falls back to defaults for invalid JSON, wrong types, and arrays', async () => {
        await eachCorruptPayloadRecovers(
          ROUTE_SETTINGS_KEY,
          initialiseRouteSettings,
          ['not valid json', JSON.stringify({ enabled: 'not a boolean' }), '[1, 2, 3]'],
          () => {
            expect(useRouteSettings.getState().settings).toEqual(DEFAULT_ROUTE_SETTINGS);
            expect(
              (useRouteSettings.getState().settings as unknown as Record<string, unknown>)['0']
            ).toBeUndefined();
          }
        );
      });

      vaultIt('merges partial settings with defaults', async () => {
        await AsyncStorage.setItem(ROUTE_SETTINGS_KEY, JSON.stringify({ enabled: false }));
        await initialiseRouteSettings();
        expect(useRouteSettings.getState().settings.enabled).toBe(false);
      });

      it('drops the retired detectionStrictness key from a stored payload', async () => {
        await AsyncStorage.setItem(
          ROUTE_SETTINGS_KEY,
          JSON.stringify({
            enabled: true,
            autoCleanupEnabled: true,
            heatmapEnabled: true,
            detectionStrictness: 90,
          })
        );
        await initialiseRouteSettings();
        expect(useRouteSettings.getState().settings).toEqual(DEFAULT_ROUTE_SETTINGS);

        await useRouteSettings.getState().setEnabled(false);
        const stored = JSON.parse((await AsyncStorage.getItem(ROUTE_SETTINGS_KEY))!);
        expect(stored).not.toHaveProperty('detectionStrictness');
        expect(stored).not.toHaveProperty('autoCleanupEnabled');
      });

      it('sets isLoaded even when AsyncStorage throws', async () => {
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('fail'));
        await initialiseRouteSettings();
        expect(useRouteSettings.getState().isLoaded).toBe(true);
      });
    });

    describe('Optimistic Updates', () => {
      it('state changes even if write fails', async () => {
        (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('Write failed'));
        useRouteSettings.setState({
          settings: { ...DEFAULT_ROUTE_SETTINGS },
          isLoaded: true,
        });

        await useRouteSettings.getState().setEnabled(false);
        expect(useRouteSettings.getState().settings.enabled).toBe(false);
      });
    });

    describe('Synchronous Helpers', () => {
      vaultIt('isRouteMatchingEnabled reflects state', () => {
        useRouteSettings.setState({
          settings: {
            enabled: false,
          },
          isLoaded: true,
        });
        expect(isRouteMatchingEnabled()).toBe(false);
      });

      vaultIt('helpers work before initialisation', () => {
        useRouteSettings.setState({
          settings: DEFAULT_ROUTE_SETTINGS,
          isLoaded: false,
        });
        expect(isRouteMatchingEnabled()).toBe(true);
      });
    });
  });

  // ================================================================
  // SportPreferenceStore
  // ================================================================

  describe('SportPreferenceStore', () => {
    beforeEach(async () => {
      useSportPreference.setState({ primarySport: 'Cycling', isChosen: false, isLoaded: false });
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    describe('initialise()', () => {
      it('rejects invalid sport - falls back to default', async () => {
        await AsyncStorage.setItem(SPORT_PREFERENCE_KEY, 'Skiing');
        await useSportPreference.getState().initialise();
        expect(useSportPreference.getState().primarySport).toBe('Cycling');
      });
    });

    describe('adoptLibrarySport()', () => {
      it('takes the library dominant sport when nothing was chosen', async () => {
        await useSportPreference.getState().initialise();
        await useSportPreference.getState().adoptLibrarySport('Running');
        expect(useSportPreference.getState().primarySport).toBe('Running');
        expect(useSportPreference.getState().isChosen).toBe(false);
        expect(await AsyncStorage.getItem(SPORT_PREFERENCE_KEY)).toBeNull();
      });

      it('keeps a stored choice whatever the library holds', async () => {
        await AsyncStorage.setItem(SPORT_PREFERENCE_KEY, 'Cycling');
        await useSportPreference.getState().initialise();
        await useSportPreference.getState().adoptLibrarySport('Running');
        expect(useSportPreference.getState().primarySport).toBe('Cycling');
        expect(useSportPreference.getState().isChosen).toBe(true);
      });

      it('starts the next launch on the adopted default before any read', async () => {
        await useSportPreference.getState().initialise();
        await useSportPreference.getState().adoptLibrarySport('Swimming');
        useSportPreference.setState({ primarySport: 'Cycling', isChosen: false, isLoaded: false });
        await useSportPreference.getState().initialise();
        expect(useSportPreference.getState().primarySport).toBe('Swimming');
        expect(useSportPreference.getState().isChosen).toBe(false);
      });

      vaultIt('follows the library while the sport is still a default', async () => {
        await useSportPreference.getState().initialise();
        await useSportPreference.getState().adoptLibrarySport('Running');
        await useSportPreference.getState().adoptLibrarySport('Swimming');
        expect(useSportPreference.getState().primarySport).toBe('Swimming');
      });

      it('leaves the sport alone when the library names none', async () => {
        await useSportPreference.getState().initialise();
        await useSportPreference.getState().adoptLibrarySport('Running');
        await useSportPreference.getState().adoptLibrarySport(null);
        await useSportPreference.getState().adoptLibrarySport('Skiing');
        expect(useSportPreference.getState().primarySport).toBe('Running');
      });

      it('stops following the library once the athlete chooses', async () => {
        await useSportPreference.getState().initialise();
        await useSportPreference.getState().adoptLibrarySport('Running');
        await useSportPreference.getState().setPrimarySport('Cycling');
        await useSportPreference.getState().adoptLibrarySport('Running');
        expect(useSportPreference.getState().primarySport).toBe('Cycling');
        expect(useSportPreference.getState().isChosen).toBe(true);
      });

      it('waits for the stored choice before adopting', async () => {
        await AsyncStorage.setItem(SPORT_PREFERENCE_KEY, 'Swimming');
        await useSportPreference.getState().adoptLibrarySport('Running');
        expect(useSportPreference.getState().primarySport).toBe('Cycling');
      });
    });

    describe('setPrimarySport()', () => {
      vaultIt('updates and persists', async () => {
        await useSportPreference.getState().setPrimarySport('Swimming');
        expect(useSportPreference.getState().primarySport).toBe('Swimming');
        expect(await AsyncStorage.getItem(SPORT_PREFERENCE_KEY)).toBe('Swimming');
      });
    });

    vaultIt('initialiseSportPreference() delegates to store', async () => {
      await initialiseSportPreference();
      expect(useSportPreference.getState().isLoaded).toBe(true);
    });
  });

  // ================================================================
  // summaryCardPreferences
  // ================================================================

  describe('summaryCardPreferences', () => {
    beforeEach(async () => {
      useDashboardPreferences.setState({
        summaryCard: { ...DEFAULT_SUMMARY_CARD },
        isInitialised: false,
      });
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    describe('getMetricDefinition()', () => {
      vaultIt('resolves every id in AVAILABLE_METRICS and rejects unknown ids', () => {
        for (const metric of AVAILABLE_METRICS) {
          expect(getMetricDefinition(metric.id)?.id).toBe(metric.id);
        }
        expect(getMetricDefinition('notAMetric' as MetricId)).toBeUndefined();
      });
    });

    describe('setSummaryCardPreferences()', () => {
      vaultIt('partial update preserves other fields', () => {
        const original = { ...useDashboardPreferences.getState().summaryCard };
        useDashboardPreferences.getState().setSummaryCardPreferences({ showSparkline: false });
        expect(useDashboardPreferences.getState().summaryCard.showSparkline).toBe(false);
        expect(useDashboardPreferences.getState().summaryCard.heroMetric).toBe(original.heroMetric);
      });
    });

    describe('initialisation', () => {
      it("draws the engine's choice", async () => {
        const stored: SummaryCardPreferences = {
          enabled: false,
          heroMetric: 'hrv',
          showSparkline: false,
          supportingMetrics: ['hrv', 'rhr'],
        };
        (settings.getSummaryCardChoice as jest.Mock).mockReturnValueOnce(stored);
        await initialiseDashboardPreferences();
        expect(useDashboardPreferences.getState().summaryCard).toEqual(stored);
        expect(useDashboardPreferences.getState().isInitialised).toBe(true);
      });

      it('draws the default card when the engine has no answer', async () => {
        for (const answer of [
          () => null,
          () => {
            throw new Error('closed');
          },
        ]) {
          (settings.getSummaryCardChoice as jest.Mock).mockImplementationOnce(answer);
          useDashboardPreferences.setState({ isInitialised: false });
          await initialiseDashboardPreferences();
          expect(useDashboardPreferences.getState().summaryCard).toEqual(DEFAULT_SUMMARY_CARD);
          expect(useDashboardPreferences.getState().isInitialised).toBe(true);
        }
      });

      vaultIt('reads no preference blob of its own', async () => {
        await initialiseDashboardPreferences();
        const reads = (AsyncStorage.getItem as jest.Mock).mock.calls.map(([key]) => key);
        expect(reads).not.toContain('dashboard_summary_card');
      });
    });

    describe('persistence', () => {
      it('stores an edit through the engine', () => {
        useDashboardPreferences.getState().setSummaryCardPreferences({ heroMetric: 'form' });
        expect(settings.setSummaryCardChoice).toHaveBeenCalledWith({
          ...DEFAULT_SUMMARY_CARD,
          heroMetric: 'form',
        });
      });
    });
  });

  // ================================================================
  // MapPreferencesContext
  // ================================================================

  describe('MapPreferencesContext', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    beforeEach(async () => {
      await AsyncStorage.clear();
      jest.clearAllMocks();
    });

    vaultIt('throws when used outside provider', async () => {
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      await expect(
        (async () => {
          await renderHook(() => useMapPreferences());
        })()
      ).rejects.toThrow('useMapPreferences must be used within a MapPreferencesProvider');
      consoleSpy.mockRestore();
    });

    describe('Style Resolution', () => {
      vaultIt('returns default when no override, override when set', async () => {
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));

        expect(result.current.getStyleForActivity('Ride')).toBe('light');

        await act(async () => {
          await result.current.setActivityGroupStyle(['Ride'], 'satellite');
        });
        expect(result.current.getStyleForActivity('Ride')).toBe('satellite');
        expect(result.current.getStyleForActivity('Run')).toBe('light');
      });

      vaultIt('removes override when style is null', async () => {
        await AsyncStorage.setItem(
          MAP_PREFS_KEY,
          JSON.stringify({
            defaultStyle: 'light',
            activityTypeStyles: { Ride: 'dark' },
          })
        );
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));

        await act(async () => {
          await result.current.setActivityGroupStyle(['Ride'], null);
        });
        expect(result.current.getStyleForActivity('Ride')).toBe('light');
      });
    });

    describe('setDefaultStyle()', () => {
      vaultIt('updates default without affecting overrides', async () => {
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));

        await act(async () => {
          await result.current.setActivityGroupStyle(['Ride'], 'dark');
        });
        await act(async () => {
          await result.current.setDefaultStyle('satellite');
        });

        expect(result.current.getStyleForActivity('Ride')).toBe('dark');
        expect(result.current.preferences.defaultStyle).toBe('satellite');
      });
    });

    describe('setActivityGroupStyle() - Batch Updates', () => {
      vaultIt('updates multiple activity types at once', async () => {
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));

        await act(async () => {
          await result.current.setActivityGroupStyle(['Ride', 'VirtualRide', 'GravelRide'], 'dark');
        });
        expect(result.current.preferences.activityTypeStyles.Ride).toBe('dark');
        expect(result.current.preferences.activityTypeStyles.VirtualRide).toBe('dark');
        expect(result.current.preferences.activityTypeStyles.GravelRide).toBe('dark');
      });

      vaultIt('removes multiple overrides when null', async () => {
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));

        await act(async () => {
          await result.current.setActivityGroupStyle(['Ride', 'Run', 'Swim'], 'dark');
        });
        await act(async () => {
          await result.current.setActivityGroupStyle(['Ride', 'Run'], null);
        });

        expect(result.current.preferences.activityTypeStyles.Ride).toBeUndefined();
        expect(result.current.preferences.activityTypeStyles.Run).toBeUndefined();
        expect(result.current.preferences.activityTypeStyles.Swim).toBe('dark');
      });
    });

    describe('Persistence Validation', () => {
      it('rejects invalid JSON and uses defaults', async () => {
        await AsyncStorage.setItem(MAP_PREFS_KEY, 'not valid json');
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));
        expect(result.current.preferences.defaultStyle).toBe('light');
      });

      it('handles AsyncStorage read failure', async () => {
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('fail'));
        const { result } = await renderHook(() => useMapPreferences(), {
          wrapper: mapWrapper,
        });
        await waitFor(() => expect(result.current.isLoaded).toBe(true));
        expect(result.current.preferences.defaultStyle).toBe('light');
      });
    });
  });
});

type Case = [string, () => unknown, () => unknown];

const stores: Case[] = [
  ['theme', () => setThemePreference('dark'), () => useThemePreferenceStore.getState().preference],
  [
    'language',
    () => useLanguageStore.getState().setLanguage('fr'),
    () => useLanguageStore.getState().language,
  ],
  [
    'units',
    () => useUnitPreference.getState().setUnitPreference('imperial'),
    () => useUnitPreference.getState().unitPreference,
  ],
  [
    'primary sport',
    () => useSportPreference.getState().setPrimarySport('Running'),
    () => useSportPreference.getState().primarySport,
  ],
  [
    'heatmap',
    () => useHeatmapPreference.getState().setEnabled(!useHeatmapPreference.getState().enabled),
    () => useHeatmapPreference.getState().enabled,
  ],
  [
    'map layers',
    () => {
      useHeatmapPreference.getState().setRoutesVisible(true);
      useHeatmapPreference.getState().setDetailHeatmap('route', true);
      useHeatmapPreference.getState().setDetailContext('routes', 'activity', true);
    },
    () => {
      const { routesVisible, detailHeatmap, detailContext } = useHeatmapPreference.getState();
      return { routesVisible, detailHeatmap, detailContext };
    },
  ],
  [
    'tile budget',
    () => useTileCacheSettings.getState().setBudgetMb(2000),
    () => useTileCacheSettings.getState().budgetMb,
  ],
  [
    'debug overlays',
    () => useDebugStore.getState().setEnabled(true),
    () => useDebugStore.getState().enabled,
  ],
  [
    'notification category',
    () => useNotificationPreferences.getState().acceptPrivacy(),
    () => useNotificationPreferences.getState().privacyAccepted,
  ],
  [
    'notification prompt',
    () => useNotificationPrompt.getState().dismiss(),
    () => useNotificationPrompt.getState().dismissed,
  ],
  [
    'seen version',
    () => useWhatsNewStore.getState().markSeen('9.9.9'),
    () => useWhatsNewStore.getState().lastSeenVersion,
  ],
  [
    'support card',
    () => useSupportStore.getState().neverShowAgain(),
    () => useSupportStore.getState().permanentlyDismissed,
  ],
  [
    'paired sensors',
    () =>
      useSensorStore
        .getState()
        .addKnownSensor({ id: 'pod-1', name: 'Pod' } as Parameters<
          ReturnType<typeof useSensorStore.getState>['addKnownSensor']
        >[0]),
    () => useSensorStore.getState().knownSensors,
  ],
];

describe('a choice the engine refuses', () => {
  const settle = () => act(() => new Promise<void>((resolve) => setImmediate(resolve)));
  const refuse = () => {
    throw new Error('database is locked');
  };
  let writes: jest.SpyInstance[] = [];

  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
  });

  beforeEach(() => {
    const engine = require('@/shared/native/engine');
    writes = [
      jest.spyOn(engine, 'getEngine').mockReturnValue({} as never),
      jest.spyOn(settings, 'getSetting').mockReturnValue(undefined),
      jest.spyOn(settings, 'setSettings').mockImplementation(refuse),
      jest.spyOn(settings, 'setSetting').mockImplementation(refuse),
      jest.spyOn(settings, 'setNotificationPreferences').mockImplementation(refuse),
    ];
  });

  afterEach(() => writes.forEach((spy) => spy.mockRestore()));

  it.each(stores)('leaves %s on its stored value', async (_name, choose, shown) => {
    const stored = shown();
    await act(async () => {
      await choose();
    });
    await settle();
    expect(shown()).toEqual(stored);
  });

  it('is said on screen', () => {
    const shown = jest.spyOn(require('@/shared/ui/Notice'), 'showNotice');
    const stop = watchRefusedSettings();

    expect(writeSettingNow('theme', 'dark')).toBe(false);
    expect(shown).toHaveBeenCalledTimes(1);
    stop();
    shown.mockRestore();
  });

  it.each([
    ['form display', useFormDisplay as () => [unknown, (v: never) => Promise<void>], 'percent'],
    ['computed figures', useComputedFigures as () => [unknown, (v: never) => Promise<void>], false],
  ])('leaves %s on its stored value', async (_name, useChoice, next) => {
    const { result } = renderHook(() => useChoice());
    await settle();
    const stored = result.current[0];
    await act(() => result.current[1](next as never));
    expect(result.current[0]).toBe(stored);
  });
});
