import React from 'react';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FfiSourceKind, FfiSourceState, RangeCoverage } from 'veloqrs';
import FitnessScreen from '@/app/(tabs)/fitness';
import { getEngine } from '@/shared/native/engine';
import { fitnessScreenRead } from '../__shared__/fitnessScreenRead';
import { initialiseI18n, i18n } from '@/i18n';
import { formChartSeries, formZoneBands } from '@/features/fitness/lib/fitness';
import type { WellnessData } from '@/types';
import { ScrollView } from 'react-native';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { ActivityHeatmap, FTPTrendChart } from '@/features/stats';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { formatLocalDate } from '@/shared/time/localDay';

jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
}));

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('../__shared__/veloqrsStub').withOverrides(
        require('../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/useSyncStatus', [
    () => ({ useSyncState: () => null, useSyncStatus: () => null, useTrackStage: () => null }),
    () => jest.requireActual('@/shared/native/useSyncStatus'),
  ])
);

jest.mock('react-native-iap', () =>
  require('../__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/debug/tabSwitchTiming', () =>
  require('../__shared__/moduleVariants').variants('@/shared/debug/tabSwitchTiming', [
    () => ({ useTabFirstFrame: jest.fn() }),
    () => jest.requireActual('@/shared/debug/tabSwitchTiming'),
    () => ({
      useTabFirstFrame: jest.fn(),
    }),
  ])
);

jest.mock('@/shared/debug/renderTimer', () =>
  require('../__shared__/moduleVariants').variants('@/shared/debug/renderTimer', [
    () => ({
      logScreenRender: () => jest.fn(),
      logMemory: jest.fn(),
      recordAppMetric: jest.fn(),
    }),
    () => jest.requireActual('@/shared/debug/renderTimer'),
    () => ({
      logScreenRender: () => jest.fn(),
      logMemory: jest.fn(),
    }),
  ])
);

// What the library's connected sources say fitness is supplied by. Unset until a case says so,
// which is the engine still answering, and the screen keeps its own page.
let mockFitnessSupplied: boolean | undefined;
jest.mock('@/shared/native/useSyncHealth', () => ({
  ...jest.requireActual('@/shared/native/useSyncHealth'),
  useLibraryCan: (kind: number) =>
    kind === require('veloqrs').FfiDataKind.Fitness
      ? mockFitnessSupplied
      : jest.requireActual('@/shared/native/useSyncHealth').useLibraryCan(kind),
}));

jest.mock('@/shared/app/layoutSheet', () => ({
  openLayoutSheet: jest.fn(() => Promise.resolve(false)),
}));

const mockOpenExplainer = jest.fn();
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      router: { push: jest.fn(), setParams: jest.fn() },
      useLocalSearchParams: () => ({}),
    }),
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      router: { setParams: jest.fn() },
      useLocalSearchParams: () => ({}),
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      router: {
        setParams: (next: Record<string, string | undefined>) => {
          mockParams.current = { ...mockParams.current, ...next };
          for (const key of Object.keys(mockParams.current)) {
            if (mockParams.current[key] === undefined) delete mockParams.current[key];
          }
        },
      },
      useLocalSearchParams: () => mockParams.current,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      router: { push: jest.fn(), back: jest.fn() },
      useLocalSearchParams: () => ({}),
    }),
  ])
);

jest.mock('react-native-gesture-handler', () =>
  require('../__shared__/moduleVariants').variants('react-native-gesture-handler', [
    () => ({
      ...jest.requireActual('react-native-gesture-handler'),
      ScrollView: require('react-native').ScrollView,
    }),
    () => ({
      ...jest.requireActual('react-native-gesture-handler'),
      GestureHandlerRootView: require('react-native').View,
    }),
  ])
);

jest.mock('react-native-safe-area-context', () =>
  require('../__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    }),
    () => jest.requireActual('react-native-safe-area-context'),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/TopSafeAreaContext', [
    () => ({
      useTopSafeArea: () => ({ screenEdges: [] }),
      useScreenSafeAreaEdges: () => [],
      useWindowInsets: () => ({ top: 40, bottom: 0, left: 0, right: 0 }),
    }),
    () => jest.requireActual('@/shared/app/TopSafeAreaContext'),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => ({
      withScreenBoundary: (Component: unknown) => Component,
    }),
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
  ])
);

jest.mock('@/shared/app/useRevealChart', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useRevealChart', [
    () => ({
      useRevealChart: () => ({
        scrollRef: { current: null },
        onAnchorLayout: jest.fn(),
        onHeaderLayout: jest.fn(),
        onScrollBeginDrag: jest.fn(),
      }),
    }),
    () => jest.requireActual('@/shared/app/useRevealChart'),
  ])
);

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () =>
  require('../__shared__/moduleVariants').variants('@expo/vector-icons/MaterialCommunityIcons', [
    () => 'MaterialCommunityIcons',
    () => jest.requireActual('@expo/vector-icons/MaterialCommunityIcons'),
  ])
);

