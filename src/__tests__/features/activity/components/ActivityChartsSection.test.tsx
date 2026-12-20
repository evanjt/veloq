import React from 'react';
import {
  fireEvent,
  render,
  act,
  screen,
  renderHook,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  ActivityChartsSection,
  axisSwitchOnOwnLine,
  CONTROL_ROW_GAP,
  CONTROL_ROW_INSET,
} from '@/features/activity/components/ActivityChartsSection';
import type { ActivityInterval, ActivityStreams } from '@/types';
import {
  FfiIntervalKind,
  type ActivityRecord,
  type HrZoneBand,
  type PowerZoneBand,
  settings,
  type FfiActivityHeldBack,
  type NotificationClaim,
  FfiLayoutBlock,
} from 'veloqrs';
import { ActivityNotificationClaim } from '@/features/activity/components/ActivityNotificationClaim';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { ActivityZonesContent } from '@/features/activity/components/ActivityZonesCard';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { StyleSheet, Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactTestInstance } from 'react-test-renderer';
import { useActivityIntervals } from '@/features/activity/hooks/useActivities';
import { getEngine } from '@/shared/native/engine';
import type { EngineBodyStatus } from '@/shared/native/engineBodies';
import * as ScreenOrientation from 'expo-screen-orientation';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { focusOnMap } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui', [
    () => {
      const { View, Pressable, Text } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
          <Pressable onPress={onPress}>
            <Text>{label}</Text>
          </Pressable>
        ),
        BodyNotDownloaded: jest.requireActual('@/shared/ui/BodyNotDownloaded').BodyNotDownloaded,
        CardHeader: jest.requireActual('@/shared/ui/CardHeader').CardHeader,
        IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        PressTarget: require('react-native').Pressable,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => null,
        DisclosureChevron: () => null,
        RowDivider: () => <View testID="row-divider" />,
        ScreenSafeAreaView: View,
      };
    },
    () => {
      const { View, Text, Pressable } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: ({
          label,
          testID,
          onPress,
        }: {
          label: string;
          testID?: string;
          onPress?: () => void;
        }) => (
          <Text testID={testID} onPress={onPress}>
            {label}
          </Text>
        ),
        IconButton: ({
          children,
          onPress,
          accessibilityLabel,
        }: {
          children: React.ReactNode;
          onPress: () => void;
          accessibilityLabel: string;
        }) => (
          <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel}>
            {children}
          </Pressable>
        ),
        pressable: (style: unknown) => style,
        pressRipple: undefined,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => <View />,
      };
    },
    () => {
      const { View, Text, Pressable } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: ({ label, testID }: { label: string; testID?: string }) => (
          <Text testID={testID}>{label}</Text>
        ),
        IconButton: ({
          children,
          onPress,
          accessibilityLabel,
        }: {
          children: React.ReactNode;
          onPress: () => void;
          accessibilityLabel: string;
        }) => (
          <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel}>
            {children}
          </Pressable>
        ),
        pressable: (style: unknown) => style,
        pressRipple: undefined,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => <View />,
      };
    },
    () => {
      const { View, Text } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: ({ label }: { label: string }) => <Text>{label}</Text>,
        IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        pressable: (style: unknown) => style,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => null,
        ScreenSafeAreaView: View,
      };
    },
    () => {
      const { View, Text, Pressable } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: ({ label, testID }: { label: string; testID?: string }) => (
          <Text testID={testID}>{label}</Text>
        ),
        IconButton: ({
          children,
          onPress,
          accessibilityLabel,
        }: {
          children: React.ReactNode;
          onPress: () => void;
          accessibilityLabel: string;
        }) => (
          <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel}>
            {children}
          </Pressable>
        ),
        PressTarget: require('react-native').Pressable,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => <View />,
      };
    },
    () => jest.requireActual('@/shared/ui'),
    () => {
      const { View } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: jest.requireActual('@/shared/ui/Button').Button,
        IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        pressable: (style: unknown) => style,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => <View testID="device-attribution" />,
        Divider: jest.requireActual('@/shared/ui/Divider').Divider,
        ScreenSafeAreaView: View,
      };
    },
    () => {
      const { View, Pressable, Text: NativeText } = require('react-native');
      return {
        Card: jest.requireActual('@/shared/ui/Card').Card,
        SectionTitle: jest.requireActual('@/shared/ui/SectionTitle').SectionTitle,
        Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
          <Pressable onPress={onPress}>
            <NativeText>{label}</NativeText>
          </Pressable>
        ),
        BodyNotDownloaded: jest.requireActual('@/shared/ui/BodyNotDownloaded').BodyNotDownloaded,
        CardHeader: jest.requireActual('@/shared/ui/CardHeader').CardHeader,
        IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        PressTarget: Pressable,
        ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        DeviceAttribution: () => null,
        DisclosureChevron: () => null,
        RowDivider: () => <View testID="row-divider" />,
        ScreenSafeAreaView: View,
      };
    },
  ])
);

jest.mock('@/features/activity/components/ChartTypeSelector', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ChartTypeSelector',
    [
      () => ({
        ChartTypeSelector: () => null,
      }),
      () => {
        const { Pressable } = require('react-native');
        return {
          ChartTypeSelector: ({ onToggle }: { onToggle: (id: string) => void }) => (
            <>
              {['power', 'heartrate', 'cadence'].map((id) => (
                <Pressable key={id} testID={`toggle-${id}`} onPress={() => onToggle(id)} />
              ))}
            </>
          ),
        };
      },
      () => jest.requireActual('@/features/activity/components/ChartTypeSelector'),
    ]
  )
);

jest.mock('@/features/activity/components/ActivityStreams', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivityStreams',
    [
      () => {
        const { View } = require('react-native');
        return { ActivityStreams: () => <View testID="activity-streams" /> };
      },
      () => {
        const { View } = require('react-native');
        return {
          ActivityStreams: ({ selectedCharts }: { selectedCharts: string[] }) => (
            <View testID="activity-streams" accessibilityHint={selectedCharts.join(',')} />
          ),
        };
      },
      () => {
        const { View } = require('react-native');
        return {
          ActivityStreams: ({ xAxisMode }: { xAxisMode: string }) => (
            <View testID="activity-streams" accessibilityHint={xAxisMode} />
          ),
        };
      },
      () => {
        const { View } = require('react-native');
        return {
          ActivityStreams: ({ height }: { height?: number }) => (
            <View testID="activity-streams" accessibilityHint={String(height)} />
          ),
        };
      },
      () => {
        const { View } = require('react-native');
        return { ActivityStreams: () => <View testID="activity-plot" /> };
      },
      () => ({
        ActivityStreams: () => null,
      }),
    ]
  )
);

jest.mock('@/features/activity/components/HRZonesChart', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/HRZonesChart',
    [
      () => {
        const { View } = require('react-native');
        return { HRZonesChart: () => <View testID="hr-zones-chart" /> };
      },
      () => ({ HRZonesChart: () => null }),
      () => ({
        HRZonesChart: (props: { maxHR?: number; movingTime: number }) => mockHRZonesChart(props),
      }),
    ]
  )
);

jest.mock('@/features/activity/components/PowerZonesChart', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/PowerZonesChart',
    [
      () => {
        const { View } = require('react-native');
        return { PowerZonesChart: () => <View testID="power-zones-chart" /> };
      },
      () => ({
        PowerZonesChart: () => null,
      }),
      () => jest.requireActual('@/features/activity/components/PowerZonesChart'),
    ]
  )
);

jest.mock('@/features/activity/components/IntervalsTable', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/IntervalsTable',
    [
      () => {
        const { View } = require('react-native');
        return { IntervalsTable: () => <View testID="intervals-table" /> };
      },
      () => ({
        IntervalsTable: () => null,
      }),
      () => ({ IntervalsTable: () => null }),
    ]
  )
);

jest.mock('@/features/activity/components/stats', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/stats',
    [
      () => ({
        InsightfulStats: () => null,
      }),
      () => ({ InsightfulStats: () => null }),
      () => ({
        InsightfulStats: (props: { maxHR?: number }) => mockInsightfulStats(props),
      }),
      () => {
        const { View } = require('react-native');
        return { InsightfulStats: () => <View testID="insightful-stats" /> };
      },
    ]
  )
);

jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));

