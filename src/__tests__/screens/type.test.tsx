import React, { type ReactNode } from 'react';
import { Dimensions, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen, renderHook, waitFor } from '@testing-library/react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import RecordingScreen from '@/app/recording/[type]';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { spacing } from '@/theme';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { TILE_COLUMNS, TILE_ROW_MIN } from '@/features/recording/lib/recordingColumnLayout';
import { ConnectedDataFieldGrid } from '@/features/recording/components/ConnectedDataFieldGrid';
import type { ReactTestInstance } from 'react-test-renderer';
import { answerSheet } from '../__shared__/answerSheet';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { navigateTo, replaceTo } from '@/shared/app/navigation';
import {
  FfiAbsoluteUnits,
  FfiPlanLineKind,
  FfiTargetMetric,
  type FfiPlanLine,
  type FfiPlannedEvent,
} from 'veloqrs';
import { plannedEvent } from '../__shared__/plannedEvent';
import { ENTRY_SCREEN_ENTRY, QUICKSTART_ENTRY } from '@/features/recording/lib/armCountdown';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { renderRouter } from 'expo-router/testing-library';
import { router, Stack } from 'expo-router';
import ReviewScreen from '@/app/recording/review';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { testRoute } from '../__shared__/testRoute';

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/recordingOwnerStandIn').recordingOwnerStandIn()
);

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => {
      const actual = jest.requireActual('@tanstack/react-query');
      const queryClient = new actual.QueryClient();
      return { ...actual, useQueryClient: () => queryClient };
    },
    () => jest.requireActual('@tanstack/react-query'),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => ({ useAthlete: () => ({ data: null }) }),
    () => jest.requireActual('@/shared/app/useAthlete'),
  ])
);

jest.mock('@/features/recording/hooks/useRecordingScreenColors', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/useRecordingScreenColors',
    [
      () => {
        const actual = jest.requireActual('@/features/recording/hooks/useRecordingScreenColors');
        return {
          ...actual,
          useRecordingScreenColors: () => {
            return actual.useRecordingScreenColors();
          },
        };
      },
      () => jest.requireActual('@/features/recording/hooks/useRecordingScreenColors'),
      () => {
        const actual = jest.requireActual('@/features/recording/hooks/useRecordingScreenColors');
        return {
          ...actual,
          useRecordingScreenColors: () => {
            mockScreenColorsRender();
            return actual.useRecordingScreenColors();
          },
        };
      },
    ]
  )
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: { Screen: () => null },
      useLocalSearchParams: () => mockParams,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: { Screen: () => null },
      router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
      useLocalSearchParams: () => mockParamsRecordingPickerSheets,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: { Screen: () => null },
      useLocalSearchParams: () => mockParamsRecordingRouteScopeWarningStart,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: { Screen: () => null },
      useLocalSearchParams: () => ({ type: mockSport }),
    }),
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: {
        Screen: ({ options }: { options: Record<string, unknown> }) => {
          mockStackScreen(options);
          return null;
        },
      },
      router: { replace: jest.fn(), back: jest.fn() },
      useLocalSearchParams: () => mockParams,
      useSegments: () => ['recording', '[type]'],
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
      useAthlete: () => ({ data: undefined }),
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ getPlannedEvents: () => mockEvents, subscribe: () => () => {} }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ getPlannedEvents: () => [], subscribe: () => () => {} }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getPlannedEvents: () => mockEventsRecordingRoutePlannedRun,
        subscribe: () => () => {},
      }),
    }),
    () => ({ isEngineReady: () => true, getEngine: () => null }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }),
    () => ({
      navigateTo: jest.fn(),
      replaceTo: jest.fn(),
      goBack: jest.requireActual('@/shared/app/navigation').goBack,
    }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => ({
      withScreenBoundary: <P extends object>(Screen: React.ComponentType<P>) => Screen,
    }),
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('../__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: '/mock/docs/',
      getInfoAsync: jest.fn(async () => ({ exists: false })),
      moveAsync: jest.fn(async () => undefined),
      writeAsStringAsync: jest.fn(async () => undefined),
      readAsStringAsync: jest.fn(async () => ''),
      deleteAsync: jest.fn(async () => undefined),
    }),
    () => require('../__shared__/setupStandIns').fileSystemLegacyStandIn(),
  ])
);

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        useAlwaysLocationPrompt: () => undefined,
        useCanRecord: () => ({ canRecord: true, reason: 'ok' }),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
      }),
    () => {
      const { Pressable } = require('react-native');
      return require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        RecordingGate: ({ onContinue }: { onContinue: () => void }) => (
          <Pressable testID="scope-continue" onPress={onContinue} />
        ),
        useAlwaysLocationPrompt: () => undefined,
        useCanRecord: () => ({ canRecord: false, reason: 'no_permission' }),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
      });
    },
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        useAlwaysLocationPrompt: () => undefined,
        useCanRecord: () => ({ canRecord: true, reason: 'ok' }),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
        StrengthRecorder: () => {
          const { View } = require('react-native');
          return <View testID="strength-recorder" />;
        },
        ManualEntry: () => {
          const { View } = require('react-native');
          return <View testID="manual-entry" />;
        },
      }),
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        useAlwaysLocationPrompt: () => undefined,
        useCanRecord: () => ({ canRecord: true, reason: 'ok' }),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
        useUploadPermissionStore: (selector: (state: object) => unknown) =>
          selector({ recordingWithoutScope: false, continueWithoutScope: jest.fn() }),
        useReviewSave: () => ({
          isUploading: mockUploading,
          isProcessing: mockUploading,
          leaving: false,
          saveError: null,
          handleSave: jest.fn(),
          handleDiscard: jest.fn(),
          clearSaveError: jest.fn(),
        }),
      }),
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        useAlwaysLocationPrompt: () => undefined,
        useCanRecord: () => ({ canRecord: true, reason: 'ok' }),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
        useUploadPermissionStore: (selector: (state: object) => unknown) =>
          selector({ recordingWithoutScope: false, continueWithoutScope: jest.fn() }),
      }),
  ])
);