jest.mock('@/features/wellness', () =>
  require('../__shared__/moduleVariants').variants('@/features/wellness', [
    () => ({
      ...jest.requireActual('@/features/wellness'),
      useHasWellnessSource: () => true,
      useWellness: () => ({
        data: [],
        isLoading: false,
        isFetching: false,
        isPlaceholderData: false,
        isError: false,
        error: null,
        refetch: jest.fn(),
      }),
      useWellnessCoverage: () => require('veloqrs').RangeCoverage.Loaded,
    }),
    () => jest.requireActual('@/features/wellness'),
    () => ({
      timeRangeToDays: () => 90,
      useHasWellnessSource: () => true,
    }),
    () => ({
      ...jest.requireActual('@/features/wellness'),
      WellnessTrendsChart: () => null,
    }),
    () => ({
      ...jest.requireActual('@/features/wellness'),
      useFormZoneEdges: () => [-30, -10, 5, 25],
      useFormScale: () => ({ edges: [-30, -10, 5, 25], asPercent: false }),
    }),
  ])
);

jest.mock('@/features/stats', () =>
  require('../__shared__/moduleVariants').variants('@/features/stats', [
    () => ({
      ...jest.requireActual('@/features/stats'),
      PowerCurveChart: () => null,
      PaceCurveChart: () => null,
      useSeasonBests: () => ({
        efforts: [],
        climbing: [],
        climbingStatus: null,
        isLoading: false,
        headerSummary: null,
      }),
    }),
    () => jest.requireActual('@/features/stats'),
    () => {
      const { View } = require('react-native');
      return {
        ActivityHeatmap: ({ drawn }: { drawn: boolean }) => (
          <View testID={drawn ? 'activity-heatmap-canvas' : 'activity-heatmap-placeholder'} />
        ),
        WeeklySummary: () => <View testID="weekly-summary" />,
        SeasonComparison: () => <View testID="season-comparison" />,
        PeriodDayBar: () => <View testID="time-range" />,
        useCalendarPartlyDownloaded: () => false,
      };
    },
    () => {
      const { View } = require('react-native');
      return {
        ActivityHeatmap: () => <View testID="activity-heatmap" />,
        WeeklySummary: () => <View testID="weekly-summary" />,
        SeasonComparison: () => <View testID="season-comparison" />,
        PeriodDayBar: (props: object) => {
          const { PeriodPicker } = require('@/shared/ui');
          return <PeriodPicker testID="fitness-range" {...props} />;
        },
        useCalendarPartlyDownloaded: () => false,
      };
    },
    () => ({
      ...jest.requireActual('@/features/stats'),
      usePaceCurve: () => ({ data: undefined }),
      useSeasonBests: () => ({
        efforts: [],
        climbing: [],
        climbingStatus: null,
        isLoading: false,
        headerSummary: null,
      }),
    }),
  ])
);

jest.mock('@/shared/native/useRangeCoverage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/useRangeCoverage', [
    () => ({
      ...jest.requireActual('@/shared/native/useRangeCoverage'),
      useRangeCoverage: () => require('veloqrs').RangeCoverage.Loaded,
    }),
    () => jest.requireActual('@/shared/native/useRangeCoverage'),
  ])
);

jest.mock('@/features/fitness/components/sections', () =>
  require('../__shared__/moduleVariants').variants('@/features/fitness/components/sections', [
    () => {
      const { View } = require('react-native');
      return {
        FitnessChartCard: () => <View testID="fitness-chart-canvas" />,
        PerformanceCurveSection: jest.requireActual(
          '@/features/fitness/components/sections/PerformanceCurveSection'
        ).PerformanceCurveSection,
        FitnessTrendSections: () => <View testID="fitness-trends" />,
        FitnessThresholdSections: () => <View testID="fitness-thresholds" />,
        FitnessDecouplingSection: () => null,
        FitnessDefinitionsCard: View,
        WellnessTrendsCard: () => <View testID="wellness-card" />,
      };
    },
    () => jest.requireActual('@/features/fitness/components/sections'),
    () => {
      const { View } = require('react-native');
      return {
        FitnessChartCard: () => <View testID="fitness-chart-canvas" />,
        PerformanceCurveSection: () => <View testID="performance-curves" />,
        FitnessTrendSections: () => <View testID="fitness-trends" />,
        FitnessThresholdSections: () => <View testID="fitness-thresholds" />,
        FitnessDecouplingSection: () => null,
        FitnessDefinitionsCard: View,
        WellnessTrendsCard: () => <View testID="wellness-card" />,
      };
    },
  ])
);

jest.mock('@/features/fitness/components/BestEffortsHeaderButton', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/fitness/components/BestEffortsHeaderButton',
    [
      () => ({
        BestEffortsHeaderButton: () => null,
      }),
      () => jest.requireActual('@/features/fitness/components/BestEffortsHeaderButton'),
    ]
  )
);