jest.mock('react-native-gesture-handler', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-gesture-handler', [
    () => ({
      ...jest.requireActual('react-native-gesture-handler'),
      GestureHandlerRootView: require('react-native').View,
    }),
  ])
);

jest.mock('@/shared/app/layoutSheet', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/layoutSheet',
    [
      () => jest.requireActual('@/shared/app/layoutSheet'),
      () => ({
        ...jest.requireActual('@/shared/app/layoutSheet'),
        openLayoutSheet: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('expo-screen-orientation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-screen-orientation',
    [
      () => jest.requireActual('expo-screen-orientation'),
      () => ({
        ...jest.requireActual('expo-screen-orientation'),
        lockAsync: jest.fn(() => Promise.resolve()),
      }),
    ],
    1
  )
);

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 440, height: 956, scale: 3, fontScale: 1 }),
      }),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 440, height: 956, scale: 3, fontScale: 1.6 }),
      }),
    ],
    1
  )
);

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-safe-area-context',
    [
      () => jest.requireActual('react-native-safe-area-context'),
      () => {
        const actual = jest.requireActual('react-native-safe-area-context');
        const ReactActual = jest.requireActual('react');
        const zero = { top: 0, right: 0, bottom: 0, left: 0 };
        const portrait = { x: 0, y: 0, width: 440, height: 956 };
        return {
          ...actual,
          useSafeAreaInsets: () => ReactActual.useContext(actual.SafeAreaInsetsContext) ?? zero,
          useSafeAreaFrame: () => ReactActual.useContext(actual.SafeAreaFrameContext) ?? portrait,
          SafeAreaProvider: ({ children }: { children: React.ReactNode }) => (
            <actual.SafeAreaFrameContext.Provider
              value={{ x: 0, y: 0, width: 956, height: MODAL_HEIGHT }}
            >
              <actual.SafeAreaInsetsContext.Provider value={MODAL_INSETS}>
                {children}
              </actual.SafeAreaInsetsContext.Provider>
            </actual.SafeAreaFrameContext.Provider>
          ),
        };
      },
    ],
    1
  )
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => jest.requireActual('@/shared/app/navigation'),
    () => ({
      ...jest.requireActual('@/shared/app/navigation'),
      navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
    }),
  ])
);

const intervals: ActivityInterval[] = [
  {
    id: 1,
    kind: FfiIntervalKind.Work,
    zone: 3,
    movingTime: 300,
    startTime: 0,
    endTime: 300,
    startIndex: 0,
    endIndex: 100,
  },
];

function activityWith(extra: Partial<ActivityRecord> = {}): ActivityRecord {
  return activityRecord({
    id: 'act-1',
    sportType: 'Ride',
    name: 'Morning ride',
    startDateLocal: '2026-09-12T07:00:00',
    ...extra,
  });
}

const powerZones: PowerZoneBand[] = [
  { zone: 1, minWatts: 0, maxWatts: 85, seconds: 10, percent: 1 / 3, share: 33 },
  { zone: 2, minWatts: 85, seconds: 20, percent: 2 / 3, share: 67 },
];

const hrZones: HrZoneBand[] = [
  { zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 2 / 3, share: 67 },
  { zone: 2, minBpm: 140, maxBpm: 160, seconds: 30, percent: 1 / 3, share: 33 },
];

function renderSection(props: {
  streams?: ActivityStreams | undefined;
  streamsDownloaded?: boolean | undefined;
  streamsStatus?: 'waiting' | 'timedOut' | undefined;
  onRetryStreams?: (() => void) | undefined;
  activity?: ActivityRecord | undefined;
  intervalsData?: ActivityInterval[] | undefined;
  hrZones?: HrZoneBand[] | undefined;
  powerZones?: PowerZoneBand[] | undefined;
}) {
  return render(
    <ActivityChartsSection
      activity={props.activity ?? activityWith()}
      activityId="act-1"
      streams={props.streams}
      streamsDownloaded={props.streamsDownloaded}
      streamsStatus={props.streamsStatus}
      onRetryStreams={props.onRetryStreams}
      intervalsData={props.intervalsData}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={props.hrZones}
      powerZones={props.powerZones}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

const activity = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Harbour loop',
  startDateLocal: '2026-09-12T07:00:00',
  movingTime: 3600,
});

const streams = {
  time: [0, 1, 2],
  distance: [0, 8, 16],
  watts: [200, 210, 220],
  heartrate: [140, 150, 160],
  cadence: [80, 85, 90],
} as unknown as ActivityStreams;

const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
  sportFamilies: [],
});

const LAYOUT = [
  block('chart', true, true),
  block('zones'),
  block('stats', false),
  block('lane_power', false),
  block('lane_heartrate', false),
  block('lane_cadence', false),
];