jest.mock('@/features/recording/components/RecordingMap', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/components/RecordingMap', [
    () => ({
      RecordingMap: () => {
        const { View } = require('react-native');
        return <View testID="recording-map" />;
      },
    }),
    () => ({
      RecordingMap: ({ onOpenRoutePicker }: { onOpenRoutePicker: () => void }) => {
        mockOpenRoutePicker = onOpenRoutePicker;
        return null;
      },
    }),
    () => ({
      RecordingMap: () => null,
    }),
    () => jest.requireActual('@/features/recording/components/RecordingMap'),
    () => ({ RecordingMap: () => null }),
  ])
);

jest.mock('@/features/recording/hooks/useLocationPermission', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/useLocationPermission',
    [
      () => ({
        useLocationPermission: () => ({ hasPermission: true, requestPermission: jest.fn() }),
      }),
      () => jest.requireActual('@/features/recording/hooks/useLocationPermission'),
    ]
  )
);

jest.mock('@/features/recording/components/UnlockTrack', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/components/UnlockTrack', [
    () => ({
      UnlockTrack: ({ onUnlock }: { onUnlock: () => void }) => {
        const { Pressable } = require('react-native');
        return <Pressable testID="unlock" onPress={onUnlock} />;
      },
    }),
    () => jest.requireActual('@/features/recording/components/UnlockTrack'),
  ])
);

jest.mock('@/features/recording/components/DataFieldGrid', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/DataFieldGrid',
    [
      () => ({
        DataFieldGrid: () => null,
      }),
      () => jest.requireActual('@/features/recording/components/DataFieldGrid'),
    ]
  )
);

jest.mock('@/features/recording/components/ConnectedDataFieldGrid', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/ConnectedDataFieldGrid',
    [
      () => jest.requireActual('@/features/recording/components/ConnectedDataFieldGrid'),
      () => ({
        ConnectedDataFieldGrid: ({
          fields,
          onLongPressField,
        }: {
          fields: string[];
          onLongPressField?: (index: number) => void;
        }) => {
          const { Pressable, Text } = require('react-native');
          return fields.map((field, index) => (
            <Pressable
              key={index}
              testID={`slot-${index}`}
              onLongPress={() => onLongPressField?.(index)}
            >
              <Text testID={`slot-text-${index}`}>{field}</Text>
            </Pressable>
          ));
        },
      }),
      () => ({
        ConnectedDataFieldGrid: () => null,
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('../__shared__/veloqrsStub').withOverrides(),
      () =>
        require('../__shared__/veloqrsStub').withOverrides(
          require('../__shared__/veloqrsStub').namespacesOver(() =>
            require('@/shared/native/engine').getEngine()
          )
        ),
    ],
    1
  )
);

jest.mock('@/features/recording/components/ControlBar', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/ControlBar',
    [
      () => jest.requireActual('@/features/recording/components/ControlBar'),
      () => ({
        ControlBar: () => null,
      }),
    ],
    1
  )
);

jest.mock('expo-router/react-navigation', () =>
  require('../__shared__/moduleVariants').variants('expo-router/react-navigation', [
    () => require('../__shared__/setupStandIns').reactNavigationStandIn(),
    () => jest.requireActual('expo-router/react-navigation'),
  ])
);

jest.mock('@expo/vector-icons', () =>
  require('../__shared__/moduleVariants').variants(
    '@expo/vector-icons',
    [
      () => require('../__shared__/setupStandIns').vectorIconsStandIn(),
      () => ({ MaterialCommunityIcons: () => null }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [() => jest.requireActual('react-i18next'), () => require('../__shared__/i18nMock').keysOnly()],
    1
  )
);

jest.mock('@/features/recording/components/ReviewMapHero', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/ReviewMapHero',
    [
      () => jest.requireActual('@/features/recording/components/ReviewMapHero'),
      () => ({ ReviewMapHero: () => null }),
    ],
    1
  )
);

jest.mock('@/features/recording/hooks/useGpsSessionEffect', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/useGpsSessionEffect',
    [
      () => jest.requireActual('@/features/recording/hooks/useGpsSessionEffect'),
      () => ({
        useGpsSessionEffect: () => undefined,
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/lib/plannedWorkout', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/plannedWorkout',
    [
      () => jest.requireActual('@/features/recording/lib/plannedWorkout'),
      () => ({
        readPlannedWorkout: (eventId: number) =>
          eventId === 7
            ? { name: 'Circuit', lines: [{ kind: 'work', text: 'Squats', durationSeconds: 60 }] }
            : null,
      }),
    ],
    1
  )
);

let mockParams: Record<string, string | undefined> = {};

const mockEvents: never[] = [];

function withInset(bottom: number) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <SafeAreaInsetsContext.Provider value={{ top: 0, left: 0, right: 0, bottom }}>
        {children}
      </SafeAreaInsetsContext.Provider>
    );
  };
}

function bottomPaddingAround(testID: string): number {
  let node = screen.getByTestId(testID).parent;
  while (node) {
    const padding = StyleSheet.flatten(node.props.style)?.paddingBottom;
    if (typeof padding === 'number') return padding;
    node = node.parent;
  }
  throw new Error(`nothing around ${testID} pads its bottom`);
}

async function unlock() {
  await act(async () => fireEvent.press(screen.getByTestId('unlock')));
}

function isInside(node: ReactTestInstance, ancestor: ReactTestInstance): boolean {
  for (let at: ReactTestInstance | null = node.parent; at; at = at.parent) {
    if (at === ancestor) return true;
  }
  return false;
}

async function layOut(testID: string, height: number) {
  await act(async () =>
    fireEvent(screen.getByTestId(testID), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height } },
    })
  );
}