jest.mock('@/features/fitness/components/FitnessHeaderMenu', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/fitness/components/FitnessHeaderMenu',
    [
      () => ({ FitnessHeaderMenu: () => null }),
      () => jest.requireActual('@/features/fitness/components/FitnessHeaderMenu'),
    ]
  )
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({ t: (key: string) => key }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/ui',
    [
      () => jest.requireActual('@/shared/ui'),
      () => {
        const { View } = require('react-native');
        return {
          Card: jest.requireActual('@/shared/ui/Card').Card,
          Button: jest.requireActual('@/shared/ui/Button').Button,
          Spinner: View,
          IconButton: jest.requireActual('@/shared/ui/IconButton').IconButton,
          ScreenSafeAreaView: View,
          useBottomClearance: () => 0,
          useScrollEndInset: () => 0,
          ChartSkeleton: View,
          ErrorState: View,
          PeriodPicker: () => <View testID="time-range" />,
        };
      },
      () => {
        const { View } = require('react-native');
        return {
          Card: jest.requireActual('@/shared/ui/Card').Card,
          Button: jest.requireActual('@/shared/ui/Button').Button,
          Spinner: View,
          IconButton: jest.requireActual('@/shared/ui/IconButton').IconButton,
          ScreenSafeAreaView: View,
          useBottomClearance: () => 0,
          useScrollEndInset: () => 0,
          ChartSkeleton: View,
          PeriodPicker: jest.requireActual('@/shared/ui/PeriodPicker').PeriodPicker,
        };
      },
      () => {
        const { View } = require('react-native');
        return {
          Button: jest.requireActual('@/shared/ui/Button').Button,
          Card: jest.requireActual('@/shared/ui/Card').Card,
          Spinner: jest.requireActual('@/shared/ui/Spinner').Spinner,
          IconButton: jest.requireActual('@/shared/ui/IconButton').IconButton,
          ScreenSafeAreaView: View,
          useBottomClearance: () => 0,
          useScrollEndInset: () => 0,
          ChartSkeleton: View,
          PeriodPicker: () => <View testID="time-range" />,
        };
      },
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        useTheme: () => ({ isDark: false }),
      }),
      () => ({
        useTheme: () => ({ isDark: false, colors: {} }),
      }),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: mockDark }),
      }),
    ],
    1
  )
);