function section(blocks: readonly FfiLayoutBlock[], settled = false) {
  return (
    <ActivityChartsSection
      activity={activity}
      activityId="act-1"
      streams={streams}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={settled}
      blocks={blocks}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

const lanes = () => screen.getByTestId('activity-streams').props.accessibilityHint;

const bothAxes = {
  time: [0, 1, 2],
  distance: [0, 8, 16],
  heartrate: [140, 150, 160],
} as unknown as ActivityStreams;

const timeOnly = { time: [0, 1, 2], heartrate: [140, 150, 160] } as unknown as ActivityStreams;

function sectionActivityChartXAxisSwitch(streams: ActivityStreams) {
  return (
    <ActivityChartsSection
      activity={activity}
      activityId="act-1"
      streams={streams}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

function option(name: 'distance' | 'time') {
  return screen.getByRole('tab', { name: `activity.xAxis.${name}` });
}

function plottedAxis() {
  return screen.getByTestId('activity-streams').props.accessibilityHint;
}

const mockHRZonesChart = jest.fn((_props: { maxHR?: number; movingTime: number }) => null);

const mockInsightfulStats = jest.fn((_props: { maxHR?: number }) => null);

const activityActivityChartsMaxHR = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Morning ride',
  startDateLocal: '2026-09-12T07:00:00',
  avgHr: 150,
  movingTime: 4090,
});

const streamsActivityChartsMaxHR = {
  time: [0, 1, 2],
  heartrate: [140, 150, 160],
} as unknown as ActivityStreams;

const hrZonesActivityChartsMaxHR = [
  { zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 100, share: 100 },
];

const engine = {
  getActivityIntervals: jest.fn(),
  syncActivityIntervals: jest.fn(),
  subscribe: jest.fn(() => () => {}),
  getBodiesStored: jest.fn(() => 0),
  triggerRefresh: jest.fn(),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function activityActivityChartsSectionIntervalsNotDownloaded(): ActivityRecord {
  return activityRecord({
    id: 'act-1',
    sportType: 'Ride',
    name: 'Morning ride',
    startDateLocal: '2026-09-12T07:00:00',
  });
}

function renderSectionActivityChartsSectionIntervalsNotDownloaded(props: {
  intervalsData?: ActivityInterval[];
  intervalsOutcome?: 'loaded' | 'empty' | 'pending';
  intervalsStatus?: EngineBodyStatus;
  onRetryIntervals?: () => void;
  heldBack?: FfiActivityHeldBack | null;
}) {
  return render(
    <ActivityChartsSection
      activity={activityActivityChartsSectionIntervalsNotDownloaded()}
      activityId="act-1"
      streams={undefined}
      intervalsData={props.intervalsData}
      intervalsOutcome={props.intervalsOutcome}
      intervalsStatus={props.intervalsStatus}
      onRetryIntervals={props.onRetryIntervals}
      heldBack={props.heldBack ?? null}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

const MODAL_INSETS = { top: 0, right: 0, bottom: 21, left: 59 };

const MODAL_HEIGHT = 440;

const lockAsync = ScreenOrientation.lockAsync as jest.Mock;

const activityActivityChartsFullscreen = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Morning ride',
  startDateLocal: '2026-09-12T07:00:00',
  movingTime: 3600,
});

const streamsActivityChartsSectionIntervalsNotDownloaded = {
  time: [0, 1, 2],
  heartrate: [140, 150, 160],
} as unknown as ActivityStreams;

function sectionActivityChartsSectionIntervalsNotDownloaded() {
  return (
    <ActivityChartsSection
      activity={activityActivityChartsFullscreen}
      activityId="act-1"
      streams={streamsActivityChartsSectionIntervalsNotDownloaded}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

async function openFullscreen() {
  await act(async () => {
    await fireEvent.press(screen.getByLabelText('maps.openFullscreen'));
  });
  expect(lockAsync).toHaveBeenLastCalledWith(ScreenOrientation.OrientationLock.LANDSCAPE);
}

function lastLock() {
  return lockAsync.mock.calls[lockAsync.mock.calls.length - 1]?.[0];
}

const intervalsActivityChartsSection: ActivityInterval[] = [
  {
    id: 1,
    kind: FfiIntervalKind.Work,
    zone: 3,
    movingTime: 300,
    startTime: 0,
    endTime: 300,
    startIndex: 0,
    endIndex: 2,
  },
];

const streamsActivityChartsSection: ActivityStreams = {
  time: Float64Array.from([0, 60, 120]),
  distance: Float64Array.from([0, 400, 800]),
  watts: Float64Array.from([180, 200, 220]),
  heartrate: Float64Array.from([130, 140, 150]),
};

function activityActivityChartsSection(): ActivityRecord {
  return activityRecord({
    id: 'glaze-1',
    sportType: 'Ride',
    name: 'Kiln loop',
    startDateLocal: '2026-03-02T07:00:00',
  });
}

function renderInSheet(hostKey: string) {
  return render(
    <MapSheetCardContext.Provider
      value={{ hostKey, index: 0, onTop: true, opens: () => true } as never}
    >
      <ActivityChartsSection
        activity={activityActivityChartsSection()}
        activityId="glaze-1"
        streams={streamsActivityChartsSection}
        streamsDownloaded
        intervalsData={intervalsActivityChartsSection}
        intervalsOutcome="loaded"
        activityWellness={null}
        isDark={false}
        isMetric
        debugEnabled={false}
        chartInteracting={false}
        engineSectionCount={0}
        customSectionCount={0}
        transitionSettled={false}
        onPointSelect={() => {}}
        onInteractionChange={() => {}}
      />
    </MapSheetCardContext.Provider>
  );
}

const hrZonesActivityChartsSection = [
  { zone: 1, name: 'Z1', min: 0, max: 120, seconds: 60 },
] as unknown as HrZoneBand[];

function renderSectionActivityChartsSection(props: {
  streams?: ActivityStreams;
  streamsDownloaded?: boolean;
  intervalsData?: ActivityInterval[];
  intervalsOutcome?: 'loaded' | 'empty' | 'pending';
  hrZones?: HrZoneBand[];
  transitionSettled?: boolean;
}) {
  return render(
    <ActivityChartsSection
      activity={activityActivityChartsSection()}
      activityId="glaze-1"
      streams={props.streams}
      streamsDownloaded={props.streamsDownloaded}
      intervalsData={props.intervalsData}
      intervalsOutcome={props.intervalsOutcome}
      hrZones={props.hrZones}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={props.transitionSettled ?? false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

function idsInScrollBody(scrollBody: ReactTestInstance): string[] {
  return scrollBody
    .findAll((node: ReactTestInstance) => typeof node.props.testID === 'string', { deep: true })
    .map((node) => node.props.testID as string);
}

const activityActivityChartsBelowFold = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Morning ride',
  startDateLocal: '2026-09-12T07:00:00',
  movingTime: 3600,
  deviceName: 'Head unit',
});

const streamsActivityChartsBelowFold = {
  time: [0, 1, 2],
  heartrate: [140, 150, 160],
} as unknown as ActivityStreams;

const hrZonesActivityChartsBelowFold = [
  { zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 100, share: 100 },
];

const frames: FrameRequestCallback[] = [];

async function flushFrame() {
  const pending = frames.splice(0);
  await act(() => pending.forEach((callback) => callback(0)));
}

function sectionActivityChartsSection(transitionSettled: boolean) {
  return (
    <ActivityChartsSection
      activity={activityActivityChartsBelowFold}
      activityId="act-1"
      streams={streamsActivityChartsBelowFold}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={hrZonesActivityChartsBelowFold}
      transitionSettled={transitionSettled}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

function expectBelowFold(present: boolean) {
  for (const id of ['insightful-stats']) {
    if (present) expect(screen.getByTestId(id)).toBeTruthy();
    else expect(screen.queryByTestId(id)).toBeNull();
  }
}

const activityActivityChartsTrailing = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Morning ride',
  startDateLocal: '2026-09-12T07:00:00',
});

function renderSectionActivityChartsTrailing(
  trailing: React.ReactNode,
  intervalsData?: ActivityInterval[]
) {
  return render(
    <ActivityChartsSection
      activity={activityActivityChartsTrailing}
      activityId="act-1"
      streams={undefined}
      activityWellness={null}
      intervalsData={intervalsData}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
      trailing={trailing}
    />
  );
}

const activityActivityChartsNoActionButtons = activityRecord({
  id: 'flight-1',
  sportType: 'Ride',
  name: 'Night flight',
});

function sectionActivityChartsNoActionButtons() {
  return (
    <ActivityChartsSection
      activity={activityActivityChartsNoActionButtons}
      activityId="flight-1"
      streams={undefined}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

async function mountBelowFold(element: React.ReactElement) {
  await render(element);
  const pending = frames.splice(0);
  await act(() => pending.forEach((callback) => callback(0)));
}

const mockNavigateTo = jest.fn();

const activityActivityZonesRow = activityRecord({
  id: 'ride-1',
  sportType: 'Ride',
  name: 'Hill reps',
  deviceName: 'Head unit',
});

const hrZonesActivityZonesRow = [
  { zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 100, share: 100 },
];

const powerZonesActivityChartsSection = [
  { zone: 1, minWatts: 0, maxWatts: 150, seconds: 60, percent: 100, share: 100 },
];

function sectionActivityZonesRow(zones: {
  hr?: typeof hrZonesActivityZonesRow;
  power?: typeof powerZonesActivityChartsSection;
}) {
  return (
    <ActivityChartsSection
      activity={activityActivityZonesRow}
      activityId="ride-1"
      streams={undefined}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={zones.hr}
      powerZones={zones.power}
      transitionSettled
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

afterAll(settleVariants);

describe('ActivityChartsSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/features/activity/components/ChartTypeSelector', 0);
    useVariant('@/features/activity/components/ActivityStreams', 0);
    useVariant('@/features/activity/components/HRZonesChart', 0);
    useVariant('@/features/activity/components/PowerZonesChart', 0);
    useVariant('@/features/activity/components/IntervalsTable', 0);
    useVariant('@/features/activity/components/stats', 0);
    useVariant('react-native-gesture-handler', 0);
    useVariant('@/shared/app/layoutSheet', 1);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-screen-orientation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  describe('ActivityChartsSection.chartsSectionWithoutStreams', () => {
    beforeAll(() => {
      useVariant('@/shared/ui', 0);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/ActivityStreams', 0);
      useVariant('@/features/activity/components/HRZonesChart', 0);
      useVariant('@/features/activity/components/PowerZonesChart', 0);
      useVariant('@/features/activity/components/IntervalsTable', 0);
      useVariant('@/features/activity/components/stats', 0);
      useVariant('react-native-gesture-handler', 0);
      useVariant('@/shared/app/layoutSheet', 0);
    });

    /**
     * Scenario: an activity opened offline whose streams were never fetched. Its
     * intervals and both zone cards' bands are in SQLite and none needs a stream,
     * but they sat inside a block gated on `availableCharts.length > 0`, and the
     * HR card was gated on the heart rate stream.
     *
     * Expected behaviour: each block is gated on the data it actually reads, so a
     * streamless activity still shows its interval table and both zone cards.
     */

    it('shows the interval table for an activity with no streams', async () => {
      const { getByTestId, queryByTestId } = await renderSection({
        streams: undefined,
        intervalsData: intervals,
      });

      expect(getByTestId('activity-interval-table')).toBeTruthy();
      expect(queryByTestId('activity-streams')).toBeNull();
    });

    it('draws the interval rows without a press, behind no disclosure', async () => {
      const { getByTestId, queryByRole } = await renderSection({
        streams: undefined,
        intervalsData: intervals,
      });

      expect(getByTestId('intervals-table')).toBeTruthy();
      expect(queryByRole('button', { expanded: false })).toBeNull();
    });

    it('shows the Zones row for an activity with power zones and no streams', async () => {
      const { getByTestId } = await renderSection({ streams: undefined, powerZones });

      expect(getByTestId('activity-zones-row')).toBeTruthy();
    });

    it('shows the Zones row for an activity whose bands came from its body, with no streams', async () => {
      const { getByTestId } = await renderSection({ streams: undefined, hrZones });

      expect(getByTestId('activity-zones-row')).toBeTruthy();
    });

    it('hides the Zones row when the engine has no bands, though a heart rate stream is there', async () => {
      const { queryByTestId, getByTestId } = await renderSection({
        streams: { heartrate: [120, 130], time: [0, 1] } as unknown as ActivityStreams,
        hrZones: [],
      });

      expect(getByTestId('activity-streams')).toBeTruthy();
      expect(queryByTestId('activity-zones-row')).toBeNull();
    });

    it('shows neither when the activity carries neither', async () => {
      const { queryByTestId } = await renderSection({ streams: undefined });

      expect(queryByTestId('activity-interval-table')).toBeNull();
      expect(queryByTestId('activity-zones-row')).toBeNull();
    });

    vaultIt(
      'says once that an outdoor activity has no elevation, and nothing indoors',
      async () => {
        const outdoor = await renderSection({
          streams: {
            heartrate: [120, 130],
            time: [0, 1],
            noElevation: true,
          } as unknown as ActivityStreams,
        });
        expect(outdoor.getAllByText('activityDetail.noElevation')).toHaveLength(1);
        await outdoor.unmount();

        const indoor = await renderSection({
          streams: { heartrate: [120, 130], time: [0, 1] } as unknown as ActivityStreams,
        });
        expect(indoor.queryByText('activityDetail.noElevation')).toBeNull();
      }
    );

    vaultIt('still shows the chart and the HR zones when the streams are there', async () => {
      const { getByTestId } = await renderSection({
        streams: {
          heartrate: [120, 130],
          time: [0, 1],
        } as unknown as ActivityStreams,
        intervalsData: intervals,
        hrZones,
        powerZones,
      });

      expect(getByTestId('activity-streams')).toBeTruthy();
      expect(getByTestId('activity-zones-row')).toBeTruthy();
      expect(getByTestId('activity-interval-table')).toBeTruthy();
    });

    it('keeps independent sections while a stream download waits and offers retry after its deadline', async () => {
      const retry = jest.fn();
      const view = await renderSection({
        streamsDownloaded: false,
        streamsStatus: 'timedOut',
        onRetryStreams: retry,
        intervalsData: intervals,
        powerZones,
      });
      expect(view.getByTestId('streams-not-downloaded')).toBeTruthy();
      expect(view.getByTestId('activity-interval-table')).toBeTruthy();
      expect(view.getByTestId('activity-zones-row')).toBeTruthy();
      await fireEvent.press(view.getByText('common.retry'));
      expect(retry).toHaveBeenCalledTimes(1);
    });

    vaultIt('does not offer retry while streams are still downloading', async () => {
      const view = await renderSection({
        streamsDownloaded: false,
        streamsStatus: 'waiting',
      });
      expect(view.getByTestId('streams-not-downloaded')).toBeTruthy();
      expect(view.queryByText('common.retry')).toBeNull();
    });
  });

  describe('activityChartLanesLayout', () => {
    beforeAll(() => {
      useVariant('@/shared/ui', 1);
      useVariant('@/features/activity/components/ChartTypeSelector', 1);
      useVariant('@/features/activity/components/ActivityStreams', 1);
      useVariant('@/features/activity/components/HRZonesChart', 1);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('react-native-gesture-handler', 0);
      useVariant('@/shared/app/layoutSheet', 1);
    });

    /**
     * Scenario: the athlete picks chart lanes on an activity and opens another or the same one later.
     * The lanes lived in component state and went back to the sport default on every visit.
     *
     * Expected behaviour: the chart draws the lanes the engine's layout holds, a toggle stores the
     * lane choice in that layout beside the cards' own flags, and a hidden card is named in a footer.
     */

    describe('activity chart lanes in the layout', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
          callback(0);
          return 1;
        });
      });

      afterEach(() => jest.restoreAllMocks());

      it('draws the lanes the layout holds, in its order', () => {
        render(
          section([
            block('chart', true, true),
            block('lane_cadence', true),
            block('lane_power', false),
            block('lane_heartrate', true),
          ])
        );

        expect(lanes()).toBe('cadence,heartrate');
      });

      it('draws the sport default lane when the layout holds none', () => {
        render(section(LAYOUT));

        expect(lanes()).toBe('power');
      });

      it('stores a toggled lane in the layout and draws it again after a remount', () => {
        const first = render(section(LAYOUT));

        fireEvent.press(screen.getByTestId('toggle-cadence'));

        expect(lanes()).toBe('power,cadence');
        const [name, stored] = (settings.setScreenLayout as jest.Mock).mock.calls[0];
        expect(name).toBe('activity');
        const shown = (id: string) => stored.find((c: { id: string }) => c.id === id).shown;
        expect(shown('lane_cadence')).toBe(true);
        expect(shown('lane_power')).toBe(true);
        expect(shown('lane_heartrate')).toBe(false);
        expect(shown('zones')).toBe(true);
        expect(shown('stats')).toBe(false);

        first.unmount();
        render(section(stored.map((c: { id: string; shown: boolean }) => block(c.id, c.shown))));
        expect(lanes()).toBe('power,cadence');
      });

      it('keeps the last lane drawn and stores nothing for the refused toggle', () => {
        render(section([block('chart', true, true), block('lane_heartrate', true)]));

        fireEvent.press(screen.getByTestId('toggle-heartrate'));

        expect(lanes()).toBe('heartrate');
        expect(settings.setScreenLayout).not.toHaveBeenCalled();
      });

      it('keeps the lane on screen when the engine refuses the layout', () => {
        (settings.setScreenLayout as jest.Mock).mockImplementationOnce(() => {
          throw new Error('refused');
        });
        render(section(LAYOUT));

        fireEvent.press(screen.getByTestId('toggle-cadence'));

        expect(lanes()).toBe('power,cadence');
      });

      it('names the hidden cards in a footer that opens the editor', async () => {
        const { openLayoutSheet } = require('@/shared/app/layoutSheet');
        openLayoutSheet.mockResolvedValue(false);
        render(section(LAYOUT, true));

        await act(async () => {
          fireEvent.press(await screen.findByTestId('activity-layout-hidden'));
        });

        expect(openLayoutSheet).toHaveBeenCalledWith(
          expect.objectContaining({ screen: 'activity', blocks: LAYOUT })
        );
      });
    });
  });

  describe('activityChartXAxisSwitch', () => {
    beforeAll(() => {
      useVariant('@/shared/ui', 2);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/ActivityStreams', 2);
      useVariant('@/features/activity/components/HRZonesChart', 1);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('react-native-gesture-handler', 0);
      useVariant('@/shared/app/layoutSheet', 0);
    });

    /**
     * Scenario: the activity chart plots against distance or time. The switch was a
     * button over the plot labelled with the total distance, so a screen reader
     * heard "42.3 km, button" and nothing about the axis.
     *
     * Expected behaviour: the chart's control row holds a two-option control named
     * Distance and Time, with the plotted axis selected, and choosing an option
     * re-plots against it. An activity with only one axis gets no control.
     */

    vaultIt('offers Distance and Time with the plotted axis selected', async () => {
      await render(sectionActivityChartXAxisSwitch(bothAxes));

      expect(option('distance').props.accessibilityState).toMatchObject({ selected: true });
      expect(option('time').props.accessibilityState).toMatchObject({ selected: false });
      expect(plottedAxis()).toBe('distance');
    });

    it('re-plots against time when Time is chosen, and back again', async () => {
      await render(sectionActivityChartXAxisSwitch(bothAxes));

      await act(async () => {
        await fireEvent.press(option('time'));
      });
      expect(option('time').props.accessibilityState).toMatchObject({ selected: true });
      expect(option('distance').props.accessibilityState).toMatchObject({ selected: false });
      expect(plottedAxis()).toBe('time');

      await act(async () => {
        await fireEvent.press(option('distance'));
      });
      expect(option('distance').props.accessibilityState).toMatchObject({ selected: true });
      expect(plottedAxis()).toBe('distance');
    });

    vaultIt('keeps the axis when the selected option is pressed again', async () => {
      await render(sectionActivityChartXAxisSwitch(bothAxes));

      await act(async () => {
        await fireEvent.press(option('distance'));
      });

      expect(option('distance').props.accessibilityState).toMatchObject({ selected: true });
      expect(plottedAxis()).toBe('distance');
    });

    it('offers no axis choice when the activity has only a time stream', async () => {
      await render(sectionActivityChartXAxisSwitch(timeOnly));

      expect(screen.queryByRole('tab', { name: 'activity.xAxis.distance' })).toBeNull();
      expect(screen.queryByRole('tab', { name: 'activity.xAxis.time' })).toBeNull();
      expect(plottedAxis()).toBe('time');
    });
  });

  describe('activityChartControlsRow', () => {
    beforeAll(() => {
      useVariant('@/shared/ui', 5);
      useVariant('@/features/activity/components/ChartTypeSelector', 2);
      useVariant('@/features/activity/components/ActivityStreams', 2);
      useVariant('@/features/activity/components/HRZonesChart', 1);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('react-native-gesture-handler', 0);
      useVariant('@/shared/app/layoutSheet', 0);
    });

    /**
     * Scenario: at the largest text size the stream chips shrink beside the Distance / Time
     * switch until the switch's segments are squeezed and too little of the strip is left to
     * show a chip.
     *
     * Expected behaviour: past the dense text cap the switch moves to the trailing end of a second
     * line once less than two chips' width is left beside it. At the default text size, and while
     * the strip still holds two chips, it stays on the row.
     */

    describe('axisSwitchOnOwnLine', () => {
      const chip = 100;
      const switchWidth = 180;
      const trailingWidth = 48;
      // The row width that leaves exactly `strip` dp beside the switch and the full-screen button.
      const rowLeaving = (strip: number) =>
        strip + CONTROL_ROW_INSET + switchWidth + trailingWidth + 2 * CONTROL_ROW_GAP;
      const measured = (rowWidth: number) => ({
        largeText: true,
        rowWidth,
        switchWidth,
        trailingWidth,
        chipWidth: chip,
      });

      vaultIt('keeps the switch on the row while the strip holds two chips', () => {
        expect(axisSwitchOnOwnLine(measured(rowLeaving(2 * chip)))).toBe(false);
      });

      vaultIt(
        'moves the switch to its own line once less than two chips are left beside it',
        () => {
          expect(axisSwitchOnOwnLine(measured(rowLeaving(2 * chip) - 1))).toBe(true);
        }
      );

      vaultIt('keeps the switch on the row below the dense text cap however narrow the row', () => {
        expect(axisSwitchOnOwnLine({ ...measured(rowLeaving(0)), largeText: false })).toBe(false);
      });

      vaultIt(
        'keeps the switch on the row until the row, the switch, the button and a chip are laid out',
        () => {
          const laidOut = measured(rowLeaving(0));
          expect(axisSwitchOnOwnLine({ ...laidOut, rowWidth: undefined })).toBe(false);
          expect(axisSwitchOnOwnLine({ ...laidOut, switchWidth: undefined })).toBe(false);
          expect(axisSwitchOnOwnLine({ ...laidOut, trailingWidth: undefined })).toBe(false);
          expect(axisSwitchOnOwnLine({ ...laidOut, chipWidth: undefined })).toBe(false);
          expect(axisSwitchOnOwnLine({ ...laidOut, chipWidth: 0 })).toBe(false);
        }
      );
    });

    /** Lays the row out: its width, the switch, the full-screen button and one chip. */
    async function layOutControlsRow({
      row,
      axis,
      trailing,
      chip,
    }: {
      row: number;
      axis: number;
      trailing: number;
      chip: number;
    }) {
      const layout = (width: number) => ({
        nativeEvent: { layout: { x: 0, y: 0, width, height: 40 } },
      });
      await act(async () => {
        await fireEvent(screen.getByTestId('chart-controls'), 'layout', layout(row));
        await fireEvent(screen.getByTestId('chart-x-axis'), 'layout', layout(axis));
        await fireEvent(screen.getByLabelText('maps.openFullscreen'), 'layout', layout(trailing));
        await fireEvent(screen.getByTestId('chart-type-heartrate'), 'layout', layout(chip));
      });
    }

    describe('at the largest text size', () => {
      beforeAll(() => {
        useVariant('react-native/Libraries/Utilities/useWindowDimensions', 2);
      });

      vaultIt(
        'moves the switch to a line of its own at the trailing end when the chips have no room',
        async () => {
          await render(sectionActivityChartXAxisSwitch(bothAxes));
          await layOutControlsRow({ row: 360, axis: 200, trailing: 48, chip: 100 });

          const line = screen.getByTestId('chart-controls-axis-line');
          expect(within(line).getByTestId('chart-x-axis')).toBeTruthy();
        }
      );

      vaultIt('keeps the switch on the row while the chips still have room beside it', async () => {
        await render(sectionActivityChartXAxisSwitch(bothAxes));
        await layOutControlsRow({ row: 600, axis: 200, trailing: 48, chip: 100 });

        expect(screen.queryByTestId('chart-controls-axis-line')).toBeNull();
        expect(screen.getByTestId('chart-x-axis')).toBeTruthy();
      });
    });

    describe('at the default text size', () => {
      beforeAll(() => {
        useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
      });

      vaultIt('keeps the switch on the row however narrow the chips are', async () => {
        await render(sectionActivityChartXAxisSwitch(bothAxes));
        await layOutControlsRow({ row: 360, axis: 200, trailing: 48, chip: 100 });

        expect(screen.queryByTestId('chart-controls-axis-line')).toBeNull();
      });
    });
  });

  describe('activityChartsMaxHR', () => {
    beforeAll(() => {
      useVariant('@/shared/ui', 3);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/ActivityStreams', 0);
      useVariant('@/features/activity/components/HRZonesChart', 2);
      useVariant('@/features/activity/components/PowerZonesChart', 0);
      useVariant('@/features/activity/components/IntervalsTable', 0);
      useVariant('@/features/activity/components/stats', 2);
      useVariant('react-native-gesture-handler', 0);
      useVariant('@/shared/app/layoutSheet', 0);
    });

    /**
     * Scenario: the heart rate stat card and the zones chart on one activity each
     * divided by a max HR, and the card once used a literal 200 while the chart
     * resolved its own. The detail screen read resolves it now.
     *
     * Expected behaviour: the stat card on the charts tab and the zones card each hand the one value
     * the detail read gave them to their chart, so the two cannot read different divisors.
     */

    afterEach(() => jest.restoreAllMocks());

    it('gives the stat card the max HR the screen read resolved', async () => {
      jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
        callback(0);
        return 1;
      });
      await render(
        <ActivityChartsSection
          activity={activityActivityChartsMaxHR}
          activityId="act-1"
          streams={streamsActivityChartsMaxHR}
          streamsDownloaded
          intervalsData={undefined}
          activityWellness={null}
          isDark={false}
          isMetric
          debugEnabled={false}
          chartInteracting={false}
          engineSectionCount={0}
          customSectionCount={0}
          hrZones={hrZonesActivityChartsMaxHR}
          maxHR={185}
          transitionSettled
          onPointSelect={() => {}}
          onInteractionChange={() => {}}
        />
      );

      expect(mockInsightfulStats).toHaveBeenCalled();
      expect(mockInsightfulStats.mock.calls.every(([props]) => props.maxHR === 185)).toBe(true);
    });

    it('gives the zones chart the max HR the screen read resolved', async () => {
      await render(
        <ActivityZonesContent
          activity={activityActivityChartsMaxHR}
          activityId="act-1"
          hrZones={hrZonesActivityChartsMaxHR}
          maxHR={185}
        />
      );

      expect(mockHRZonesChart).toHaveBeenCalled();
      expect(mockHRZonesChart.mock.calls.every(([props]) => props.maxHR === 185)).toBe(true);
    });
  });
});

describe('ActivityChartsSection.intervalsNotDownloaded', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/ui', 0);
    useVariant('@/features/activity/components/ChartTypeSelector', 0);
    useVariant('@/features/activity/components/ActivityStreams', 0);
    useVariant('@/features/activity/components/HRZonesChart', 0);
    useVariant('@/features/activity/components/PowerZonesChart', 0);
    useVariant('@/features/activity/components/IntervalsTable', 0);
    useVariant('@/features/activity/components/stats', 1);
    useVariant('react-native-gesture-handler', 0);
    useVariant('@/shared/app/layoutSheet', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-screen-orientation', 1);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app/navigation', 0);
  });

  describe('ActivityChartsSection.intervalsNotDownloaded', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/ui', 0);
      useVariant('@/features/activity/components/ActivityStreams', 0);
      useVariant('@/features/activity/components/HRZonesChart', 0);
      useVariant('@/features/activity/components/PowerZonesChart', 0);
      useVariant('@/features/activity/components/IntervalsTable', 0);
      useVariant('expo-screen-orientation', 0);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
      useVariant('react-native-safe-area-context', 0);
      useVariant('react-native-gesture-handler', 0);
    });

    /**
     * Scenario: an activity whose interval body was never fetched. The hook
     * collapsed `null` into an empty lap list, so the detail screen drew no
     * intervals block at all, exactly as it does for a steady ride with no laps.
     *
     * Expected behaviour: the hook says which of the two it is, and the section
     * says the laps have not been downloaded rather than omitting the block. A card
     * never shows an empty laps block for a body nobody fetched.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
      engine.getActivityIntervals.mockReturnValue(null);
    });

    afterEach(() => {
      client.clear();
    });

    describe('the intervals hook', () => {
      it('says the body was never fetched rather than handing back empty laps', async () => {
        const { result } = await renderHook(() => useActivityIntervals('act-1'), { wrapper });

        await waitFor(() => expect(result.current.outcome).toBe('pending'));
        expect(result.current.data).toEqual([]);
      });

      it('says a fetched body with no laps is empty', async () => {
        engine.getActivityIntervals.mockReturnValue({ intervals: [] });

        const { result } = await renderHook(() => useActivityIntervals('act-1'), { wrapper });

        await waitFor(() => expect(result.current.outcome).toBe('empty'));
      });

      it('says a fetched body with laps is loaded', async () => {
        engine.getActivityIntervals.mockReturnValue({ intervals });

        const { result } = await renderHook(() => useActivityIntervals('act-1'), { wrapper });

        await waitFor(() => expect(result.current.outcome).toBe('loaded'));
        expect(result.current.data).toEqual(intervals);
      });

      it('hands back the wait for a body never fetched, and a retry that asks again', async () => {
        const { result } = await renderHook(() => useActivityIntervals('act-1'), { wrapper });

        await waitFor(() => expect(result.current.bodyStatus).toBe('waiting'));
        expect(engine.syncActivityIntervals).toHaveBeenCalledTimes(1);

        result.current.retryBody();
        await waitFor(() => expect(engine.syncActivityIntervals).toHaveBeenCalledTimes(2));
      });
    });

    describe('the charts section with no intervals', () => {
      vaultIt('says the laps were never downloaded when the body is still owed', async () => {
        const { getByTestId, queryByTestId } =
          await renderSectionActivityChartsSectionIntervalsNotDownloaded({
            intervalsOutcome: 'pending',
          });

        expect(getByTestId('intervals-not-downloaded')).toBeTruthy();
        expect(queryByTestId('activity-interval-table')).toBeNull();
      });

      it('draws no laps row for a ride intervals.icu holds, so the not-shared line shows once', async () => {
        const { queryByTestId, queryByText } =
          await renderSectionActivityChartsSectionIntervalsNotDownloaded({
            intervalsOutcome: 'pending',
            heldBack: { source: 'GARMIN_CONNECT', externalId: '5550001' },
          });

        expect(queryByText('activity.heldBack.title')).toBeNull();
        expect(queryByTestId('intervals-held-back')).toBeNull();
        expect(queryByTestId('intervals-not-downloaded')).toBeNull();
        expect(queryByTestId('activity-interval-table')).toBeNull();
      });

      it.each<EngineBodyStatus>(['timedOut', 'refused'])(
        'offers a Retry that asks again once the wait is %s',
        async (status) => {
          const onRetryIntervals = jest.fn();
          const { getByTestId } = await renderSectionActivityChartsSectionIntervalsNotDownloaded({
            intervalsOutcome: 'pending',
            intervalsStatus: status,
            onRetryIntervals,
          });

          await fireEvent.press(getByTestId('intervals-not-downloaded-retry'));
          expect(onRetryIntervals).toHaveBeenCalledTimes(1);
        }
      );

      vaultIt('offers no Retry while the laps are still being fetched', async () => {
        const { getByTestId, queryByTestId } =
          await renderSectionActivityChartsSectionIntervalsNotDownloaded({
            intervalsOutcome: 'pending',
            intervalsStatus: 'waiting',
            onRetryIntervals: jest.fn(),
          });

        expect(getByTestId('intervals-not-downloaded')).toBeTruthy();
        expect(queryByTestId('intervals-not-downloaded-retry')).toBeNull();
      });

      vaultIt('says nothing at all for a ride the server settled as lapless', async () => {
        const { queryByTestId } = await renderSectionActivityChartsSectionIntervalsNotDownloaded({
          intervalsOutcome: 'empty',
        });

        expect(queryByTestId('intervals-not-downloaded')).toBeNull();
        expect(queryByTestId('activity-interval-table')).toBeNull();
      });

      vaultIt('draws the table, and no caveat, once the laps are there', async () => {
        const { getByTestId, queryByTestId } =
          await renderSectionActivityChartsSectionIntervalsNotDownloaded({
            intervalsData: intervals,
            intervalsOutcome: 'loaded',
          });

        expect(getByTestId('activity-interval-table')).toBeTruthy();
        expect(queryByTestId('intervals-not-downloaded')).toBeNull();
      });
    });
  });

  describe('activityChartsFullscreen', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/ui', 4);
      useVariant('@/features/activity/components/ActivityStreams', 3);
      useVariant('@/features/activity/components/HRZonesChart', 1);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('expo-screen-orientation', 1);
      useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
      useVariant('react-native-safe-area-context', 1);
      useVariant('react-native-gesture-handler', 0);
    });

    /**
     * Scenario: the chart opens full screen, which locks the app to landscape, and
     * the section can unmount while the full-screen view is still open, as when the
     * activity screen is left by a deep link or a back gesture.
     *
     * Expected behaviour: the landscape lock never outlives the section, and the
     * full-screen view lays itself out from its own window's insets, not the ones
     * the screen behind it read in portrait.
     */

    // The plot turns a compact window to landscape, so the window is a phone's. Jest's default window
    // is tablet-sized and would take the regular-width path, which requests no lock.

    // The screen behind reads no insets of its own here, so anything the
    // full-screen view lays out from them has to come from a provider of its own.

    beforeEach(() => lockAsync.mockClear());

    it('puts the portrait lock back when the section unmounts in full screen', async () => {
      const view = await render(sectionActivityChartsSectionIntervalsNotDownloaded());
      await openFullscreen();

      await view.unmount();

      expect(lastLock()).toBe(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    });

    it('puts the portrait lock back on close', async () => {
      await render(sectionActivityChartsSectionIntervalsNotDownloaded());
      await openFullscreen();

      await act(async () => {
        await fireEvent.press(screen.getByLabelText('common.close'));
      });

      expect(lastLock()).toBe(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    });

    it('takes no lock on unmount when full screen was never opened', async () => {
      const view = await render(sectionActivityChartsSectionIntervalsNotDownloaded());
      await view.unmount();
      expect(lockAsync).not.toHaveBeenCalled();
    });

    vaultIt('places the close button from the full-screen window insets', async () => {
      await render(sectionActivityChartsSectionIntervalsNotDownloaded());
      await openFullscreen();

      // The button hands its style to the pressable it wraps, so the host node carries none.
      let node: ReactTestInstance | null = screen.getByLabelText('common.close');
      while (node && node.props.style === undefined) node = node.parent;
      const style = StyleSheet.flatten(node?.props.style);
      expect(style.left).toBe(MODAL_INSETS.left);
      expect(style.top).toBe(16);
    });

    vaultIt('sizes the plot from the room the measured chrome leaves', async () => {
      await render(sectionActivityChartsSectionIntervalsNotDownloaded());
      await openFullscreen();

      // Two rows of chips under a larger text size.
      const chromeHeight = 96;
      await act(async () => {
        await fireEvent(screen.getByTestId('fullscreen-chart-controls'), 'layout', {
          nativeEvent: { layout: { x: 0, y: 0, width: 800, height: chromeHeight } },
        });
      });

      const plots = screen.getAllByTestId('activity-streams');
      const fullscreenPlot = plots[plots.length - 1];
      expect(Number(fullscreenPlot.props.accessibilityHint)).toBe(
        MODAL_HEIGHT - 16 - chromeHeight - MODAL_INSETS.bottom
      );
    });
  });
});