const mockPush = jest.fn();

let mockOpenRoutePicker: () => void = () => {};

const mockParamsRecordingPickerSheets: Record<string, string | undefined> = { type: 'Ride' };

let view: Awaited<ReturnType<typeof render>>;

const fieldTexts = () => [0, 1, 2, 3].map((i) => view.getByTestId(`slot-text-${i}`).props.children);

async function resolveSheet(value: unknown) {
  mockParamsRecordingPickerSheets.request = mockPush.mock.calls.at(-1)[0].params.request;
  const sheet = await renderHook(() => useSheetRequest() as { resolve: (value: unknown) => void });
  await act(() => sheet.result.current.resolve(value));
  await sheet.unmount();
}

async function renderUnlocked() {
  view = await render(<RecordingScreen />);
  await fireEvent.press(view.getByTestId('unlock'));
}

let mockEventsRecordingRoutePlannedRun: FfiPlannedEvent[] = [];

const mockScreenColorsRender = jest.fn();

const TODAY = new Date();

const event = (lines: FfiPlanLine[]) =>
  plannedEvent({
    id: 7,
    name: 'Kilometre repeats',
    sport: 'Run',
    day: TODAY.toISOString().slice(0, 10),
    lines,
  });

const plannedRun: FfiPlanLine[] = [
  {
    kind: FfiPlanLineKind.Work,
    text: 'Warm up',
    durationSeconds: 120,
    targets: [
      {
        metric: FfiTargetMetric.HeartRate,
        low: 70,
        high: 80,
        units: '%lthr',
        absolute: { low: 119, high: 136, units: FfiAbsoluteUnits.Bpm },
      },
    ],
  },
  {
    kind: FfiPlanLineKind.Work,
    text: 'Kilometre',
    durationSeconds: 300,
    distanceMetres: 1000,
    targets: [{ metric: FfiTargetMetric.Pace, low: 95, high: 95, units: '%pace' }],
  },
];

let mockParamsRecordingRouteScopeWarningStart: Record<string, string | undefined> = {
  type: 'Ride',
};

let starts = 0;

let unsubscribe: () => void;

let mockSport = 'WeightTraining';

let mockUploading = false;

let app: Awaited<ReturnType<typeof renderRouter>>;

async function renderRecordingStack(path: string) {
  app = await renderRouter(
    {
      _layout: () => <Stack />,
      index: () => <Text>feed</Text>,
      'recording/[type]': () => <RecordingScreen />,
      'recording/review': () => <ReviewScreen />,
    },
    { initialUrl: '/' }
  );
  await act(() => router.push(testRoute(path)));
  expect(app.getPathname()).toBe(path);
}

const mockStackScreen = jest.fn();

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RecordingScreen />
    </QueryClientProvider>
  );
}

function lastOptions(): Record<string, unknown> {
  expect(mockStackScreen).toHaveBeenCalled();
  return mockStackScreen.mock.calls[mockStackScreen.mock.calls.length - 1][0];
}

/** What the navigator holds: each screen's options merge over the ones set before it. */
function mergedOptions(): Record<string, unknown> {
  expect(mockStackScreen).toHaveBeenCalled();
  return Object.assign({}, ...mockStackScreen.mock.calls.map(([options]) => options));
}

const BACK_GLYPHS = ['arrow-left', 'chevron-left', 'arrow-back'];

function drawsNoBackGlyph() {
  for (const name of BACK_GLYPHS) {
    expect(screen.UNSAFE_queryAllByProps({ name })).toHaveLength(0);
  }
}

// Read through the module on each access: the `veloqrs` variant in force is the one a `describe` chose.
const strength = new Proxy({} as Record<string, jest.Mock>, {
  get: (_target, name: string) =>
    (jest.requireMock('veloqrs') as { strength: Record<string, jest.Mock> }).strength[name],
});

afterAll(settleVariants);