jest.mock('@/features/fitness', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/fitness',
    [
      () => jest.requireActual('@/features/fitness'),
      () => {
        const { View } = require('react-native');
        return {
          ...jest.requireActual('@/features/fitness/lib/fitnessLayout'),
          FitnessChartCard: () => <View testID="fitness-chart-canvas" />,
          PerformanceCurveSection: () => <View testID="performance-curves" />,
          FitnessTrendSections: () => <View testID="fitness-trends" />,
          FitnessThresholdSections: () => <View testID="fitness-thresholds" />,
          FitnessDecouplingSection: () => null,
          WellnessTrendsCard: ({ drawn }: { drawn: boolean }) => (
            <View testID={drawn ? 'wellness-chart-canvas' : 'wellness-chart-shimmer'} />
          ),
          FitnessSportRow: () => <View testID="sport-toggle" />,
          BestEffortsHeaderButton: () => null,
          FitnessHeaderMenu: (props: { onEditLayout: () => void }) => {
            const {
              FitnessHeaderMenu,
            } = require('@/features/fitness/components/FitnessHeaderMenu');
            return <FitnessHeaderMenu {...props} />;
          },
          useFitnessRefresh: () => ({ isRefreshing: false, onRefresh: jest.fn() }),
          useFitnessScreenData: () => ({
            blocks: require('../__shared__/fitnessScreenRead').DEFAULT_FITNESS_BLOCKS,
            training: {
              retry: jest.fn(),
              windows: {
                heatmap: { first: new Date(2026, 0, 5), last: new Date(2026, 5, 17) },
              },
            },
            wellness: [],
            activities: [],
            eftpChanges: [],
            sportFamilies: [],
            isLoading: false,
            isFetching: false,
            isError: false,
            refetch: jest.fn(),
          }),
          useValueWhileActive: jest.requireActual('@/features/fitness/hooks/useValueWhileActive')
            .useValueWhileActive,
          useFitnessPlace: jest.requireActual('@/features/fitness/hooks/useFitnessPlace')
            .useFitnessPlace,
          useFitnessWindow: () => ({
            timeRange: '3m',
            changeTimeRange: jest.fn(),
            sharedSelectedIdx: { value: -1 },
            chartInteracting: false,
            selectedDate: null,
            handleInteractionChange: jest.fn(),
            handleDateSelect: jest.fn(),
          }),
          useSportPreference: () => ({
            primarySport: 'Cycling',
            adoptLibrarySport: jest.fn(),
          }),
          FORM_ZONE_COLORS: { optimal: 'green' },
        };
      },
      () => {
        const React = require('react');
        const { Text, View } = require('react-native');
        return {
          ...jest.requireActual('@/features/fitness/lib/fitnessLayout'),
          FitnessChartCard: () => <View testID="fitness-chart-canvas" />,
          PerformanceCurveSection: () => <View testID="performance-curves" />,
          FitnessTrendSections: (props: { sportMode: string }) => {
            mockTrendsProps.push(props);
            return <View testID="fitness-trends" />;
          },
          FitnessThresholdSections: () => <View testID="fitness-thresholds" />,
          FitnessDecouplingSection: () => null,
          WellnessTrendsCard: () => <View testID="wellness-card" />,
          FitnessSportRow: ({ sportMode }: { sportMode: string }) => (
            <View testID="fitness-sport-toggle">
              <Text>{sportMode}</Text>
            </View>
          ),
          BestEffortsHeaderButton: () => null,
          FitnessHeaderMenu: (props: { onEditLayout: () => void }) => {
            const {
              FitnessHeaderMenu,
            } = require('@/features/fitness/components/FitnessHeaderMenu');
            return <FitnessHeaderMenu {...props} />;
          },
          useFitnessRefresh: () => ({ isRefreshing: false, onRefresh: jest.fn() }),
          useFitnessScreenData: () => ({
            blocks: require('../__shared__/fitnessScreenRead').DEFAULT_FITNESS_BLOCKS,
            training: {
              retry: jest.fn(),
              windows: {
                heatmap: { first: new Date(2026, 0, 5), last: new Date(2026, 5, 17) },
              },
            },
            wellness: [],
            activities: [],
            eftpChanges: [],
            sportFamilies: [],
            isLoading: false,
            isFetching: false,
            isError: false,
            refetch: jest.fn(),
          }),
          useValueWhileActive: jest.requireActual('@/features/fitness/hooks/useValueWhileActive')
            .useValueWhileActive,
          useFitnessPlace: jest.requireActual('@/features/fitness/hooks/useFitnessPlace')
            .useFitnessPlace,
          useFitnessWindow: () => {
            const [timeRange, changeTimeRange] = React.useState('3m');
            return {
              timeRange,
              changeTimeRange,
              sharedSelectedIdx: { value: -1 },
              chartInteracting: false,
              selectedDate: null,
              handleInteractionChange: jest.fn(),
              handleDateSelect: jest.fn(),
            };
          },
          useSportPreference: () => ({
            primarySport: 'Running',
            isLoaded: true,
            adoptLibrarySport: jest.fn(),
          }),
        };
      },
      () => {
        const { View } = require('react-native');
        return {
          ...jest.requireActual('@/features/fitness/lib/fitnessLayout'),
          FitnessChartCard: (props: unknown) => {
            mockCardProps.push(props);
            return <View testID="fitness-chart-canvas" />;
          },
          PerformanceCurveSection: () => <View testID="performance-curves" />,
          FitnessTrendSections: () => <View testID="fitness-trends" />,
          FitnessThresholdSections: () => <View testID="fitness-thresholds" />,
          FitnessDecouplingSection: () => null,
          FitnessDefinitionsCard: View,
          WellnessTrendsCard: (props: unknown) => {
            mockWellnessCardProps.push(props);
            return <View testID="wellness-card" />;
          },
          FitnessSportRow: () => <View testID="sport-toggle" />,
          BestEffortsHeaderButton: () => null,
          FitnessHeaderMenu: (props: { onEditLayout: () => void }) => {
            const {
              FitnessHeaderMenu,
            } = require('@/features/fitness/components/FitnessHeaderMenu');
            return <FitnessHeaderMenu {...props} />;
          },
          useFitnessRefresh: () => ({ isRefreshing: false, onRefresh: jest.fn() }),
          useFitnessScreenData: () => ({
            blocks: [
              'chart',
              'wellness',
              'week',
              'calendar',
              'performance',
              'thresholds',
              'decoupling',
              'trends',
              'season',
            ].map((id) => ({ id, shown: true, anchor: false })),
            training: {
              retry: jest.fn(),
              windows: {
                heatmap: { first: new Date(2026, 0, 5), last: new Date(2026, 5, 17) },
              },
            },
            wellness: undefined,
            activities: [],
            eftpChanges: [],
            sportFamilies: [],
            isLoading: false,
            isFetching: false,
            isError: true,
            error: mockError,
            refetch: mockRefetch,
          }),
          useValueWhileActive: jest.requireActual('@/features/fitness/hooks/useValueWhileActive')
            .useValueWhileActive,
          useFitnessPlace: jest.requireActual('@/features/fitness/hooks/useFitnessPlace')
            .useFitnessPlace,
          useFitnessWindow: () => ({
            timeRange: '3m',
            changeTimeRange: jest.fn(),
            sharedSelectedIdx: { value: -1 },
            chartInteracting: false,
            selectedDate: mockSelectedDate.current,
            selectedValues: null,
            handleInteractionChange: jest.fn(),
            handleDateSelect: jest.fn(),
          }),
          useSportPreference: () => ({
            primarySport: 'Cycling',
            adoptLibrarySport: jest.fn(),
          }),
          FORM_ZONE_COLORS: { optimal: 'green' },
        };
      },
    ],
    1
  )
);

