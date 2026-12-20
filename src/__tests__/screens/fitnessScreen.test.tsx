import React from 'react';
import { fireEvent, render, screen, within, act, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactTestInstance } from 'react-test-renderer';
import { FfiSourceKind, FfiSourceState, RangeCoverage, type FitnessScreenWindows } from 'veloqrs';
import FitnessScreen from '@/app/(tabs)/fitness';
import { getEngine } from '@/shared/native/engine';
import {
  fitnessScreenRead,
  NO_FITNESS_PARTS,
  noComparisons,
  summaryComparison,
} from '../__shared__/fitnessScreenRead';
import { initialiseI18n, i18n } from '@/i18n';
import { formChartSeries, formZoneBands, formZoneLabel } from '@/features/fitness/lib/fitness';
import type { WellnessData } from '@/types';
import { ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { SegmentedSwitch } from '@/shared/ui/SegmentedSwitch';
import { recordAppMetric } from '@/shared/debug/renderTimer';
import { FLOW_FITNESS_RANGE } from '@/shared/debug/flowTiming';
import { FitnessChartCard } from '@/features/fitness/components/sections/FitnessChartCard';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { WellnessTrendsCard } from '@/features/fitness';
import { ActivityHeatmap, FTPTrendChart, SeasonComparison, WeeklySummary } from '@/features/stats';
import { Card } from '@/shared/ui';
import { typography, colorWithOpacity, colourTokens, opacity, spacing } from '@/theme';
import { WithScreenRead } from '../__shared__/withScreenRead';
import { Rect } from '@shopify/react-native-skia';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { FormZoneChart } from '@/features/fitness/components/FormZoneChart';
import type { EftpChange } from '@/features/fitness/lib/eftpChanges';
import { formatShortDate } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { layoutViews } from '../__shared__/layoutViews';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PaperProvider } from 'react-native-paper';
import { statedForm } from '../__shared__/statedForm';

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