describe('type', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/recording/hooks/useRecordingScreenColors', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/recording/components/RecordingMap', 0);
    useVariant('@/features/recording/hooks/useLocationPermission', 0);
    useVariant('@/features/recording/components/UnlockTrack', 0);
    useVariant('@/features/recording/components/DataFieldGrid', 0);
    useVariant('@/features/recording/components/ConnectedDataFieldGrid', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/recording/components/ControlBar', 1);
    useVariant('expo-router/react-navigation', 0);
    useVariant('@expo/vector-icons', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/recording/components/ReviewMapHero', 0);
    useVariant('@/features/recording/hooks/useGpsSessionEffect', 0);
    useVariant('@/features/recording/lib/plannedWorkout', 0);
  });

  describe('recordingControlsBottomEdge', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/hooks/useRecordingScreenColors', 0);
      useVariant('expo-router', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/withScreenBoundary', 0);
      useVariant('expo-file-system/legacy', 0);
      useVariant('@/features/recording', 0);
      useVariant('@/features/recording/components/RecordingMap', 0);
      useVariant('@/features/recording/hooks/useLocationPermission', 0);
      useVariant('@/features/recording/components/UnlockTrack', 0);
      useVariant('@/features/recording/components/DataFieldGrid', 0);
      useVariant('@/features/recording/components/ConnectedDataFieldGrid', 0);
      useVariant('veloqrs', 0);
      useVariant('@/features/recording/components/ControlBar', 0);
    });

    /**
     * Scenario: a live recording on a phone that reports no bottom inset, such as a home-button iPhone
     * or Android with its navigation bar hidden, and on one with a gesture bar.
     *
     * Expected behaviour: Pause, Stop and Lap, and the unlock track while locked, keep a margin from
     * the screen edge with no inset, and clear the inset exactly once when there is one.
     *
     * Scenario: the same screen in a split-screen pane or at a large text size, where the column is
     * taller than the window.
     *
     * Expected behaviour: the controls and the unlock track sit outside the region that gives way, so
     * the map shrinks and then the region scrolls while they stay on screen.
     */

    // A render error surfaces as itself rather than as the boundary's fallback.

    /** The bottom padding of the view holding the given control, walking up to the first that has one. */

    beforeEach(() => {
      jest.useFakeTimers();
      useRecordingStore.getState().reset();
      useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
      mockParams = { type: 'Ride' };
    });

    afterEach(() => {
      useRecordingStore.getState().reset();
      jest.useRealTimers();
    });

    vaultIt(
      'keeps the controls a margin from the edge on a phone with no bottom inset',
      async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });
        await unlock();

        expect(bottomPaddingAround('control-pause')).toBeGreaterThanOrEqual(spacing.md);
      }
    );

    vaultIt(
      'keeps the unlock track a margin from the edge on a phone with no bottom inset',
      async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });

        expect(
          StyleSheet.flatten(screen.getByTestId('recording-unlock-slot').props.style).paddingBottom
        ).toBeGreaterThanOrEqual(spacing.md);
      }
    );

    vaultIt('clears a gesture bar once', async () => {
      await render(<RecordingScreen />, { wrapper: withInset(48) });
      expect(
        StyleSheet.flatten(screen.getByTestId('recording-unlock-slot').props.style).paddingBottom
      ).toBe(48);
      await unlock();

      expect(bottomPaddingAround('control-pause')).toBe(48);
    });

    describe('in a window shorter than the column', () => {
      it('keeps the unlock track out of the region that gives way', async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });

        const region = screen.getByTestId('recording-column-region');
        expect(isInside(screen.getByTestId('recording-unlock-slot'), region)).toBe(false);
        expect(isInside(screen.getByTestId('recording-timer'), region)).toBe(true);
      });

      it('keeps Stop, Lap and Pause out of the region that gives way', async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });
        await unlock();

        const region = screen.getByTestId('recording-column-region');
        for (const control of ['control-stop', 'control-lap', 'control-pause']) {
          expect(isInside(screen.getByTestId(control), region)).toBe(false);
        }
      });

      // A split-screen pane at the default text size, where the tiles lay out in full columns.
      vaultIt('gives the map what is left of a half-screen pane, without scrolling', async () => {
        const realGet = Dimensions.get.bind(Dimensions);
        const atScale = { ...realGet('window'), fontScale: 1 };
        const window = jest
          .spyOn(Dimensions, 'get')
          .mockImplementation((dim) => (dim === 'window' ? atScale : realGet(dim)));
        try {
          await render(<RecordingScreen />, { wrapper: withInset(0) });
          await unlock();
          await layOut('recording-column-head', 125);
          await layOut('recording-column-region', 310);

          // The tile block is its rows at their least height, never a measure of the tiles.
          const { fields } = screen.UNSAFE_getByType(ConnectedDataFieldGrid).props;
          const rows = Math.ceil(fields.length / TILE_COLUMNS);
          const region = screen.getByTestId('recording-column-region');
          expect(region.props.scrollEnabled).toBe(false);
          expect(
            StyleSheet.flatten(screen.getByTestId('recording-map-slot').props.style).height
          ).toBe(310 - 125 - rows * TILE_ROW_MIN);
        } finally {
          window.mockRestore();
        }
      });

      it('scrolls the region with the map at zero, still mounted, once the tiles alone overflow it', async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });
        await unlock();
        await layOut('recording-column-head', 125);
        await layOut('recording-column-tiles', 167);
        await layOut('recording-column-region', 180);

        expect(screen.getByTestId('recording-column-region').props.scrollEnabled).toBe(true);
        expect(
          StyleSheet.flatten(screen.getByTestId('recording-map-slot').props.style).height
        ).toBe(0);
        expect(screen.getByTestId('recording-map')).toBeTruthy();
      });

      vaultIt('holds the region still while locked, as the lock holds the map', async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });
        await layOut('recording-column-head', 125);
        await layOut('recording-column-tiles', 167);
        await layOut('recording-column-region', 180);

        expect(screen.getByTestId('recording-column-region').props.scrollEnabled).toBe(false);
      });

      vaultIt('caps the timer at the dense text scale', async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });

        expect(screen.getByTestId('recording-timer').props.maxFontSizeMultiplier).toBe(
          DENSE_TEXT_SCALE
        );
      });
    });

    describe('before the first fix', () => {
      beforeEach(() => {
        useRecordingLiveStore.getState().reset();
      });

      async function laidOutColumn() {
        await layOut('recording-column-head', 99);
        await layOut('recording-column-region', 691);
      }

      vaultIt('covers the map with the waiting strip at the collapsed height', async () => {
        await render(<RecordingScreen />, { wrapper: withInset(0) });
        await laidOutColumn();

        expect(screen.getByTestId('recording-map-waiting')).toBeTruthy();
        expect(
          StyleSheet.flatten(screen.getByTestId('recording-map-slot').props.style).height
        ).toBe(96);
      });

      // The 272 is the map's height with the tiles in the large-text column count.
      vaultIt('returns the map to its own height once the first fix lands', async () => {
        const realGet = Dimensions.get.bind(Dimensions);
        const atScale = { ...realGet('window'), fontScale: 2 };
        const window = jest
          .spyOn(Dimensions, 'get')
          .mockImplementation((dim) => (dim === 'window' ? atScale : realGet(dim)));
        try {
          await render(<RecordingScreen />, { wrapper: withInset(0) });
          await laidOutColumn();

          await act(async () =>
            useRecordingLiveStore.getState().setFix({ latitude: 46.948, longitude: 7.447 }, 5)
          );

          expect(screen.queryByTestId('recording-map-waiting')).toBeNull();
          expect(
            StyleSheet.flatten(screen.getByTestId('recording-map-slot').props.style).height
          ).toBe(272);
        } finally {
          window.mockRestore();
        }
      });
    });
  });

  describe('recordingPickerSheets', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/features/recording/hooks/useRecordingScreenColors', 1);
      useVariant('expo-router', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/navigation', 1);
      useVariant('@/shared/ui/withScreenBoundary', 0);
      useVariant('expo-file-system/legacy', 1);
      useVariant('@/features/recording', 0);
      useVariant('@/features/recording/components/RecordingMap', 1);
      useVariant('@/features/recording/hooks/useLocationPermission', 0);
      useVariant('@/features/recording/components/UnlockTrack', 0);
      useVariant('@/features/recording/components/DataFieldGrid', 1);
      useVariant('@/features/recording/components/ConnectedDataFieldGrid', 1);
      useVariant('veloqrs', 0);
      useVariant('@/features/recording/components/ControlBar', 0);
    });

    /**
     * Scenario: the recorder opens the data field picker for a long-pressed tile and the route
     * overlay picker for the live map, and applies each answer.
     *
     * Expected behaviour: a chosen field lands in the slot that was pressed and leaves the others
     * alone, a field already shown elsewhere swaps places, a dismissed sheet changes nothing, a
     * chosen route becomes the map overlay, "No route" clears it and a dismissed sheet keeps it.
     */

    /** Answers the pushed request with `value`, null included, as the route does for "No route". */

    beforeEach(() => {
      mockPush.mockClear();
      useRecordingLiveStore.getState().reset();
      useRecordingStore.getState().reset();
      useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
      useRecordingPreferences
        .getState()
        .setDataFields('gps', ['speed', 'distance', 'heartrate', 'power']);
    });

    describe('data field picker sheet', () => {
      vaultIt('puts the chosen field in the pressed slot and leaves the others', async () => {
        await renderUnlocked();
        void fireEvent(view.getByTestId('slot-2'), 'longPress');
        expect(mockPush.mock.calls.at(-1)[0].pathname).toBe('sheets/field-picker');
        await answerSheet(mockPush, mockParamsRecordingPickerSheets, 'cadence');
        await waitFor(() =>
          expect(fieldTexts()).toEqual(['speed', 'distance', 'cadence', 'power'])
        );
      });

      it('swaps places with a field already shown in another slot', async () => {
        await renderUnlocked();
        void fireEvent(view.getByTestId('slot-2'), 'longPress');
        await answerSheet(mockPush, mockParamsRecordingPickerSheets, 'speed');
        await waitFor(() =>
          expect(fieldTexts()).toEqual(['heartrate', 'distance', 'speed', 'power'])
        );
      });

      vaultIt('changes nothing when the sheet is dismissed', async () => {
        await renderUnlocked();
        void fireEvent(view.getByTestId('slot-2'), 'longPress');
        await answerSheet(mockPush, mockParamsRecordingPickerSheets, null);
        await act(async () => {});
        expect(fieldTexts()).toEqual(['speed', 'distance', 'heartrate', 'power']);
      });
    });

    describe('route overlay picker sheet', () => {
      const lastRead = () => useRecordingLiveStore.getState().routeChoice?.routeId ?? null;

      vaultIt(
        'opens with the sport and the current overlay, and applies the chosen route',
        async () => {
          await renderUnlocked();
          expect(lastRead()).toBeNull();
          await act(() => {
            mockOpenRoutePicker();
          });
          expect(mockPush.mock.calls.at(-1)[0].pathname).toBe('sheets/route-overlay');
          await answerSheet(mockPush, mockParamsRecordingPickerSheets, 'group-7');
          await waitFor(() => expect(lastRead()).toBe('group-7'));
        }
      );

      vaultIt('clears the overlay when "No route" is chosen', async () => {
        await renderUnlocked();
        await act(() => {
          mockOpenRoutePicker();
        });
        await answerSheet(mockPush, mockParamsRecordingPickerSheets, 'group-7');
        await waitFor(() => expect(lastRead()).toBe('group-7'));
        await act(() => {
          mockOpenRoutePicker();
        });
        await resolveSheet(null);
        await act(async () => {});
        await waitFor(() => expect(lastRead()).toBeNull());
      });

      vaultIt('keeps the overlay when the sheet is dismissed', async () => {
        await renderUnlocked();
        await act(() => {
          mockOpenRoutePicker();
        });
        await answerSheet(mockPush, mockParamsRecordingPickerSheets, 'group-7');
        await waitFor(() => expect(lastRead()).toBe('group-7'));
        await act(() => {
          mockOpenRoutePicker();
        });
        await answerSheet(mockPush, mockParamsRecordingPickerSheets, null);
        await act(async () => {});
        expect(lastRead()).toBe('group-7');
      });
    });
  });

  describe('recordingRoutePlannedRun', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/hooks/useRecordingScreenColors', 2);
      useVariant('expo-router', 0);
      useVariant('@/shared/native/engine', 2);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/withScreenBoundary', 0);
      useVariant('expo-file-system/legacy', 0);
      useVariant('@/features/recording', 0);
      useVariant('@/features/recording/components/RecordingMap', 0);
      useVariant('@/features/recording/hooks/useLocationPermission', 0);
      useVariant('@/features/recording/components/UnlockTrack', 0);
      useVariant('@/features/recording/components/DataFieldGrid', 0);
      useVariant('@/features/recording/components/ConnectedDataFieldGrid', 0);
      useVariant('veloqrs', 1);
      useVariant('@/features/recording/components/ControlBar', 0);
    });

    /**
     * Scenario: the athlete taps today's planned run, which opens the recording
     * route paired to it.
     *
     * Expected behaviour: the screen shows the current step and its target over
     * the ordered list, keeps the recording controls, freezes the countdown while
     * paused, keeps recording after the last step, and Stop reaches the paired
     * review. A plan with nothing to follow leaves an ordinary recording.
     */

    // A render error surfaces as itself rather than as the boundary's fallback.

    beforeEach(() => {
      jest.useFakeTimers();
      mockScreenColorsRender.mockClear();
      useRecordingStore.getState().reset();
      useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
      (navigateTo as jest.Mock).mockClear();
      (replaceTo as jest.Mock).mockClear();
    });

    vaultIt(
      'advances the timer without rendering the recording screen on each clock tick',
      async () => {
        mockEventsRecordingRoutePlannedRun = [];
        mockParams = { type: 'Ride' };
        await render(<RecordingScreen />);

        expect(useRecordingStore.getState().status).toBe('recording');
        expect(screen.getByTestId('recording-timer')).toHaveTextContent('0:00');
        // The mount's own async reads land once; the count starts after them, so
        // what it measures is the clock.
        await act(async () => {});
        const rootRenders = mockScreenColorsRender.mock.calls.length;

        await act(() => jest.advanceTimersByTime(5000));

        expect(screen.getByTestId('recording-timer')).toHaveTextContent('0:05');
        expect(mockScreenColorsRender.mock.calls.length).toBe(rootRenders);
      }
    );

    afterEach(() => {
      useRecordingStore.getState().reset();
      jest.useRealTimers();
    });

    it('follows the planned run beside the map and controls, and Stop reaches the paired review', async () => {
      mockEventsRecordingRoutePlannedRun = [event(plannedRun)];
      mockParams = { type: 'Run', pairedEventId: '7' };
      await render(<RecordingScreen />);

      expect(useRecordingStore.getState().status).toBe('recording');
      expect(screen.getByTestId('workout-current-step')).toHaveTextContent('Warm up');
      expect(screen.getByTestId('workout-current-target')).toHaveTextContent(
        '70–80% LTHR (119–136 bpm)'
      );
      expect(screen.queryByTestId('workout-step-list')).toBeNull();
      expect(screen.getByTestId('recording-map')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('unlock'));
      expect(screen.getByTestId('control-stop')).toBeTruthy();

      // A calendar refresh that changes the event does not move the plan in hand.
      mockEventsRecordingRoutePlannedRun = [
        event([
          { kind: FfiPlanLineKind.Work, text: 'Something else', durationSeconds: 60, targets: [] },
        ]),
      ];

      await act(() => jest.advanceTimersByTime(30_000));
      expect(screen.getByTestId('workout-countdown')).toHaveTextContent('1:30');

      await fireEvent.press(screen.getByTestId('control-pause'));
      await act(() => jest.advanceTimersByTime(60_000));
      expect(screen.getByTestId('workout-countdown')).toHaveTextContent('1:30');
      await fireEvent.press(screen.getByTestId('control-resume'));

      await fireEvent.press(screen.getByTestId('workout-next'));
      expect(screen.getByTestId('workout-current-step')).toHaveTextContent('Kilometre');
      expect(screen.getByTestId('workout-current-target')).toHaveTextContent('95% pace');

      await fireEvent.press(screen.getByTestId('workout-next'));
      expect(screen.getByTestId('workout-complete')).toBeTruthy();
      expect(useRecordingStore.getState().status).toBe('recording');

      await act(async () => {
        await fireEvent.press(screen.getByTestId('control-stop'));
      });
      expect(useRecordingStore.getState().status).toBe('stopped');
      expect(useRecordingStore.getState().pairedEventId).toBe(7);
      expect(navigateTo).toHaveBeenCalledWith('/recording/review');
    });

    it('records an ordinary run when the planned event has nothing to follow', async () => {
      for (const events of [[event([])], []]) {
        mockEventsRecordingRoutePlannedRun = events;
        mockParams = { type: 'Run', pairedEventId: '7' };
        const view = await render(<RecordingScreen />);
        expect(useRecordingStore.getState().status).toBe('recording');
        expect(useRecordingStore.getState().pairedEventId).toBe(7);
        expect(screen.queryByTestId('workout-guide')).toBeNull();
        await fireEvent.press(screen.getByTestId('unlock'));
        expect(screen.getByTestId('control-stop')).toBeTruthy();
        await view.unmount();
        useRecordingStore.getState().reset();
      }
    });

    it('sends a link naming an unknown sport to the picker and starts nothing', async () => {
      for (const type of ['Bogus', 'constructor', 'toString']) {
        mockEventsRecordingRoutePlannedRun = [];
        mockParams = { type };
        const view = await render(<RecordingScreen />);
        expect(replaceTo).toHaveBeenCalledWith('/record');
        expect(useRecordingStore.getState().status).toBe('idle');
        expect(screen.queryByTestId('recording-map')).toBeNull();
        await view.unmount();
        (replaceTo as jest.Mock).mockClear();
      }
    });

    it('records an unpaired run when the planned event id is not a positive whole number', async () => {
      for (const pairedEventId of ['abc', '0', '-7', '7.5']) {
        mockEventsRecordingRoutePlannedRun = [event(plannedRun)];
        mockParams = { type: 'Run', pairedEventId };
        const view = await render(<RecordingScreen />);
        expect(useRecordingStore.getState().status).toBe('recording');
        expect(useRecordingStore.getState().pairedEventId).toBeNull();
        expect(screen.queryByTestId('workout-guide')).toBeNull();
        await view.unmount();
        useRecordingStore.getState().reset();
      }
    });
  });

  describe('recordingRouteScopeWarningStart', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/hooks/useRecordingScreenColors', 1);
      useVariant('expo-router', 2);
      useVariant('@/shared/native/engine', 3);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/withScreenBoundary', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('@/features/recording', 1);
      useVariant('@/features/recording/components/RecordingMap', 2);
      useVariant('@/features/recording/hooks/useLocationPermission', 0);
      useVariant('@/features/recording/components/UnlockTrack', 1);
      useVariant('@/features/recording/components/DataFieldGrid', 0);
      useVariant('@/features/recording/components/ConnectedDataFieldGrid', 0);
      useVariant('veloqrs', 0);
      useVariant('@/features/recording/components/ControlBar', 1);
    });

    /**
     * Scenario: an athlete whose upload scope is missing reaches the recording
     * route, sees the scope warning and continues past it.
     *
     * Expected behaviour: the route itself honours the continue. From the picker
     * the ride starts once, and from a one-tap surface the screen stays idle until
     * Start is pressed.
     */

    beforeEach(() => {
      jest.useFakeTimers();
      useRecordingStore.getState().reset();
      useUploadPermissionStore.setState({ recordingWithoutScope: false });
      useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
      starts = 0;
      unsubscribe = useRecordingStore.subscribe((state, previous) => {
        if (state.startTime !== null && state.startTime !== previous.startTime) starts += 1;
      });
    });

    afterEach(() => {
      unsubscribe();
      useRecordingStore.getState().reset();
      useUploadPermissionStore.setState({ recordingWithoutScope: false });
      jest.useRealTimers();
    });

    it('starts the ride once from the picker after the athlete continues past the warning', async () => {
      mockParamsRecordingRouteScopeWarningStart = { type: 'Ride' };
      await render(<RecordingScreen />);
      expect(useRecordingStore.getState().status).toBe('idle');

      await fireEvent.press(screen.getByTestId('scope-continue'));

      expect(useRecordingStore.getState().status).toBe('recording');
      await act(() => jest.advanceTimersByTime(10_000));
      expect(starts).toBe(1);
    });

    it('leaves a one-tap start idle after the warning, however long the screen stays open', async () => {
      mockParamsRecordingRouteScopeWarningStart = { type: 'Ride', from: QUICKSTART_ENTRY };
      await render(<RecordingScreen />);

      await fireEvent.press(screen.getByTestId('scope-continue'));

      await act(() => jest.advanceTimersByTime(10_000));
      expect(useRecordingStore.getState().status).toBe('idle');
      expect(starts).toBe(0);
    });

    it('starts once from the entry screen Start after the athlete continues past the warning', async () => {
      mockParamsRecordingRouteScopeWarningStart = { type: 'Ride', from: ENTRY_SCREEN_ENTRY };
      await render(<RecordingScreen />);

      await fireEvent.press(screen.getByTestId('scope-continue'));

      expect(useRecordingStore.getState().status).toBe('recording');
      await act(() => jest.advanceTimersByTime(10_000));
      expect(starts).toBe(1);
    });

    vaultIt('starts nothing while the warning is still up', async () => {
      mockParamsRecordingRouteScopeWarningStart = { type: 'Ride', from: QUICKSTART_ENTRY };
      await render(<RecordingScreen />);
      await act(() => jest.advanceTimersByTime(10_000));

      expect(screen.getByTestId('scope-continue')).toBeTruthy();
      expect(useRecordingStore.getState().status).toBe('idle');
      expect(starts).toBe(0);
    });

    describe('a one-tap arrival with nothing to continue past', () => {
      beforeAll(() => {
        useVariant('@/features/recording', 0);
        useVariant('@/features/recording/components/ControlBar', 0);
      });

      /**
       * Scenario: a one-tap system entry opens the recording screen idle, with nothing recording.
       * Expected behaviour: the screen opens unlocked on its Start button, so no slide stands in
       * front of it, and the first press of Start begins the ride and locks the screen.
       */

      it('opens unlocked on Start, and the first Start locks the screen', async () => {
        mockParamsRecordingRouteScopeWarningStart = { type: 'Ride', from: QUICKSTART_ENTRY };
        await render(<RecordingScreen />);

        expect(screen.queryByTestId('recording-unlock-slot')).toBeNull();

        await fireEvent.press(screen.getByTestId('control-start'));

        expect(useRecordingStore.getState().status).toBe('recording');
        expect(starts).toBe(1);
        expect(screen.getByTestId('recording-unlock-slot')).toBeTruthy();
      });
    });
  });

  describe('recordingWeightTrainingEntry', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/hooks/useRecordingScreenColors', 1);
      useVariant('expo-router', 3);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/navigation', 0);
      useVariant('@/shared/ui/withScreenBoundary', 0);
      useVariant('expo-file-system/legacy', 1);
      useVariant('@/features/recording', 2);
      useVariant('@/features/recording/components/RecordingMap', 3);
      useVariant('@/features/recording/hooks/useLocationPermission', 1);
      useVariant('@/features/recording/components/UnlockTrack', 1);
      useVariant('@/features/recording/components/DataFieldGrid', 1);
      useVariant('@/features/recording/components/ConnectedDataFieldGrid', 0);
      useVariant('veloqrs', 1);
      useVariant('@/features/recording/components/ControlBar', 0);
    });

    /**
     * Scenario: the athlete starts a Weight Training recording with no experimental feature
     * switched on.
     *
     * Expected behaviour: the strength recorder opens, not the manual duration form. Every other
     * manual sport, such as Yoga, still opens the manual entry form.
     */

    beforeEach(() => {
      mockSport = 'WeightTraining';
      useRecordingStore.getState().reset();
      useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
      useDebugStore.setState({ experimentalFeatures: {} });
    });

    afterEach(() => useRecordingStore.getState().reset());

    it('opens the strength recorder for Weight Training with every experimental switch off', async () => {
      await render(<RecordingScreen />);

      expect(screen.getByTestId('strength-recorder')).toBeTruthy();
      expect(screen.queryByTestId('manual-entry')).toBeNull();
    });

    it('opens the manual entry form for Yoga, the sport the entry flows use', async () => {
      mockSport = 'Yoga';
      await render(<RecordingScreen />);

      expect(screen.getByTestId('manual-entry')).toBeTruthy();
      expect(screen.queryByTestId('strength-recorder')).toBeNull();
    });
  });
});