jest.mock('@/features/fitness/hooks/useZoneDistribution', () =>
  require('../__shared__/moduleVariants').variants('@/features/fitness/hooks/useZoneDistribution', [
    () => jest.requireActual('@/features/fitness/hooks/useZoneDistribution'),
    () => ({
      useZoneDistribution: () => undefined,
      useZoneRead: () => ({ rows: undefined, series: [] }),
    }),
  ])
);

jest.mock('@/features/fitness/components', () =>
  require('../__shared__/moduleVariants').variants('@/features/fitness/components', [
    () => jest.requireActual('@/features/fitness/components'),
    () => ({
      FitnessChart: () => null,
      FormZoneChart: () => null,
    }),
  ])
);

jest.mock('@/features/fitness/components/sections/FitnessChartCard', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/fitness/components/sections/FitnessChartCard',
    [() => jest.requireActual('@/features/fitness/components/sections/FitnessChartCard')]
  )
);

jest.mock('@/shared/native/syncRefresh', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/syncRefresh',
    [
      () => jest.requireActual('@/shared/native/syncRefresh'),
      () => ({
        requestSyncRefresh: jest.fn(),
        cancelSyncRefresh: jest.fn(),
      }),
    ],
    1
  )
);

const listeners = new Map<string, Set<() => void>>();

const totals = (count: number, hours: number) => ({
  count,
  totalDuration: hours * 3600,
  totalDistance: count * 10_000,
  totalTss: count * 50,
  loadlessCount: 0,
});

const engine = {
  subscribe: jest.fn((event: string, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
    return () => set.delete(cb);
  }),
  rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
  getZoneDistribution: jest.fn(() => ({ seconds: [60, 30], shares: [67, 33], names: [] })),
  getPowerCurve: jest.fn(() => null),
  getPaceCurve: jest.fn(() => null),
  syncPowerCurve: jest.fn(),
  syncPaceCurve: jest.fn(),
  getFitnessScreenData: fitnessScreenRead({
    heatmap: (_first, last) => [
      { date: last, intensity: 3, maxDuration: 6000, totalDuration: 6000, activityCount: 2 },
    ],
    period: () => totals(2, 4),
  }),
  getTrainingScreenData: jest.fn(),
  getFeedCards: jest.fn(() => []),
  getWellnessSource: jest.fn(() => undefined),
};

async function mountVisitedPages() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <FitnessScreen />
    </QueryClientProvider>
  );
  for (const place of ['performance', 'trends', 'fitness']) {
    await fireEvent.press(await screen.findByTestId(`tab-${place}`));
  }
  return view;
}

const day = (id: string, over: Partial<WellnessData>) => ({ id, ...over }) as WellnessData;

function pinnedOn(place: string) {
  const scroll = within(screen.getByTestId(`tab-page-${place}`)).UNSAFE_getByType(ScrollView);
  const sticky = scroll.props.stickyHeaderIndices as number[] | undefined;
  const header = within(scroll).queryByTestId('fitness-pinned-header');
  const first = React.Children.toArray(scroll.props.children)[0] as React.ReactElement<{
    testID?: string;
  }>;
  const ids = header
    ? header
        .findAll((node) => typeof node.props.testID === 'string', {
          deep: true,
        })
        .map((node) => node.props.testID as string)
    : [];
  return {
    sticky,
    firstIsHeader: first?.props.testID === 'fitness-pinned-header',
    ids,
  };
}

const mockParams: { current: Record<string, string | undefined> } = {
  current: {},
};

const mockTrendsProps: { sportMode: string }[] = [];

const engineFitness = {
  subscribe: jest.fn((event: string, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
    return () => set.delete(cb);
  }),
  rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
  getLibrarySources: () => [{ kind: FfiSourceKind.Intervals, state: FfiSourceState.Connected }],
  getFitnessScreenData: fitnessScreenRead({
    heatmap: (_first, last) => [
      { date: last, intensity: 3, maxDuration: 6000, totalDuration: 6000, activityCount: 2 },
    ],
    period: () => totals(2, 4),
  }),
  getTrainingScreenData: jest.fn(),
  getFeedCards: jest.fn(() => []),
  getWellnessSource: jest.fn(() => undefined),
};

async function mountScreenFitnessScreenReads() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = await render(
    <QueryClientProvider client={client}>
      <FitnessScreen />
    </QueryClientProvider>
  );
  // Every page visited and every staged card mounted, the calendar, the week
  // and the year among them.
  for (const place of ['performance', 'trends', 'calendar']) {
    const tab = await screen.findByTestId(`tab-${place}`);
    await fireEvent.press(tab);
  }
  const calendar = within(screen.getByTestId('tab-page-calendar'));
  await waitFor(() => expect(calendar.getByTestId('weekly-summary')).toBeTruthy());
  await waitFor(() => expect(calendar.getByText(i18n.t('stats.activityCalendar'))).toBeTruthy());
  // The pages out of view are hidden from the accessibility tree, not unmounted.
  const hidden = { includeHiddenElements: true } as const;
  const trends = within(screen.getByTestId('tab-page-trends', hidden));
  await waitFor(() =>
    expect(trends.getByText(i18n.t('stats.seasonComparison'), hidden)).toBeTruthy()
  );
  expect(screen.getByTestId('performance-curves', hidden)).toBeTruthy();
  expect(screen.getByTestId('fitness-trends', hidden)).toBeTruthy();
  return view;
}