jest.mock('@/shared/app/layoutSheet', () => ({
  openLayoutSheet: jest.fn(() => Promise.resolve(false)),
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
          WellnessTrendsCard: ({ drawn }: { drawn: boolean }) => (
            <View testID={drawn ? 'wellness-chart-canvas' : 'wellness-chart-shimmer'} />
          ),
          SportToggleSelector: () => <View testID="sport-toggle" />,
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
          WellnessTrendsCard: () => <View testID="wellness-card" />,
          SportToggleSelector: ({ sportMode }: { sportMode: string }) => (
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
          FitnessDefinitionsCard: View,
          WellnessTrendsCard: (props: unknown) => {
            mockWellnessCardProps.push(props);
            return <View testID="wellness-card" />;
          },
          SportToggleSelector: () => <View testID="sport-toggle" />,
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
              'season',
              'performance',
              'trends',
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

function runFrames() {
  const frames: FrameRequestCallback[] = [];
  const request = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  const cancel = jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(jest.fn());
  let time = 0;
  return {
    /** Runs one frame: every callback asked for before it, at one timestamp. */
    next: async () => {
      const pending = frames.splice(0);
      time += 16;
      await act(() => pending.forEach((frame) => frame(time)));
    },
    restore: () => {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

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

/**
 * The space above the pinned row's controls at rest, which is the scroll's top padding plus the
 * row's own, and the space that stays above them once the row sticks to the top of the viewport,
 * where only the row's own padding is still on screen.
 */
function topGapOn(place: string) {
  const scroll = within(screen.getByTestId(`tab-page-${place}`)).UNSAFE_getByType(ScrollView);
  const contentTop = StyleSheet.flatten(scroll.props.contentContainerStyle).paddingTop ?? 0;
  const header = within(scroll).getByTestId('fitness-pinned-header');
  const rowTop = StyleSheet.flatten(header.props.style).paddingTop ?? 0;
  return { resting: contentTop + rowTop, pinned: rowTop };
}

const mockParams: { current: Record<string, string | undefined> } = {
  current: {},
};

const mockTrendsProps: { sportMode: string }[] = [];

function runFramesFitnessPlaces() {
  const frames: FrameRequestCallback[] = [];
  const request = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  const cancel = jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(jest.fn());
  let time = 0;
  return {
    // The pager's animations run on these frames too, so each frame is a
    // frame later than the last or a timed animation never ends.
    flush: async () => {
      while (frames.length > 0) await act(() => frames.shift()?.((time += 16)));
    },
    restore: () => {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

let frames: ReturnType<typeof runFramesFitnessPlaces>;

async function mountScreen(params: Record<string, string> = {}) {
  mockParams.current = { ...params };
  await render(<FitnessScreen />);
  await frames.flush();
}

async function visit(place: string) {
  await fireEvent.press(screen.getByTestId(`tab-${place}`));
  await frames.flush();
  return within(screen.getByTestId(`tab-page-${place}`));
}

function selectedTab(): string | undefined {
  return ['fitness', 'calendar', 'performance', 'trends'].find(
    (place) => screen.getByTestId(`tab-${place}`).props.accessibilityState?.selected
  );
}

async function emit(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((cb) => cb());
  });
}

const engineFitness = {
  acknowledgeFitnessSourceChange: jest.fn(),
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
};

// The testIDs under a node in the order they draw, top to bottom.
function testIdsInOrder(node: ReactTestInstance): string[] {
  const ids = typeof node.type === 'string' && node.props.testID ? [node.props.testID] : [];
  for (const child of node.children) {
    if (typeof child !== 'string') ids.push(...testIdsInOrder(child));
  }
  return ids;
}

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
  await waitFor(() => expect(calendar.getByText(i18n.t('stats.seasonComparison'))).toBeTruthy());
  // The pages out of view are hidden from the accessibility tree, not unmounted.
  const hidden = { includeHiddenElements: true } as const;
  expect(screen.getByTestId('performance-curves', hidden)).toBeTruthy();
  expect(screen.getByTestId('fitness-trends', hidden)).toBeTruthy();
  return view;
}

const mockError = { tag: 'Database' };

const mockRefetch = jest.fn();

const mockCardProps: unknown[] = [];

const mockWellnessCardProps: unknown[] = [];

const mockSelectedDate: { current: string | null } = { current: null };

function runFramesFitnessWellnessReadFailure() {
  const frames: FrameRequestCallback[] = [];
  const request = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  const cancel = jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(jest.fn());
  let time = 0;
  return {
    // The pager's animations run on these frames too, so each frame is a
    // frame later than the last or a timed animation never ends.
    flush: async () => {
      while (frames.length > 0) await act(() => frames.shift()?.((time += 16)));
    },
    restore: () => {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

async function visitFitnessWellnessReadFailure(
  place: string,
  frames: ReturnType<typeof runFramesFitnessWellnessReadFailure>
) {
  await fireEvent.press(screen.getByTestId(`tab-${place}`));
  await frames.flush();
  return within(screen.getByTestId(`tab-page-${place}`));
}

const engineFitnessCardTitles = {
  getWellnessSource: jest.fn(() => ({ available: true, selfReport: true })),
  subscribe: jest.fn(() => () => {}),
  rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
  getFitnessScreenData: jest.fn((_spanDays: number[], windows: FitnessScreenWindows) => ({
    ...NO_FITNESS_PARTS,
    heatmap: [],
    months: [],
    seasonYear: summaryComparison(windows.nowWallSeconds, {
      currentStats: totals(0, 0),
      previousStats: totals(0, 0),
    }),
    seasonMonths: [
      summaryComparison(windows.nowWallSeconds, {
        currentStats: totals(0, 0),
        previousStats: totals(0, 0),
      }),
    ],
    comparisons: noComparisons(windows.nowWallSeconds),
  })),
  getFeedCards: jest.fn(() => []),
};

let client: QueryClient;

const flat = (node: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

function FitnessCards() {
  return (
    <>
      <WellnessTrendsCard
        wellness={[]}
        coverage={RangeCoverage.Loaded}
        timeRange="3m"
        drawn
        isLoading={false}
        held={false}
        readError={undefined}
        onRetry={jest.fn()}
      />
      <Card variant="flat">
        <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>
      </Card>
      <Card variant="flat">
        <WithScreenRead>
          {(training) => <ActivityHeatmap training={training} drawn />}
        </WithScreenRead>
      </Card>
      <Card variant="flat">
        <WithScreenRead>
          {(training) => <SeasonComparison training={training} height={180} />}
        </WithScreenRead>
      </Card>
    </>
  );
}

let mockDark = false;

const DAYS = statedForm([
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-03', ctl: 42, atl: 47 },
]);

const LEVEL_FORM = statedForm([
  { id: '2026-04-01', ctl: 50, atl: 52 },
  { id: '2026-04-02', ctl: 50, atl: 52 },
  { id: '2026-04-03', ctl: 50, atl: 52 },
]);

const MARKS: EftpChange[] = [
  { date: '2026-04-02', eftp: 251, delta: 6, activityId: 'a1', activityName: 'Hill repeats' },
];

const TALL = 400;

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
    vaultIt('makes no zone, coverage or curve read', async () => {
      await mountVisitedPages();
      const reads = [engine.getZoneDistribution, engine.rangeCoverage, engine.getPowerCurve];
      reads.forEach((read) => read.mockClear());

      const pill = within(screen.getByTestId('tab-page-fitness')).getByTestId('fitness-range-6m');
      await fireEvent.press(pill);

      expect(engine.getZoneDistribution).not.toHaveBeenCalled();
      expect(engine.rangeCoverage).not.toHaveBeenCalled();
      expect(engine.getPowerCurve).not.toHaveBeenCalled();
    });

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

    await fireEvent(page().getByTestId('fitness-range-days'), 'accessibilityAction', {
      nativeEvent: { actionName: 'activate' },
    });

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

  it('reaches the eFTP trend with a day selected on the Trends grid', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <FitnessScreen />
      </QueryClientProvider>
    );
    await fireEvent.press(await screen.findByTestId('tab-trends'));
    const trends = within(screen.getByTestId('tab-page-trends'));
    await waitFor(() => expect(trends.getByTestId('fitness-section-trends')).toBeTruthy());
    const eftpDay = () => trends.UNSAFE_getByType(FTPTrendChart).props.selectedDate;
    expect(eftpDay()).toBeNull();

    await fireEvent(trends.getByTestId('fitness-range-days'), 'accessibilityAction', {
      nativeEvent: { actionName: 'activate' },
    });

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
    [true, 1],
    [false, 0],
  ])('with hasNewBestEfforts %s draws %s new trophies', async (isNew, shines) => {
    const engineNew = {
      ...engineFitness,
      getFitnessScreenData: fitnessScreenRead({ hasNewBestEfforts: isNew }),
    };
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineNew as unknown as ReturnType<typeof getEngine>
    );

    await mountScreenFitnessScreenReads();

    expect(screen.getAllByTestId('fitness-best-efforts-button').length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId('fitness-best-efforts-trophy')).toHaveLength(shines);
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

vaultDescribe('fitness', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 2);
    useVariant('@/shared/debug/renderTimer', 2);
    useVariant('expo-router', 2);
    useVariant('react-native-gesture-handler', 0);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/shared/app/useRevealChart', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
    useVariant('@/features/wellness', 2);
    useVariant('@/features/stats', 2);
    useVariant('@/shared/native/useRangeCoverage', 1);
    useVariant('@/features/fitness/components/sections', 1);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/features/fitness', 1);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
  });

  describe('fitnessFirstFrame', () => {
    beforeAll(() => {
      useVariant('@/shared/debug/tabSwitchTiming', 2);
      useVariant('@/shared/debug/renderTimer', 2);
      useVariant('expo-router', 2);
      useVariant('react-i18next', 1);
      useVariant('@/shared/ui', 1);
      useVariant('@/shared/app', 1);
      useVariant('@/shared/app/useRevealChart', 0);
      useVariant('@/features/wellness', 2);
      useVariant('@/features/stats', 2);
      useVariant('@/features/fitness', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
      useVariant('react-native-iap', 0);
      useVariant('react-native-safe-area-context', 1);
      useVariant('@/shared/app/TopSafeAreaContext', 1);
      useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
      useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
      useVariant('@/shared/native/useRangeCoverage', 1);
      useVariant('@/features/fitness/components/sections', 1);
      useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
      useVariant('@/features/fitness/components', 0);
      useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    });

    /**
     * Scenario: the fitness tab is four pages, and its first page holds the
     * fitness chart and the wellness trends, while the calendar
     * page holds the week, the activity calendar and the year comparison.
     *
     * Expected behaviour: the first visit paints the range selector and a chart
     * placeholder before mounting the chart canvas, the cards below it follow on
     * the next frame and the wellness canvas on the one after. The calendar page
     * mounts nothing until it is visited, then paints its cards one per frame.
     * The pages that read the range pin it, with the sport row where the page has
     * one, as the scroll's sticky header; the calendar page pins nothing.
     */

    it('paints the range selector and a chart placeholder before mounting the chart and the cards under it', async () => {
      const frames = runFrames();
      try {
        await render(<FitnessScreen />);
        const page = within(screen.getByTestId('tab-page-fitness'));
        expect(page.getByTestId('time-range')).toBeTruthy();
        expect(
          StyleSheet.flatten(page.getByTestId('fitness-chart-placeholder').props.style).height
        ).toBe(500);
        expect(page.queryByTestId('fitness-chart-canvas')).toBeNull();
        expect(page.queryByTestId('wellness-trends-chart')).toBeNull();

        await frames.next();
        expect(page.queryByTestId('fitness-chart-canvas')).toBeNull();

        await frames.next();
        expect(page.getByTestId('fitness-chart-canvas')).toBeTruthy();
        expect(page.queryByTestId('fitness-chart-placeholder')).toBeNull();
        expect(page.queryByTestId('wellness-trends-chart')).toBeNull();

        await frames.next();
        expect(page.getByTestId('wellness-chart-shimmer')).toBeTruthy();
        expect(page.queryByTestId('fitness-definitions')).toBeNull();

        await frames.next();
        expect(page.getByTestId('wellness-chart-canvas')).toBeTruthy();

        const order = ['time-range', 'fitness-chart-canvas', 'wellness-trends-chart'];
        const ids = page
          .UNSAFE_queryAllByProps({})
          .map((node) => node.props.testID as string | undefined)
          .filter((id): id is string => !!id && order.includes(id));
        expect([...new Set(ids)]).toEqual(order);
      } finally {
        frames.restore();
      }
    });

    it('mounts the calendar page on its first visit and paints its cards one per frame', async () => {
      const frames = runFrames();
      try {
        await render(<FitnessScreen />);
        for (let i = 0; i < 4; i++) await frames.next();
        expect(screen.queryByTestId('activity-heatmap-placeholder')).toBeNull();
        expect(screen.queryByTestId('weekly-summary')).toBeNull();

        await fireEvent.press(screen.getByTestId('tab-calendar'));
        const page = within(screen.getByTestId('tab-page-calendar'));
        expect(page.getByTestId('activity-heatmap-placeholder')).toBeTruthy();
        expect(page.queryByTestId('weekly-summary')).toBeNull();
        expect(page.queryByTestId('season-comparison')).toBeNull();

        await frames.next();
        expect(page.getByTestId('weekly-summary')).toBeTruthy();
        expect(page.getByTestId('activity-heatmap-placeholder')).toBeTruthy();

        await frames.next();
        expect(page.getByTestId('activity-heatmap-canvas')).toBeTruthy();
        expect(page.queryByTestId('season-comparison')).toBeNull();

        await frames.next();
        expect(page.getByTestId('season-comparison')).toBeTruthy();

        const order = ['weekly-summary', 'activity-heatmap-canvas', 'season-comparison'];
        const ids = page
          .UNSAFE_queryAllByProps({})
          .map((node) => node.props.testID as string | undefined)
          .filter((id): id is string => !!id && order.includes(id));
        expect([...new Set(ids)]).toEqual(order);
      } finally {
        frames.restore();
      }
    });

    /** The page's scroll, and the ids inside its first child when that child is pinned. */

    it('pins the range on the fitness page, the range and the sport row on performance and trends, and nothing on the calendar', async () => {
      await render(<FitnessScreen />);

      const fitness = pinnedOn('fitness');
      expect(fitness.sticky).toEqual([0]);
      expect(fitness.firstIsHeader).toBe(true);
      expect(fitness.ids).toContain('time-range');
      expect(fitness.ids).not.toContain('sport-toggle');

      for (const place of ['performance', 'trends']) {
        await fireEvent.press(screen.getByTestId(`tab-${place}`));
        const pinned = pinnedOn(place);
        expect(pinned.sticky).toEqual([0]);
        expect(pinned.firstIsHeader).toBe(true);
        expect([...new Set(pinned.ids)].filter((id) => id !== 'fitness-pinned-header')).toEqual([
          'fitness-range',
          'time-range',
          'sport-toggle',
        ]);
      }

      await fireEvent.press(screen.getByTestId('tab-calendar'));
      const calendar = pinnedOn('calendar');
      expect(calendar.sticky).toBeUndefined();
      expect(calendar.firstIsHeader).toBe(false);
      expect(calendar.ids).toEqual([]);
    });

    it('keeps the space above the controls when the row pins on the fitness, performance and trends pages', async () => {
      await render(<FitnessScreen />);

      for (const place of ['fitness', 'performance', 'trends']) {
        if (place !== 'fitness') await fireEvent.press(screen.getByTestId(`tab-${place}`));
        const gap = topGapOn(place);
        expect(gap.resting).toBe(spacing.sm);
        expect(gap.pinned).toBe(spacing.sm);
      }
    });

    describe('the header overflow', () => {
      beforeAll(() => {
        useVariant('@/features/fitness/components/FitnessHeaderMenu', 1);
      });

      afterAll(() => {
        useVariant('@/features/fitness/components/FitnessHeaderMenu', 0);
      });

      /**
       * Scenario: the Fitness header drew "Edit this screen" as a labelled button beside the
       * best-efforts button, and the two labels cut the title short.
       *
       * Expected behaviour: the header holds one icon overflow button, and the layout editor is the
       * first entry of its menu rather than a label in the bar.
       */
      vaultIt('keeps the layout editor out of the header bar', async () => {
        await render(
          <PaperProvider>
            <SafeAreaProvider
              initialMetrics={{
                frame: { x: 0, y: 0, width: 390, height: 844 },
                insets: { top: 0, right: 0, bottom: 0, left: 0 },
              }}
            >
              <FitnessScreen />
            </SafeAreaProvider>
          </PaperProvider>
        );
        await screen.findByTestId('fitness-page-fitness');

        const header = screen.getByTestId('native-header');
        expect(within(header).queryByText('layout.editTitle')).toBeNull();

        await fireEvent.press(within(header).getByRole('button', { name: 'activity.moreActions' }));
        await fireEvent.press(await screen.findByRole('menuitem', { name: 'layout.editTitle' }));

        expect(openLayoutSheet).toHaveBeenCalledWith(
          expect.objectContaining({ screen: 'fitness' })
        );
      });
    });
  });

  describe('fitnessPlaces', () => {
    beforeAll(() => {
      useVariant('@/shared/debug/tabSwitchTiming', 2);
      useVariant('@/shared/debug/renderTimer', 2);
      useVariant('expo-router', 3);
      useVariant('react-i18next', 1);
      useVariant('@/shared/ui', 2);
      useVariant('@/shared/app', 2);
      useVariant('@/shared/app/useRevealChart', 1);
      useVariant('@/features/wellness', 2);
      useVariant('@/features/stats', 3);
      useVariant('@/features/fitness', 2);
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
      useVariant('react-native-iap', 0);
      useVariant('react-native-safe-area-context', 1);
      useVariant('@/shared/app/TopSafeAreaContext', 1);
      useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
      useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
      useVariant('@/shared/native/useRangeCoverage', 1);
      useVariant('@/features/fitness/components/sections', 1);
      useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
      useVariant('@/features/fitness/components', 0);
      useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    });

    /**
     * Scenario: the fitness tab was one long scroll of a dozen cards, so the
     * calendar, the curves and the trends sat a long way under the chart and a
     * link to one of them scrolled past everything else to reach it.
     *
     * Expected behaviour: the tab is four pages on its tab row, Fitness, Calendar,
     * Performance and Trends, each holding its own cards and only the controls
     * those cards read. The range and the sport are one choice for the screen, and
     * a link opens on the page that draws what it names.
     */

    beforeEach(() => {
      mockParams.current = {};
      mockTrendsProps.length = 0;
      frames = runFramesFitnessPlaces();
    });

    afterEach(() => {
      frames.restore();
    });

    describe('the fitness tab places', () => {
      it('shows the four places on the tab row', async () => {
        await mountScreen();

        expect(screen.getByTestId('swipeable-tabs')).toBeTruthy();
        for (const place of ['fitness', 'calendar', 'performance', 'trends']) {
          expect(screen.getByTestId(`tab-${place}`)).toBeTruthy();
        }
      });

      it('holds the chart, the wellness trends and the range on Fitness, with no definitions card', async () => {
        await mountScreen();

        const page = within(screen.getByTestId('tab-page-fitness'));
        expect(page.getByTestId('fitness-chart-canvas')).toBeTruthy();
        expect(page.getByTestId('wellness-trends-chart')).toBeTruthy();
        expect(page.queryByTestId('fitness-definitions')).toBeNull();
        expect(screen.UNSAFE_queryAllByType(SegmentedSwitch).map((n) => n.props.testID)).toContain(
          'fitness-range'
        );
        expect(page.queryByTestId('fitness-sport-toggle')).toBeNull();
        expect(page.queryByTestId('weekly-summary')).toBeNull();
        expect(page.queryByTestId('performance-curves')).toBeNull();
        expect(page.queryByTestId('fitness-trends')).toBeNull();
      });

      it('holds the week, the calendar and the year comparison on Calendar, with no control', async () => {
        await mountScreen();

        const page = await visit('calendar');
        expect(page.getByTestId('weekly-summary')).toBeTruthy();
        expect(page.getByTestId('activity-heatmap')).toBeTruthy();
        expect(page.getByTestId('season-comparison')).toBeTruthy();
        expect(page.queryByTestId('fitness-range')).toBeNull();
        expect(page.queryByTestId('fitness-sport-toggle')).toBeNull();
      });

      it('holds the range, the sport and their sections on Performance and on Trends', async () => {
        await mountScreen();

        const performance = await visit('performance');
        expect(performance.getByTestId('fitness-range')).toBeTruthy();
        expect(performance.getByTestId('fitness-sport-toggle')).toBeTruthy();
        expect(performance.getByTestId('performance-curves')).toBeTruthy();
        expect(performance.queryByTestId('fitness-trends')).toBeNull();

        const trends = await visit('trends');
        expect(trends.getByTestId('fitness-range')).toBeTruthy();
        expect(trends.getByTestId('fitness-sport-toggle')).toBeTruthy();
        expect(trends.getByTestId('fitness-trends')).toBeTruthy();
        expect(trends.queryByTestId('performance-curves')).toBeNull();
      });

      it('keeps a range chosen on Fitness as the range on Performance', async () => {
        await mountScreen();

        const fitness = within(screen.getByTestId('tab-page-fitness'));
        await fireEvent.press(fitness.getByTestId('fitness-range-1m'));
        const performance = await visit('performance');

        expect(performance.getByTestId('fitness-range-1m').props.accessibilityState).toEqual({
          selected: true,
        });
        expect(performance.getByTestId('fitness-range-3m').props.accessibilityState).toEqual({
          selected: false,
        });
      });

      it('opens a link to the eFTP trend on Trends, on cycling', async () => {
        await mountScreen({ chart: 'ftp' });

        expect(selectedTab()).toBe('trends');
        const trends = within(screen.getByTestId('tab-page-trends'));
        expect(
          within(trends.getByTestId('fitness-sport-toggle')).getByText('Cycling')
        ).toBeTruthy();
        expect(mockTrendsProps.at(-1)).toEqual(expect.objectContaining({ sportMode: 'Cycling' }));
      });

      it('opens a link naming the calendar page on Calendar', async () => {
        await mountScreen({ tab: 'calendar' });

        expect(selectedTab()).toBe('calendar');
        expect(
          within(screen.getByTestId('tab-page-calendar')).getByTestId('activity-heatmap')
        ).toBeTruthy();
      });

      it('opens on Fitness with no link', async () => {
        await mountScreen();

        expect(selectedTab()).toBe('fitness');
      });

      it('opens a link naming a wellness chart and the calendar page on Fitness, where the chart is', async () => {
        await mountScreen({ chart: 'hrv', tab: 'calendar' });

        expect(selectedTab()).toBe('fitness');
      });

      it('moves to the page a link names while the screen is mounted', async () => {
        const view = await render(<FitnessScreen />);
        await frames.flush();
        expect(selectedTab()).toBe('fitness');

        mockParams.current = { tab: 'performance' };
        await view.rerender(<FitnessScreen />);
        await frames.flush();

        expect(selectedTab()).toBe('performance');
        expect(mockParams.current.tab).toBeUndefined();
      });
    });
  });

  describe('fitnessScreenReads', () => {
    beforeAll(() => {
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
      useVariant('@/features/fitness/components/BestEffortsHeaderButton', 0);
      useVariant('@/features/fitness/components', 0);
      useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    });

    /**
     * Scenario: the fitness tab holds the calendar, the weekly card and the year
     * comparison beside its own trend, speeds and strip, and those cards read a
     * training screen read of their own beside the fitness one, so the tab made
     * two screen reads on mount and two on each `activities` event.
     *
     * Expected behaviour: the whole tab, every page visited and its cards mounted
     * as each page mounts them, paints from the one fitness screen read, once on
     * mount and once more when activities change.
     */

    beforeAll(async () => {
      await initialiseI18n();
    });

    beforeEach(() => {
      jest.clearAllMocks();
      listeners.clear();
      (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
        engineFitness as unknown as ReturnType<typeof getEngine>
      );
    });

    describe('the fitness tab', () => {
      it('paints every card from one fitness screen read and no training read', async () => {
        await mountScreenFitnessScreenReads();

        expect(engineFitness.getFitnessScreenData).toHaveBeenCalledTimes(1);
        expect(engineFitness.getTrainingScreenData).not.toHaveBeenCalled();
      });

      it('names the window whose fitness moved to intervals.icu and clears it on dismiss', async () => {
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
          ...engineFitness,
          getFitnessScreenData: fitnessScreenRead({
            fitnessSourceChange: { first: '2026-03-02', last: '2026-03-09' },
          }),
        } as unknown as ReturnType<typeof getEngine>);

        await mountScreenFitnessScreenReads();

        // The pages out of view are hidden from the accessibility tree, not unmounted.
        const hidden = { includeHiddenElements: true } as const;
        const notice = screen.getByTestId('fitness-source-change-notice', hidden);
        expect(
          within(notice).getByText(new RegExp(formatShortDate('2026-03-02')), hidden)
        ).toBeTruthy();
        expect(
          within(notice).getByText(new RegExp(formatShortDate('2026-03-09')), hidden)
        ).toBeTruthy();
        expect(engineFitness.acknowledgeFitnessSourceChange).not.toHaveBeenCalled();

        fireEvent.press(screen.getByTestId('fitness-source-change-notice-dismiss', hidden));

        expect(engineFitness.acknowledgeFitnessSourceChange).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('fitness-source-change-notice', hidden)).toBeNull();
      });

      it('shows no notice when the read carries no change', async () => {
        await mountScreenFitnessScreenReads();

        expect(
          screen.queryByTestId('fitness-source-change-notice', { includeHiddenElements: true })
        ).toBeNull();
      });

      vaultIt('states a partly downloaded range once on Calendar, not on each card', async () => {
        engineFitness.rangeCoverage.mockReturnValue(RangeCoverage.NotFetched);
        try {
          await mountScreenFitnessScreenReads();

          const calendar = within(screen.getByTestId('tab-page-calendar'));
          const notes = calendar.getAllByTestId(/-partial$/, { includeHiddenElements: true });
          expect(notes.map((n) => n.props.testID)).toEqual(['calendar-partial']);
        } finally {
          engineFitness.rangeCoverage.mockReturnValue(RangeCoverage.Loaded);
        }
      });

      vaultIt('puts the partly downloaded note below the calendar cards', async () => {
        engineFitness.rangeCoverage.mockReturnValue(RangeCoverage.NotFetched);
        try {
          await mountScreenFitnessScreenReads();

          const order = testIdsInOrder(screen.getByTestId('tab-page-calendar'));
          const note = order.indexOf('calendar-partial');
          expect(note).toBeGreaterThan(-1);
          expect(note).toBeGreaterThan(order.indexOf('weekly-summary'));
          expect(note).toBeGreaterThan(order.indexOf('activity-heatmap-header'));
        } finally {
          engineFitness.rangeCoverage.mockReturnValue(RangeCoverage.Loaded);
        }
      });

      it('reads once more when activities change, not once per card', async () => {
        await mountScreenFitnessScreenReads();

        await emit('activities');

        expect(engineFitness.getFitnessScreenData).toHaveBeenCalledTimes(2);
        expect(engineFitness.getTrainingScreenData).not.toHaveBeenCalled();
      });

      it('times a range change from the tap to the frame that commits it, once', async () => {
        await mountScreenFitnessScreenReads();
        (recordAppMetric as jest.Mock).mockClear();

        await fireEvent.press(
          screen.getAllByTestId('fitness-range-6m', { includeHiddenElements: true })[0]
        );

        await waitFor(() =>
          expect(
            (recordAppMetric as jest.Mock).mock.calls.filter(
              ([name]) => name === FLOW_FITNESS_RANGE
            )
          ).toHaveLength(1)
        );
      });
    });
  });

  describe('fitnessWellnessReadFailure', () => {
    beforeAll(() => {
      useVariant('@/shared/debug/tabSwitchTiming', 2);
      useVariant('@/shared/debug/renderTimer', 2);
      useVariant('expo-router', 2);
      useVariant('react-i18next', 1);
      useVariant('@/shared/ui', 3);
      useVariant('@/shared/app', 2);
      useVariant('@/shared/app/useRevealChart', 0);
      useVariant('@/features/wellness', 2);
      useVariant('@/features/stats', 2);
      useVariant('@/features/fitness', 3);
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
      useVariant('react-native-iap', 0);
      useVariant('react-native-safe-area-context', 1);
      useVariant('@/shared/app/TopSafeAreaContext', 1);
      useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
      useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
      useVariant('@/shared/native/useRangeCoverage', 1);
      useVariant('@/features/fitness/components/sections', 1);
      useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
      useVariant('@/features/fitness/components', 1);
      useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    });

    /**
     * Scenario: the wellness read throws while curves, bests, zones, decoupling, the week, the
     * calendar and the year comparison read their own.
     *
     * Expected behaviour: the screen keeps its header items, range selector, pull to refresh on every
     * page and every section and card on its page, and only the fitness chart card and the wellness
     * trends card show the read failure with a Retry.
     */

    beforeEach(() => {
      mockRefetch.mockClear();
      mockCardProps.length = 0;
      mockWellnessCardProps.length = 0;
      mockSelectedDate.current = null;
    });

    describe('fitness tab with the wellness read failing', () => {
      it('keeps the header, range selector, refresh and independent sections mounted', async () => {
        const frames = runFramesFitnessWellnessReadFailure();
        try {
          await render(<FitnessScreen />);
          await frames.flush();
          expect(screen.getByTestId('native-header-right')).toBeTruthy();
          const fitness = within(screen.getByTestId('tab-page-fitness'));
          expect(fitness.getByTestId('time-range')).toBeTruthy();
          expect(fitness.getByTestId('fitness-chart-canvas')).toBeTruthy();

          const calendar = await visitFitnessWellnessReadFailure('calendar', frames);
          expect(calendar.getByTestId('weekly-summary')).toBeTruthy();
          expect(calendar.getByTestId('activity-heatmap-canvas')).toBeTruthy();
          expect(calendar.getByTestId('season-comparison')).toBeTruthy();
          const performance = await visitFitnessWellnessReadFailure('performance', frames);
          expect(performance.getByTestId('time-range')).toBeTruthy();
          expect(performance.getByTestId('performance-curves')).toBeTruthy();
          const trends = await visitFitnessWellnessReadFailure('trends', frames);
          expect(trends.getByTestId('time-range')).toBeTruthy();
          expect(trends.getByTestId('fitness-trends')).toBeTruthy();
          expect(screen.UNSAFE_getAllByType(RefreshControl)).toHaveLength(4);
          expect(mockCardProps.at(-1)).toEqual(
            expect.objectContaining({
              readError: mockError,
              onRetry: expect.any(Function),
            })
          );
          expect(mockWellnessCardProps.at(-1)).toEqual(
            expect.objectContaining({
              readError: mockError,
              onRetry: expect.any(Function),
            })
          );
        } finally {
          frames.restore();
        }
      });
    });

    describe('the day held on the fitness tab', () => {
      it('reaches the wellness trends card with the handlers that set it', async () => {
        mockSelectedDate.current = '2026-04-02';
        const frames = runFramesFitnessWellnessReadFailure();
        try {
          await render(
            <SafeAreaProvider
              initialMetrics={{
                frame: { x: 0, y: 0, width: 390, height: 844 },
                insets: { top: 0, right: 0, bottom: 0, left: 0 },
              }}
            >
              <FitnessScreen />
            </SafeAreaProvider>
          );
          await frames.flush();

          expect(mockWellnessCardProps.at(-1)).toEqual(
            expect.objectContaining({
              selectedDate: '2026-04-02',
              onDateSelect: expect.any(Function),
              onInteractionChange: expect.any(Function),
            })
          );
        } finally {
          frames.restore();
        }
      });
    });

    describe('fitness chart card with the wellness read failing', () => {
      function renderFailedCard(onRetry: () => void, readError: unknown = mockError) {
        return render(
          <FitnessChartCard
            timeRange="1m"
            wellness={[]}
            wellnessCoverage={RangeCoverage.NotFetched}
            eftpChanges={[]}
            selectedDate={null}
            sharedSelectedIdx={{ value: -1 } as never}
            onDateSelect={jest.fn()}
            onInteractionChange={jest.fn()}
            readError={readError}
            onRetry={onRetry}
          />
        );
      }

      it('shows the read failure in place of the charts and retries from it', async () => {
        const onRetry = jest.fn();
        await renderFailedCard(onRetry);
        expect(screen.getByTestId('fitness-chart-failed')).toBeTruthy();
        expect(screen.queryByTestId('fitness-form-zone-chart')).toBeNull();
        await fireEvent.press(screen.getByText('common.retry'));
        expect(onRetry).toHaveBeenCalledTimes(1);
      });

      it('names a busy engine rather than a generic failure', async () => {
        await renderFailedCard(jest.fn(), {
          tag: 'Busy',
          message: 'a job is running',
        });
        expect(screen.getByText('engine.failure.busy')).toBeTruthy();
        expect(screen.queryByText('emptyState.error.description')).toBeNull();
      });

      it("names a failure that is not the engine's with the generic line", async () => {
        await renderFailedCard(jest.fn(), new TypeError('Network request failed'));
        expect(screen.getByText('emptyState.error.description')).toBeTruthy();
      });
    });
  });
});

vaultDescribe('fitnessCardTitles', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/debug/tabSwitchTiming', 1);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('expo-router', 4);
    useVariant('react-native-gesture-handler', 1);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/shared/app/useRevealChart', 1);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@/features/wellness', 3);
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
    useVariant('@/shared/native/syncRefresh', 1);
  });

  /**
   * Scenario: the wellness, weekly, calendar and year comparison cards each drew
   * their own title, at three sizes and two weights, and none of them was a
   * heading.
   *
   * Expected behaviour: every one of those card titles on the fitness tab is a
   * header in one size and one weight, so peer cards read as peers and a screen
   * reader can skim them.
   */

  afterEach(() => {
    client.clear();
  });

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineFitnessCardTitles as unknown as ReturnType<typeof getEngine>
    );
  });

  /** The four cards as the fitness tab draws them. */

  describe('fitness tab card titles', () => {
    it('draws every card title as a header in one size and weight', async () => {
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
      render(
        <QueryClientProvider client={client}>
          <FitnessCards />
        </QueryClientProvider>
      );
      const titles = [
        i18n.t('stats.activityCalendar'),
        i18n.t('wellnessScreen.trends'),
        i18n.t('stats.seasonComparison'),
      ];
      await waitFor(() => expect(screen.getByTestId('weekly-summary')).toBeTruthy());
      await waitFor(() => expect(screen.getByText(titles[2])).toBeTruthy());

      // The weekly card is titled by the period it shows, so it is found by its card.
      const headers = [
        ...titles.map((name) => screen.getByRole('header', { name })),
        within(screen.getByTestId('weekly-summary')).getByRole('header'),
      ];

      for (const header of headers) {
        const style = flat(header);
        expect(style.fontSize).toBe(typography.cardTitle.fontSize);
        expect(style.fontWeight).toBe(typography.cardTitle.fontWeight);
      }
    });
  });
});