describe('ActivityChartsSection.chartSections', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/ui', 5);
    useVariant('@/features/activity/components/ChartTypeSelector', 2);
    useVariant('@/features/activity/components/ActivityStreams', 4);
    useVariant('@/features/activity/components/HRZonesChart', 0);
    useVariant('@/features/activity/components/PowerZonesChart', 2);
    useVariant('@/features/activity/components/IntervalsTable', 0);
    useVariant('@/features/activity/components/stats', 3);
    useVariant('react-native-gesture-handler', 0);
    useVariant('@/shared/app/layoutSheet', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-screen-orientation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  beforeEach(() => {
    frames.length = 0;
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  /**
   * Scenario: the Charts tab drew its chips, lanes and Intervals row in one raised card, with
   * the Zones row and the stats outside it and no label above any of them.
   *
   * Expected behaviour: no card on the tab. Four labelled sections follow one another: Chart
   * (chips, switch, lanes), Intervals, Zones, Stats. A section with nothing to show draws no
   * label.
   */

  async function renderSections(props: Parameters<typeof renderSectionActivityChartsSection>[0]) {
    const view = renderSectionActivityChartsSection({ ...props, transitionSettled: true });
    await flushFrame();
    return view;
  }

  const idsInTab = () =>
    idsInScrollBody(screen.getByTestId('activity-charts-scrollview')).filter(
      (id) => id !== 'row-divider'
    );

  it('draws the four sections in order, with no card around the chart', async () => {
    await renderSections({
      streams: streamsActivityChartsSection,
      intervalsData: intervalsActivityChartsSection,
      intervalsOutcome: 'loaded',
      hrZones: hrZonesActivityChartsSection,
    });

    expect(screen.queryByTestId('activity-chart-card')).toBeNull();
    const order = idsInTab();
    const sequence = [
      'activity-section-chart',
      'chart-type-selector',
      'activity-plot',
      'activity-section-intervals',
      'activity-interval-table',
      'activity-section-zones',
      'activity-zones-row',
      'activity-section-stats',
      'insightful-stats',
    ];
    const at = sequence.map((id) => order.indexOf(id));
    expect(at).not.toContain(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  vaultIt('gives each label the header role', async () => {
    await renderSections({
      streams: streamsActivityChartsSection,
      intervalsData: intervalsActivityChartsSection,
      intervalsOutcome: 'loaded',
      hrZones: hrZonesActivityChartsSection,
    });
    for (const id of ['chart', 'intervals', 'zones', 'stats']) {
      expect(screen.getByTestId(`activity-section-${id}`).props.accessibilityRole).toBe('header');
    }
  });

  vaultIt('draws no Chart label or chips when there are intervals and no streams', async () => {
    await renderSections({
      intervalsData: intervalsActivityChartsSection,
      intervalsOutcome: 'loaded',
    });
    expect(screen.queryByTestId('activity-section-chart')).toBeNull();
    expect(screen.queryByTestId('chart-type-selector')).toBeNull();
    expect(screen.getByTestId('activity-section-intervals')).toBeTruthy();
  });

  vaultIt('holds the streams message under the Chart label, above Intervals', async () => {
    await renderSections({
      streamsDownloaded: false,
      intervalsData: intervalsActivityChartsSection,
      intervalsOutcome: 'loaded',
    });
    const order = idsInTab();
    expect(order.indexOf('activity-section-chart')).toBeLessThan(
      order.indexOf('streams-not-downloaded')
    );
    expect(order.indexOf('streams-not-downloaded')).toBeLessThan(
      order.indexOf('activity-section-intervals')
    );
  });

  vaultIt('holds the intervals still owed under the Intervals label', async () => {
    await renderSections({
      streams: streamsActivityChartsSection,
      intervalsOutcome: 'pending',
    });
    const order = idsInTab();
    expect(order.indexOf('activity-section-intervals')).toBeGreaterThan(
      order.indexOf('activity-plot')
    );
    expect(order.indexOf('intervals-not-downloaded')).toBeGreaterThan(
      order.indexOf('activity-section-intervals')
    );
  });

  vaultIt('draws no Zones label when there are no zones', async () => {
    await renderSections({
      streams: streamsActivityChartsSection,
      intervalsData: intervalsActivityChartsSection,
      intervalsOutcome: 'loaded',
    });
    expect(screen.queryByTestId('activity-section-zones')).toBeNull();
    expect(screen.queryByTestId('activity-zones-row')).toBeNull();
  });
});

vaultDescribe('ActivityChartsSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/ui', 5);
    useVariant('@/features/activity/components/ChartTypeSelector', 2);
    useVariant('@/features/activity/components/ActivityStreams', 4);
    useVariant('@/features/activity/components/HRZonesChart', 0);
    useVariant('@/features/activity/components/PowerZonesChart', 2);
    useVariant('@/features/activity/components/IntervalsTable', 0);
    useVariant('@/features/activity/components/stats', 1);
    useVariant('react-native-gesture-handler', 0);
    useVariant('@/shared/app/layoutSheet', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-screen-orientation', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  describe('intervalTableHeldOpen', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/ActivityStreams', 4);
      useVariant('@/features/activity/components/HRZonesChart', 0);
      useVariant('@/features/activity/components/IntervalsTable', 0);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('@/shared/ui', 5);
      useVariant('@/features/activity/components/ChartTypeSelector', 2);
      useVariant('@/features/activity/components/PowerZonesChart', 2);
      useVariant('@/shared/app/navigation', 0);
    });

    /**
     * Scenario: a row of the intervals table holds its interval on the map and the sheet lowers to
     * Peek, which mounts the card again when it is raised.
     *
     * Expected behaviour: the table is open so the marked row is in view, and it is open with nothing
     * held too, since the activity figures are shown open rather than behind a disclosure.
     */

    describe('the intervals table on a card mounted again', () => {
      beforeEach(() => useMapSheetHosts.setState({ hosts: {} }));

      it('opens on its own while a row holds an interval on the map', async () => {
        const key = openHost('activity', 'glaze-1');
        focusOnMap(key, 0, { kind: 'interval', id: '1', range: { start: 0, end: 2 } });
        await renderInSheet(key);
        expect(screen.queryByTestId('intervals-table')).not.toBeNull();
      });

      it('is open when nothing is held', async () => {
        const key = openHost('activity', 'glaze-1');
        await renderInSheet(key);
        expect(screen.queryByTestId('intervals-table')).not.toBeNull();
      });
    });
  });

  describe('activityChartsBelowFold', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/ActivityStreams', 0);
      useVariant('@/features/activity/components/HRZonesChart', 0);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('@/features/activity/components/stats', 3);
      useVariant('@/shared/ui', 6);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/shared/app/navigation', 0);
    });

    /**
     * Scenario: an activity opens on the Charts tab. Its first commit once carried
     * the whole tab, the stat cards and the device line far below the fold
     * included, into the frame of the opening tap.
     *
     * Expected behaviour: the chart at the top mounts with the screen. What sits
     * below it waits for the opening transition to settle, and then for a frame
     * after the tab's own first commit, so the two never share a frame.
     */

    beforeEach(() => {
      frames.length = 0;
      jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
      jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    it('mounts the top chart with the screen and holds the rest while the transition runs', async () => {
      await render(sectionActivityChartsSection(false));

      expect(screen.getByTestId('activity-streams')).toBeTruthy();
      expect(screen.getByTestId('activity-zones-row')).toBeTruthy();
      expectBelowFold(false);

      await flushFrame();
      await flushFrame();
      expectBelowFold(false);
    });

    it('mounts the rest a frame after the transition settles', async () => {
      const view = await render(sectionActivityChartsSection(false));

      await view.rerender(sectionActivityChartsSection(true));
      expectBelowFold(false);

      await flushFrame();
      expectBelowFold(true);
      expect(screen.getByTestId('activity-streams')).toBeTruthy();
    });

    it('keeps the rest out of the first commit when the transition settled before the tab mounted', async () => {
      await render(sectionActivityChartsSection(true));

      expect(screen.getByTestId('activity-streams')).toBeTruthy();
      expectBelowFold(false);

      await flushFrame();
      expectBelowFold(true);
    });

    it('keeps the rest mounted once shown', async () => {
      const view = await render(sectionActivityChartsSection(true));
      await flushFrame();

      await view.rerender(sectionActivityChartsSection(false));
      expectBelowFold(true);
    });
  });

  describe('activityChartsTrailing', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/ActivityStreams', 0);
      useVariant('@/features/activity/components/HRZonesChart', 1);
      useVariant('@/features/activity/components/IntervalsTable', 2);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('@/shared/ui', 7);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/shared/app/navigation', 0);
    });

    /**
     * Scenario: the activity's description is handed to the charts page as its trailing block.
     * Above the chart it took the page's first screenful, so the chart the page is named for sat
     * below the fold.
     *
     * Expected behaviour: the trailing block is drawn inside the charts scroll body after the chart
     * card, so it scrolls with the charts and the chart is what the page opens on.
     */

    it('draws the trailing block inside the charts scroll body, so it scrolls with the charts', async () => {
      const { getByTestId } = await renderSectionActivityChartsTrailing(
        <Text testID="trailing-block">Harbour loop</Text>
      );

      expect(
        within(getByTestId('activity-charts-scrollview')).getByTestId('trailing-block')
      ).toBeTruthy();
    });

    it('draws the trailing block after the sections', async () => {
      const { getByTestId } = await renderSectionActivityChartsTrailing(
        <Text testID="trailing-block">Harbour loop</Text>,
        intervalsActivityChartsSection
      );

      const order = idsInScrollBody(getByTestId('activity-charts-scrollview'));
      expect(order.indexOf('activity-interval-table')).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('trailing-block')).toBeGreaterThan(
        order.indexOf('activity-interval-table')
      );
    });
  });

  describe('activityChartsNoActionButtons', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/ActivityStreams', 5);
      useVariant('@/features/activity/components/HRZonesChart', 1);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('@/shared/ui', 6);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/PowerZonesChart', 1);
      useVariant('@/shared/app/navigation', 0);
    });

    /**
     * Scenario: the activity's charts tab used to end in a column of buttons: Export GPX, Export FIT
     * and Hide from heatmap.
     *
     * Expected behaviour: for an activity with a track and for one without, the tab draws none of
     * them. The export sheet and the heatmap choice live in the header menu.
     */

    beforeEach(() => {
      frames.length = 0;
      jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
      jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    it('draws no export or heatmap button for an activity with a track', async () => {
      await mountBelowFold(sectionActivityChartsNoActionButtons());

      expect(screen.queryByTestId('activity-export-gpx')).toBeNull();
      expect(screen.queryByTestId('activity-export-fit')).toBeNull();
      expect(screen.queryByTestId('activity-heatmap-toggle')).toBeNull();
      expect(screen.queryByText('activityDetail.hideFromHeatmap')).toBeNull();
      expect(screen.queryByText('export.gpx')).toBeNull();
    });
  });

  describe('activityZonesRow', () => {
    beforeAll(() => {
      useVariant('@/features/activity/components/ActivityStreams', 5);
      useVariant('@/features/activity/components/HRZonesChart', 0);
      useVariant('@/features/activity/components/IntervalsTable', 1);
      useVariant('@/features/activity/components/stats', 1);
      useVariant('@/shared/ui', 6);
      useVariant('@/features/activity/components/ChartTypeSelector', 0);
      useVariant('@/features/activity/components/PowerZonesChart', 0);
      useVariant('@/shared/app/navigation', 1);
    });

    /**
     * Scenario: an activity holds heart rate zones and power zones. The charts tab drew a card for
     * each, then the device line, provenance and the Garmin swap under the stats.
     *
     * Expected behaviour: the tab draws one Zones row that opens the zones card, and no zone chart.
     * An activity with no zones draws no row and keeps the device line where it was. The zones card
     * holds both charts and ends in the device line.
     */

    beforeEach(() => {
      frames.length = 0;
      mockNavigateTo.mockClear();
      jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
      jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    describe('the Zones row on the charts tab', () => {
      it('replaces both zone cards with one row that opens the zones card', async () => {
        await mountBelowFold(
          sectionActivityZonesRow({
            hr: hrZonesActivityZonesRow,
            power: powerZonesActivityChartsSection,
          })
        );

        expect(screen.queryByTestId('hr-zones-chart')).toBeNull();
        expect(screen.queryByTestId('power-zones-chart')).toBeNull();
        expect(screen.getAllByTestId('activity-zones-row')).toHaveLength(1);

        await fireEvent.press(screen.getByTestId('activity-zones-row'));
        expect(mockNavigateTo).toHaveBeenCalledWith('/activity/zones/ride-1');
      });

      it('draws a row for heart rate zones alone', async () => {
        await mountBelowFold(sectionActivityZonesRow({ hr: hrZonesActivityZonesRow }));
        expect(screen.getByTestId('activity-zones-row')).toBeTruthy();
      });

      it('draws no row for an activity with no zones, and keeps its device line', async () => {
        await mountBelowFold(sectionActivityZonesRow({}));

        expect(screen.queryByTestId('activity-zones-row')).toBeNull();
        expect(screen.getByTestId('device-attribution')).toBeTruthy();
      });

      it('moves the device line into the zones card when there is a row', async () => {
        await mountBelowFold(sectionActivityZonesRow({ hr: hrZonesActivityZonesRow }));
        expect(screen.queryByTestId('device-attribution')).toBeNull();
      });
    });

    describe('the zones card', () => {
      it('holds both charts and ends in the device line', async () => {
        await render(
          <ActivityZonesContent
            activity={activityActivityZonesRow}
            activityId="ride-1"
            hrZones={hrZonesActivityZonesRow}
            powerZones={powerZonesActivityChartsSection}
            maxHR={190}
            provenance={undefined}
          />
        );

        expect(screen.getByTestId('hr-zones-chart')).toBeTruthy();
        expect(screen.getByTestId('power-zones-chart')).toBeTruthy();
        expect(screen.getByTestId('device-attribution')).toBeTruthy();
      });

      it('leaves out the chart an activity has no zones for', async () => {
        await render(
          <ActivityZonesContent
            activity={activityActivityZonesRow}
            activityId="ride-1"
            hrZones={hrZonesActivityZonesRow}
            powerZones={undefined}
            provenance={undefined}
          />
        );

        expect(screen.getByTestId('hr-zones-chart')).toBeTruthy();
        expect(screen.queryByTestId('power-zones-chart')).toBeNull();
      });
    });
  });
});