const mockError = { tag: 'Database' };

const mockRefetch = jest.fn();

const mockCardProps: unknown[] = [];

const mockWellnessCardProps: unknown[] = [];

const mockSelectedDate: { current: string | null } = { current: null };

let mockDark = false;

afterAll(settleVariants);

describe('fitnessRangeReads', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-gesture-handler', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/shared/app/useRevealChart', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/components/sections', 0);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/fitness', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
  });

  /**
   * Scenario: the zone, coverage and curve reads feed only the Trends and
   * Performance pages, which stay mounted once visited, yet a range change made
   * on the Fitness page re-ran every one of them in the tap's render.
   *
   * Expected behaviour: a range pressed on a page that does not show those
   * reads makes none of them; the page that does shows the range chosen when it
   * is next in front.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engine as unknown as ReturnType<typeof getEngine>
    );
  });

  describe('a range change on the Fitness page', () => {
    it('reads the chosen range when the Trends page is next in front', async () => {
      await mountVisitedPages();
      const pill = within(screen.getByTestId('tab-page-fitness')).getByTestId('fitness-range-6m');
      await fireEvent.press(pill);
      engine.getZoneDistribution.mockClear();

      await fireEvent.press(await screen.findByTestId('tab-trends'));

      expect(engine.getZoneDistribution).toHaveBeenCalled();
      const [, , start, end] = engine.getZoneDistribution.mock.calls[0] as unknown as number[];
      expect((end - start) / 86400).toBeGreaterThan(150);
    });
  });
});

describe('fitnessDayGrid', () => {
  beforeAll(async () => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-gesture-handler', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/shared/app/useRevealChart', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/components/sections', 1);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/fitness', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 1);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
    await initialiseI18n();
  });

  /**
   * Scenario: the Fitness page pins the period bar over its charts, and the
   * chart card drew a day strip of its own under the plot.
   *
   * Expected behaviour: the year's day grid sits in the pinned bar, the card has
   * no strip, and a day selected on the grid is the day the charts read.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
      ...engineFitness,
      getWellnessDays: jest.fn(() => ({
        days: [],
        coverage: RangeCoverage.Loaded,
        formAsPercent: false,
        formZoneEdges: [],
      })),
      getWellnessSource: jest.fn(() => undefined),
    } as unknown as ReturnType<typeof getEngine>);
  });

  it('pins the day grid, and a day selected on it reaches the fitness chart', async () => {
    const dayClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={dayClient}>
        <FitnessScreen />
      </QueryClientProvider>
    );
    const page = () => within(screen.getByTestId('tab-page-fitness'));
    // A memo component's instance carries the component inside it as its type.
    const chartDay = () => page().UNSAFE_getByType(FitnessChart.type).props.selectedDate;
    await waitFor(() => expect(page().getByTestId('fitness-form-zone-chart')).toBeTruthy());

    expect(pinnedOn('fitness').ids).toContain('fitness-range-grid');
    expect(page().queryByTestId('fitness-activity-dots')).toBeNull();
    expect(chartDay()).toBeNull();

    await fireEvent(page().getByTestId('fitness-range-days'), 'accessibilityTap');

    expect(chartDay()).toBe(formatLocalDate(new Date()));
    expect(page().getByTestId('fitness-range-day-line')).toBeTruthy();

    await fireEvent.press(page().getByTestId('fitness-range-day-clear'));
    expect(chartDay()).toBeNull();
    expect(page().getByTestId('fitness-range-1m')).toBeTruthy();
    dayClient.clear();
  });

  it('pins the day grid above the sport row on Performance and on Trends', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <FitnessScreen />
      </QueryClientProvider>
    );

    for (const place of ['performance', 'trends']) {
      await fireEvent.press(await screen.findByTestId(`tab-${place}`));
      const ids = pinnedOn(place).ids;
      const grid = ids.indexOf('fitness-range-grid');
      const sport = ids.findIndex((id) => id.startsWith('fitness-sport-toggle'));
      expect(grid).toBeGreaterThanOrEqual(0);
      expect(sport).toBeGreaterThan(grid);
    }
    client.clear();
  });

  it('pins the day grid on the Calendar page, and a day selected on it reaches the calendar card', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <FitnessScreen />
      </QueryClientProvider>
    );
    await fireEvent.press(await screen.findByTestId('tab-calendar'));
    const calendar = within(screen.getByTestId('tab-page-calendar'));
    const cardDay = () => calendar.UNSAFE_getByType(ActivityHeatmap).props.selectedDate;

    expect(pinnedOn('calendar').ids).toContain('fitness-range-grid');
    expect(cardDay()).toBeNull();

    await fireEvent(calendar.getByTestId('fitness-range-days'), 'accessibilityTap');

    expect(cardDay()).toBe(formatLocalDate(new Date()));
    client.clear();
  });

  it('reaches the eFTP trend with a day selected on the Performance grid', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <FitnessScreen />
      </QueryClientProvider>
    );
    await fireEvent.press(await screen.findByTestId('tab-performance'));
    const performance = within(screen.getByTestId('tab-page-performance'));
    await waitFor(() => expect(performance.getByTestId('fitness-section-trends')).toBeTruthy());
    const eftpDay = () => performance.UNSAFE_getByType(FTPTrendChart).props.selectedDate;
    expect(eftpDay()).toBeNull();

    await fireEvent(performance.getByTestId('fitness-range-days'), 'accessibilityTap');

    expect(eftpDay()).toBe(formatLocalDate(new Date()));
    client.clear();
  });
});

describe('fitnessBestEffortsTrophy', () => {
  beforeAll(async () => {
    useVariant('@/shared/debug/tabSwitchTiming', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useRevealChart', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/stats', 4);
    useVariant('@/features/fitness', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('react-native-iap', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 1);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/components/sections', 2);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    await initialiseI18n();
  });

  /**
   * Scenario: the engine's screen read says whether a best effort is new.
   * Expected behaviour: the header trophy is drawn as new exactly when it does.
   */

  it.each([
    [7, 1],
    [undefined, 0],
  ])('with newBestEffortsDays %s draws %s new trophies', async (isNew, shines) => {
    const engineNew = {
      ...engineFitness,
      getFitnessScreenData: fitnessScreenRead({ newBestEffortsDays: isNew }),
    };
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineNew as unknown as ReturnType<typeof getEngine>
    );

    await mountScreenFitnessScreenReads();

    expect(screen.getAllByTestId('fitness-best-efforts-button').length).toBeGreaterThan(0);
    expect(
      screen.queryAllByTestId('fitness-best-efforts-trophy', { includeHiddenElements: true })
    ).toHaveLength(shines);
  });

  it('carries the jobs mark at the far right of the title bar, after the best-efforts button', async () => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineFitness as unknown as ReturnType<typeof getEngine>
    );
    await mountScreenFitnessScreenReads();

    const ids = screen.root
      .findAll((node) => typeof node.props.testID === 'string' && typeof node.type === 'string')
      .map((node) => node.props.testID as string);
    expect(ids).toContain('background-jobs-header-item');
    expect(ids.indexOf('background-jobs-header-item')).toBeGreaterThan(
      ids.indexOf('fitness-best-efforts-button')
    );
  });
});