describe('recordingSystemBack', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/recording/hooks/useRecordingScreenColors', 1);
    useVariant('expo-router', 4);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/native/engine', 3);
    useVariant('@/shared/app/navigation', 2);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/features/recording', 3);
    useVariant('@/features/recording/components/RecordingMap', 4);
    useVariant('@/features/recording/hooks/useLocationPermission', 0);
    useVariant('@/features/recording/components/UnlockTrack', 1);
    useVariant('@/features/recording/components/DataFieldGrid', 1);
    useVariant('@/features/recording/components/ConnectedDataFieldGrid', 2);
    useVariant('veloqrs', 0);
    useVariant('@/features/recording/components/ControlBar', 0);
    useVariant('expo-router/react-navigation', 1);
    useVariant('@expo/vector-icons', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/ReviewMapHero', 1);
    useVariant('@/features/recording/hooks/useGpsSessionEffect', 1);
    useVariant('@/features/recording/lib/plannedWorkout', 0);
  });

  /**
   * Scenario: Android's back key and edge gesture reach the stack as a go-back action, which the
   * screen-level swipe setting does not govern. The live screen locks itself when a ride starts,
   * and the review hides its own back control while an upload is in flight.
   *
   * Expected behaviour: a go-back on the locked live screen mid-ride leaves the screen mounted with
   * the unlock track showing, and a go-back on the review mid-upload leaves the review mounted.
   */

  beforeEach(() => {
    mockUploading = false;
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'athlete-a' });
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.setState({ athleteId: 'athlete-a' });
  });

  afterEach(() => {
    useRecordingStore.getState().reset();
  });

  describe('the locked live screen', () => {
    // The first render in a file pays the one-time transform of the navigator and screen graph:
    // about 28 s on an empty Jest cache under load, about 2 s once warm, so this test carries its
    // own budget rather than the suite default.
    it('stays mounted on back mid-ride', async () => {
      await renderRecordingStack('/recording/Ride');
      expect(screen.getByTestId('recording-unlock-slot')).toBeTruthy();

      await act(() => router.back());

      expect(app.getPathname()).toBe('/recording/Ride');
      expect(screen.getByTestId('recording-unlock-slot')).toBeTruthy();
      expect(useRecordingStore.getState().status).toBe('recording');
    }, 120_000);

    it('stays mounted on back while paused', async () => {
      await act(() => useRecordingStore.getState().pauseRecording());
      await renderRecordingStack('/recording/Ride');

      await act(() => router.back());
      await act(() => router.back());

      expect(app.getPathname()).toBe('/recording/Ride');
      expect(useRecordingStore.getState().status).toBe('paused');
    });
  });

  describe('the review', () => {
    beforeEach(() => {
      useRecordingStore.getState().stopRecording();
    });

    it('stays mounted on back while the upload is in flight', async () => {
      mockUploading = true;
      await renderRecordingStack('/recording/review');

      await act(() => router.back());

      expect(app.getPathname()).toBe('/recording/review');
    });

    it('goes back once nothing is processing', async () => {
      await renderRecordingStack('/recording/review');

      await act(() => router.back());

      expect(app.getPathname()).toBe('/');
    });
  });
});