describe('ActivityChartsSection.notificationClaim', () => {
  const claim = (facts: unknown, over: Partial<NotificationClaim> = {}): NotificationClaim => ({
    ts: 1_758_000_000,
    title: 'New record',
    body: 'A record on the Quarry Lap',
    rung: 'section_pr',
    path: 'webhook',
    placement: 'post',
    sportType: 'Run',
    sentence: 'A record on the Quarry Lap',
    settled: true,
    facts: JSON.stringify(facts),
    ...over,
  });

  it('shows nothing when the activity produced no notification', () => {
    render(<ActivityNotificationClaim claim={undefined} />);

    expect(screen.queryByTestId('activity-notification-claim')).toBeNull();
  });

  it('shows the entry and the lap times a section record was judged on', () => {
    render(
      <ActivityNotificationClaim claim={claim({ sections: [{ lapTime: 95, rivalTime: 101 }] })} />
    );

    expect(screen.getByText('activity.notificationClaim.title')).toBeTruthy();
    expect(screen.getByText('New record')).toBeTruthy();
    expect(screen.getByText('A record on the Quarry Lap')).toBeTruthy();
    expect(screen.getByText('activity.notificationClaim.section')).toBeTruthy();
  });

  it('shows the threshold step, and the unsettled note whatever the facts hold', () => {
    render(
      <ActivityNotificationClaim
        claim={claim(
          { milestone: { kind: 'ftp', beforeWatts: 250, afterWatts: 256 } },
          { settled: false }
        )}
      />
    );

    expect(screen.getByText('activity.notificationClaim.ftp')).toBeTruthy();
    expect(screen.getByText('activity.notificationClaim.unsettled')).toBeTruthy();
  });

  it('shows the entry when the facts do not parse', () => {
    render(<ActivityNotificationClaim claim={claim('not json')} />);

    expect(screen.getByText('New record')).toBeTruthy();
  });
});