describe('fitnessFormZones', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 1);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('expo-router', 1);
    useVariant('react-native-gesture-handler', 1);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/shared/app/useRevealChart', 1);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
    useVariant('@/features/wellness', 1);
    useVariant('@/features/stats', 1);
    useVariant('@/shared/native/useRangeCoverage', 1);
    useVariant('@/features/fitness/components/sections', 1);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/fitness', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
  });

  /**
   * Scenario: `icu_form_as_percent` decides what the form number on every screen
   * means, and the engine states each day's form, zone and text in the athlete's
   * unit. A chart that re-derived any of them from the loads drew bands and
   * readings that did not match the athlete's own setting.
   *
   * Expected behaviour: the chart series carries exactly what the engine stated
   * for each day, a day with no stated form is a gap in its slot, and the bands
   * sit at the edges the engine sent.
   */

  describe('the chart series', () => {
    it('carries each day the form, zone and text the engine stated, oldest first', () => {
      const series = formChartSeries([
        day('2026-01-02', { ctl: 50, atl: 70, form: -40, formZone: 'highRisk', formText: '-40%' }),
        day('2026-01-01', { ctl: 40, atl: 40, form: 0, formZone: 'greyZone', formText: '0%' }),
      ]);
      expect(series.map((p) => [p.date, p.form, p.zone, p.text])).toEqual([
        ['2026-01-01', 0, 'greyZone', '0%'],
        ['2026-01-02', -40, 'highRisk', '-40%'],
      ]);
    });

    it('keeps an empty text the engine stated as the text, not as a gap', () => {
      const series = formChartSeries([
        day('2026-01-01', { ctl: 40, atl: 40, form: 0, formZone: 'greyZone', formText: '' }),
      ]);
      expect(series.map((p) => [p.form, p.text])).toEqual([[0, '']]);
    });

    it('keeps a day with no stated form as a gap in its slot', () => {
      const series = formChartSeries([
        day('2026-01-01', { ctl: 50, atl: 60, form: -20, formZone: 'optimal', formText: '-20%' }),
        day('2026-01-02', { ctl: 0, atl: 10 }),
        day('2026-01-03', {}),
      ]);
      expect(series.map((p) => p.x)).toEqual([0, 1, 2]);
      expect(series.map((p) => [p.form, p.zone, p.text])).toEqual([
        [-20, 'optimal', '-20%'],
        [null, null, null],
        [null, null, null],
      ]);
    });
  });

  describe('the zone bands', () => {
    it('meet at the edges the engine sent, lowest first', () => {
      const bands = formZoneBands([-8, -4, 2, 9]);
      expect(bands.optimal).toEqual({ min: -8, max: -4 });
      expect(bands.greyZone).toEqual({ min: -4, max: 2 });
      expect(bands.fresh).toEqual({ min: 2, max: 9 });
      expect(bands.highRisk?.max).toBe(-8);
      expect(bands.transition?.min).toBe(9);
    });

    it('draw nothing before the engine has sent its edges', () => {
      expect(formZoneBands([])).toEqual({});
      expect(formZoneBands([-8, -4])).toEqual({});
    });
  });
});