vaultDescribe('fitnessCardLanes', () => {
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
    useVariant('@/features/wellness', 4);
    useVariant('@/features/stats', 1);
    useVariant('@/shared/native/useRangeCoverage', 1);
    useVariant('@/features/fitness/components/sections', 1);
    useVariant('@/features/fitness/components/BestEffortsHeaderButton', 1);
    useVariant('react-i18next', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/app', 3);
    useVariant('@/features/fitness', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/fitness/components', 0);
    useVariant('@/features/fitness/components/sections/FitnessChartCard', 0);
    useVariant('@/shared/native/syncRefresh', 0);
  });

  /**
   * Scenario: the Fitness card stacks the fitness and fatigue plot and
   * the form plot on one date axis. Each lane named its marks
   * apart from them: a legend of line switches under the plot, a five-dot zone
   * legend whose dots did not match the bands, and a date axis under the top
   * lane only.
   *
   * Expected behaviour: the readout is the legend, each value keyed and itself
   * the switch for its line, and the eFTP mark is keyed only on a day it marks; the
   * form zones are named inside their bands and washed at the tint step; the
   * dates run once, under the form lane.
   */

  // The engine's edges between form zones, which it sends with every wellness read.

  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  afterEach(() => {
    mockDark = false;
  });

  /** Form held at -2, on the grey zone's centre row, clear of every other band's. */

  describe('the fitness lane readout and legend', () => {
    it('keys the eFTP mark only on a marked day, naming the change, with no legend row', async () => {
      const resting = await render(<FitnessChart data={DAYS} markers={MARKS} />);
      expect(resting.queryByTestId('fitness-chart-legend')).toBeNull();
      expect(resting.queryByTestId('fitness-legend-eftp')).toBeNull();

      const marked = await render(
        <FitnessChart data={DAYS} markers={MARKS} selectedDate="2026-04-02" />
      );
      expect(marked.getByTestId('fitness-legend-eftp')).toBeTruthy();
      expect(marked.getByTestId('fitness-eftp-change')).toBeTruthy();

      const unmarked = await render(
        <FitnessChart data={DAYS} markers={MARKS} selectedDate="2026-04-01" />
      );
      expect(unmarked.queryByTestId('fitness-legend-eftp')).toBeNull();
    });

    it.each([
      ['fitness.fitnessCTL' as const, 'fitness-ctl-key', 'fitness-ctl-value'],
      ['fitness.fatigueATL' as const, 'fitness-atl-key', 'fitness-atl-value'],
    ])('makes the %s readout item the keyed switch for its line', async (name, key, value) => {
      const tree = await render(<FitnessChart data={DAYS} />);
      const item = tree.getByRole('switch', { name: i18n.t(name) });

      expect(within(item).getByTestId(key)).toBeTruthy();
      expect(within(item).getByTestId(value)).toBeTruthy();
      await fireEvent.press(item);
      expect(
        tree.getByRole('switch', { name: i18n.t(name) }).props.accessibilityState
      ).toMatchObject({
        checked: false,
      });
    });

    it('draws no date axis of its own', async () => {
      const tree = await render(<FitnessChart data={DAYS} />);
      await layoutViews(tree, 300, 200);

      // The header names the day it reads; the plot names none.
      const plot = within(tree.getByTestId('fitness-chart-plot'));
      expect(plot.queryByText(formatShortDate('2026-04-01'))).toBeNull();
      expect(plot.queryByText(formatShortDate('2026-04-03'))).toBeNull();
    });
  });

  describe('the form lane', () => {
    it('names each zone the line leaves room for inside its band, and keeps no legend', async () => {
      const tree = await render(<FormZoneChart data={LEVEL_FORM} height={TALL} />);
      await layoutViews(tree, 300, TALL);

      for (const zone of ['fresh', 'optimal'] as const) {
        expect(tree.getByTestId(`form-zone-label-${zone}`)).toHaveTextContent(formZoneLabel(zone));
      }
      // The axis fits the data, so the bands beyond it are neither drawn nor named.
      expect(tree.queryByTestId('form-zone-label-highRisk')).toBeNull();
      expect(tree.queryByTestId('form-zone-label-transition')).toBeNull();
      // The line runs along grey's centre row, so grey stays unnamed.
      expect(tree.queryByTestId('form-zone-label-greyZone')).toBeNull();
      // A name on screen is a band label, never a legend entry beside the plot.
      for (const zone of ['transition', 'fresh', 'greyZone', 'optimal', 'highRisk'] as const) {
        for (const node of tree.queryAllByText(formZoneLabel(zone))) {
          expect(node.props.testID).toBe(`form-zone-label-${zone}`);
        }
      }
    });

    it('places each zone name inside its band', async () => {
      const tree = await render(<FormZoneChart data={LEVEL_FORM} height={TALL} />);
      await layoutViews(tree, 300, TALL);

      const rects = tree.UNSAFE_queryAllByType(Rect);
      const fresh = StyleSheet.flatten(tree.getByTestId('form-zone-label-fresh').props.style);
      // Fresh is the band from +5 up: the first band the fitted axis reaches.
      const band = rects[0].props;
      expect(fresh.top).toBeGreaterThanOrEqual(band.y);
      expect(fresh.top).toBeLessThan(band.y + band.height);
    });

    it.each([
      [false, 'light', opacity.tint2],
      [true, 'dark', opacity.tint3],
    ] as const)(
      'washes the bands in the zone colours at the tint step (dark %s)',
      async (dark, theme, step) => {
        mockDark = dark;
        const tree = await render(<FormZoneChart data={LEVEL_FORM} height={TALL} />);
        await layoutViews(tree, 300, TALL);

        const t = colourTokens[theme];
        // The axis fits the data, so only the three bands it reaches are drawn.
        const expected = [t['data-div-cool-1'], t['data-div-mid'], t['data-div-warm-1']].map((c) =>
          colorWithOpacity(c, step)
        );
        const fills = tree.UNSAFE_queryAllByType(Rect).map((r) => r.props.color);
        expect(fills).toEqual(expected);
      }
    );

    it('carries the card date axis, first and last day', async () => {
      const tree = await render(<FormZoneChart data={LEVEL_FORM} height={TALL} />);
      await layoutViews(tree, 300, TALL);

      const axis = tree.getByTestId('form-chart-date-axis');
      expect(within(axis).getByText(formatShortDate('2026-04-01'))).toBeTruthy();
      expect(within(axis).getByText(formatShortDate('2026-04-03'))).toBeTruthy();
    });
  });
});