vaultDescribe('recordingEntryHeader', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/recording/hooks/useRecordingScreenColors', 1);
    useVariant('expo-router', 5);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/native/engine', 3);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/features/recording', 4);
    useVariant('@/features/recording/components/RecordingMap', 2);
    useVariant('@/features/recording/hooks/useLocationPermission', 0);
    useVariant('@/features/recording/components/UnlockTrack', 1);
    useVariant('@/features/recording/components/DataFieldGrid', 0);
    useVariant('@/features/recording/components/ConnectedDataFieldGrid', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/recording/components/ControlBar', 0);
    useVariant('expo-router/react-navigation', 0);
    useVariant('@expo/vector-icons', 0);
    useVariant('react-i18next', 1);
    useVariant('@/features/recording/components/ReviewMapHero', 0);
    useVariant('@/features/recording/hooks/useGpsSessionEffect', 0);
    useVariant('@/features/recording/lib/plannedWorkout', 1);
  });

  /**
   * Scenario: the recording route doubles as the manual form, the strength form and the planned
   * strength follow, and swipe-back is off on it, so whatever draws back is the only way off.
   *
   * Expected behaviour: each form takes the platform's header, titled with the sport, and draws no
   * back arrow of its own. The live recorder takes no header.
   */

  // Weight Training opens the strength recorder by default, which reads the athlete for its
  // calorie estimate.

  // The strength recorder opens on the engine's start read: nothing done before, nothing saved.

  beforeEach(() => {
    jest.clearAllMocks();
    strength.getStrengthStartData.mockReturnValue({
      live: false,
      groups: [],
      workouts: [],
      removed: [],
    });
    useRecordingStore.getState().reset();
    useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
  });

  afterEach(() => {
    useRecordingStore.getState().reset();
  });

  it.each([
    ['the manual form', { type: 'Yoga' }, 'activityTypes.Yoga', 'manual-entry-duration'],
    ['the strength form', { type: 'WeightTraining' }, 'activityTypes.WeightTraining', null],
    [
      'the planned strength follow',
      { type: 'WeightTraining', pairedEventId: '7' },
      'activityTypes.WeightTraining',
      null,
    ],
  ])('gives %s the native header titled with the sport', async (_label, params, title, testID) => {
    mockParams = params;
    await renderScreen();

    if (testID) expect(screen.getByTestId(testID)).toBeTruthy();
    const header = mergedOptions() as {
      headerShown?: boolean;
      title?: string;
      headerTitle?: string;
      headerRight?: () => unknown;
    };
    expect(header.headerShown).toBe(true);
    expect(header.headerTitle ?? header.title).toBe(title);
    expect(header.headerRight?.() ?? null).toBeNull();
    drawsNoBackGlyph();
  });

  it('gives the live recorder no header', async () => {
    mockParams = { type: 'Ride' };
    await renderScreen();

    expect(screen.getByTestId('recording-unlock-slot')).toBeTruthy();
    expect(lastOptions()).toMatchObject({ headerShown: false });
  });
});