describe('fitnessStartPage', () => {
  beforeAll(async () => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('expo-router', 3);
    useVariant('react-native-gesture-handler', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/shared/app/useRevealChart', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    // The engine's own answer, not the stub that says every library has wellness.
    useVariant('@/features/wellness', 1);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/components/sections', 1);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/fitness', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 1);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
    await initialiseI18n();
  });

  /**
   * Scenario: a library with no intervals.icu account and no health store opened the Fitness
   * tab, which then drew its range bar and one line about where load comes from, the rest of
   * the screen blank.
   *
   * Expected behaviour: such a library opens on Calendar, with all four pages still in the
   * strip. A library with wellness alone opens on Fitness, and a link that names a page is
   * taken as it is named.
   */

  /** The library's sources: no connected source, and a health store or none for wellness. */
  function mountWith(wellnessAvailable: boolean, fitnessSupplied: boolean) {
    mockFitnessSupplied = fitnessSupplied;
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
      ...engineFitness,
      getLibrarySources: () => [],
      getWellnessDays: jest.fn(() => ({
        days: [],
        coverage: RangeCoverage.Loaded,
        formAsPercent: false,
        formZoneEdges: [],
      })),
      getWellnessSource: jest.fn(() => ({
        available: wellnessAvailable,
        kind: undefined,
        selfReport: false,
        fitnessHeld: false,
      })),
    } as unknown as ReturnType<typeof getEngine>);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <FitnessScreen />
      </QueryClientProvider>
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    mockParams.current = {};
  });

  afterEach(() => {
    mockFitnessSupplied = undefined;
  });

  vaultIt('opens on Calendar when nothing brings fitness or wellness', async () => {
    await mountWith(false, false);

    expect(await screen.findByTestId('tab-page-calendar')).toBeTruthy();
    expect(screen.queryByTestId('tab-page-fitness')).toBeNull();
    for (const place of ['fitness', 'calendar', 'performance', 'trends']) {
      expect(screen.getByTestId(`tab-${place}`)).toBeTruthy();
    }
  });

  vaultIt('opens on Fitness when a health store brings wellness alone', async () => {
    await mountWith(true, false);

    expect(await screen.findByTestId('tab-page-fitness')).toBeTruthy();
    expect(screen.queryByTestId('tab-page-calendar')).toBeNull();
  });

  vaultIt('keeps the page a link names, even for a library with neither', async () => {
    mockParams.current = { tab: 'fitness' };
    await mountWith(false, false);

    expect(await screen.findByTestId('tab-page-fitness')).toBeTruthy();
    expect(screen.queryByTestId('tab-page-calendar')).toBeNull();
  });
});

describe('fitnessLoadExplanation', () => {
  beforeAll(async () => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-gesture-handler', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/shared/app/useRevealChart', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/components/sections', 1);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/fitness', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 1);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
    await initialiseI18n();
  });

  beforeEach(() => {
    mockOpenExplainer.mockClear();
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
      ...engineFitness,
      getFitnessScreenData: fitnessScreenRead({ servedRides: 3 }),
      getWellnessDays: jest.fn(() => ({
        days: [],
        coverage: RangeCoverage.Loaded,
        formAsPercent: false,
        formZoneEdges: [],
      })),
      getWellnessSource: jest.fn(() => undefined),
    } as unknown as ReturnType<typeof getEngine>);
  });

  /**
   * Scenario: intervals.icu served the loads of rides in the window the Fitness page reads.
   * Expected behaviour: the chart's explanation opens with what a load is, and names
   * intervals.icu as the source that works the loads out.
   */
  vaultIt('opens the chart explanation with what a load is and who works it out', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <FitnessScreen />
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByTestId('fitness-about-button')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('fitness-about-button'));
    client.clear();

    const request = mockOpenExplainer.mock.calls.at(-1)?.[0] as {
      explanation: { rows: { key: string }[] };
    };
    const keys = request.explanation.rows.map((row) => row.key);
    expect(keys[0]).toBe('load');
    expect(keys).toContain('method');
  });
});
