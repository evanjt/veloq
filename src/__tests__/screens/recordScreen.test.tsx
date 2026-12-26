import React from 'react';
import { Platform, ScrollView, StyleSheet } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  renderHook,
} from '@testing-library/react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import RecordScreen from '@/app/record';
import { initialiseI18n } from '@/i18n';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { replaceTo, returnTo } from '@/shared/app/navigation';
import { useSensorStore } from '@/features/sensors/store';
import {
  connectKnownSensors,
  holdSensors,
  holdsSensors,
  releaseSensors,
  requestBlePermissions,
} from '@/features/sensors/lib/sensorManager';
import { FfiWeekPlanKind, type FfiPlannedEvent, type FfiWeekPlanLine } from 'veloqrs';
import { plannedEvent } from '../__shared__/plannedEvent';
import RecordingScreen from '@/app/recording/[type]';
import { useCanRecord } from '@/features/recording/hooks/useCanRecord';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

let mockFontScale: number | null = null;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const actual = jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions');
  return {
    ...actual,
    __esModule: true,
    default: () => {
      const dims = actual.default();
      return mockFontScale === null ? dims : { ...dims, fontScale: mockFontScale };
    },
  };
});

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => {
      const actual = jest.requireActual('@tanstack/react-query');
      const queryClient = new actual.QueryClient();
      return { ...actual, useQueryClient: () => queryClient };
    },
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ invalidateQueries: jest.fn() }),
    }),
  ])
);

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
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSetting: (key: string) => (key === '__library_id' ? 'lib-9' : undefined),
        getPlannedEvents: () => mockEvents,
        getWeekPlan: () => mockLines,
        getNearbyPlaces: () => [],
        getRecordScreenData: () => undefined,
        getLiveFocusState: () => mockStrengthFocus,
        syncCalendarEvents: jest.fn(),
        subscribe: (event: string, listener: Listener) => {
          (mockListeners[event] ??= []).push(listener);
          return () => {
            mockListeners[event] = mockListeners[event].filter((l) => l !== listener);
          };
        },
      }),
    }),
    () => ({ isEngineReady: () => true, getEngine: () => null }),
  ])
);

jest.mock('@/features/sensors/lib/sensorManager', () =>
  require('../__shared__/moduleVariants').variants('@/features/sensors/lib/sensorManager', [
    () => ({
      ...jest.requireActual('@/features/sensors/lib/sensorManager'),
      requestBlePermissions: jest.fn(async () => 'granted'),
      connectKnownSensors: jest.fn(async () => undefined),
      connectSensorForSession: jest.fn(async () => undefined),
      dropSensorForSession: jest.fn(async () => undefined),
      disconnectSensor: jest.fn(async () => undefined),
      holdSensors: jest.fn(),
      holdsSensors: jest.fn(() => true),
      releaseSensors: jest.fn(),
    }),
    () => jest.requireActual('@/features/sensors/lib/sensorManager'),
  ])
);

jest.mock('expo-notifications', () =>
  require('../__shared__/moduleVariants').variants('expo-notifications', [
    () => ({
      ...jest.requireActual('expo-notifications'),
      getPermissionsAsync: jest.fn(async () => ({ status: 'undetermined', canAskAgain: true })),
      requestPermissionsAsync: jest.fn(async () => ({ status: 'granted', canAskAgain: true })),
    }),
    () => jest.requireActual('expo-notifications'),
  ])
);

jest.mock('@/features/recording/lib/liveActivity/bridge', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/lib/liveActivity/bridge', [
    () => ({
      ...jest.requireActual('@/features/recording/lib/liveActivity/bridge'),
      isLiveActivityAvailable: jest.fn(() => true),
      isLiveActivitySupported: jest.fn(() => true),
    }),
    () => jest.requireActual('@/features/recording/lib/liveActivity/bridge'),
  ])
);

jest.mock('expo-location', () =>
  require('../__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
      requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
      getCurrentPositionAsync: jest.fn(() => new Promise(() => {})),
      watchPositionAsync: jest.fn(() => new Promise(() => {})),
    }),
    () => jest.requireActual('expo-location'),
  ])
);

jest.mock('@/shared/app/sheetRequest', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/sheetRequest', [
    () => ({
      useSheetOpener: () => (route: string, input: unknown) =>
        new Promise((resolve) => {
          mockOpenedSheets.push({ route, input, settle: resolve });
        }),
    }),
    () => jest.requireActual('@/shared/app/sheetRequest'),
  ])
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: {
        Screen: ({ options }: { options?: { headerRight?: () => React.ReactNode } }) =>
          options?.headerRight?.() ?? null,
      },
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: { Screen: () => null },
      useLocalSearchParams: () => ({ type: 'Ride' }),
    }),
  ])
);

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  useScreenSafeAreaEdges: () => ['top', 'bottom', 'left', 'right'],
}));

jest.mock('@/shared/app/navigation', () => ({
  navigateTo: jest.fn(),
  replaceTo: jest.fn(),
  returnTo: jest.fn(),
}));

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        RecordingMap: jest.requireMock('@/features/recording/components/RecordingMap').RecordingMap,
        useRecordingPreferences: jest.requireActual(
          '@/features/recording/stores/RecordingPreferencesStore'
        ).useRecordingPreferences,
        RecordingGate: () => null,
        useCanRecord: () => ({ canRecord: true, reason: 'ok' }),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
        promptInterruptedRecording: jest.fn(async () => undefined),
        sessionReturnRoute: jest.requireActual('@/features/recording/lib/sessionReturnRoute')
          .sessionReturnRoute,
        useUploadPermissionStore: (selector: (state: object) => unknown) =>
          selector({ recordingWithoutScope: false, continueWithoutScope: jest.fn() }),
      }),
    () =>
      require('../__shared__/recordingBarrelStub').withRecordingOverrides({
        ...jest.requireActual('@/features/recording/lib/armCountdown'),
        RecordingMap: jest.requireMock('@/features/recording/components/RecordingMap').RecordingMap,
        useRecordingPreferences: jest.requireActual(
          '@/features/recording/stores/RecordingPreferencesStore'
        ).useRecordingPreferences,
        WorkoutGuide: jest.requireActual('@/features/recording/components/WorkoutGuide')
          .WorkoutGuide,
        RecordingCloseButton: jest.requireActual(
          '@/features/recording/components/RecordingCloseButton'
        ).RecordingCloseButton,
        RecordingGate: (props: object) => {
          mockGate(props);
          return null;
        },
        useAlwaysLocationPrompt: () => undefined,
        useCanRecord: () => mockCanRecord(),
        usePermissionUpgrade: () => ({
          upgradePermissions: jest.fn(),
          isUpgrading: false,
          error: null,
        }),
        promptInterruptedRecording: jest.fn(async () => undefined),
        sessionReturnRoute: jest.requireActual('@/features/recording/lib/sessionReturnRoute')
          .sessionReturnRoute,
        useUploadPermissionStore: (selector: (state: object) => unknown) =>
          selector({ recordingWithoutScope: false, continueWithoutScope: jest.fn() }),
      }),
  ])
);

// The picker imports its gate and its permission read from their own modules rather than through
// the barrel, so the gating suite stands them in there too.
jest.mock('@/features/recording/hooks/useCanRecord', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/hooks/useCanRecord', [
    () => jest.requireActual('@/features/recording/hooks/useCanRecord'),
    () => ({ useCanRecord: () => mockCanRecord() }),
  ])
);

jest.mock('@/features/recording/components/RecordingGate', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/RecordingGate',
    [
      () => jest.requireActual('@/features/recording/components/RecordingGate'),
      () => ({
        RecordingGate: (props: object) => {
          mockGate(props);
          return null;
        },
      }),
    ]
  )
);

jest.mock('@/features/recording/components/RecordingMap', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/components/RecordingMap', [
    () => ({
      RecordingMap: () => {
        const { Text: MockText } = require('react-native');
        return <MockText testID="recording-map">map</MockText>;
      },
    }),
    () => ({ RecordingMap: () => null }),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/useAthlete',
    [
      () => jest.requireActual('@/shared/app/useAthlete'),
      () => ({ useAthlete: () => ({ data: null }) }),
    ],
    1
  )
);

jest.mock('@/features/recording/hooks/useLocationPermission', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/useLocationPermission',
    [
      () => jest.requireActual('@/features/recording/hooks/useLocationPermission'),
      () => ({
        useLocationPermission: () => ({ hasPermission: true, requestPermission: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/components/DataFieldGrid', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/DataFieldGrid',
    [
      () => jest.requireActual('@/features/recording/components/DataFieldGrid'),
      () => ({ DataFieldGrid: () => null }),
    ],
    1
  )
);

jest.mock('@/features/recording/components/ControlBar', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/components/ControlBar',
    [
      () => jest.requireActual('@/features/recording/components/ControlBar'),
      () => ({ ControlBar: () => null }),
    ],
    1
  )
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: (...a: unknown[]) => mockGetSetting(...a),
        setSetting: jest.fn(async () => {}),
        removeSetting: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

type Listener = (payload?: unknown) => void;

const mockListeners: Record<string, Listener[]> = {};

let mockEvents: FfiPlannedEvent[] = [];
let mockLines: FfiWeekPlanLine[] = [];

const mockOpenedSheets: { route: string; input: unknown; settle: (result: unknown) => void }[] = [];

const planned = plannedEvent({
  id: 77,
  day: '2026-01-02',
  name: 'Threshold 3 x 4 min',
  sport: 'Run',
  movingTime: 2400,
});

const askRequested = () => (Notifications.requestPermissionsAsync as jest.Mock).mock.calls.length;

const initialisePreferences = useRecordingPreferences.getState().initialise;

function notificationsAre(response: { status: string; canAskAgain: boolean }) {
  (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue(response);
  (Notifications.requestPermissionsAsync as jest.Mock).mockResolvedValue(response);
}

const mockGetSetting = jest.fn();

let mockStrengthFocus: object | null = null;

const mockCanRecord = jest.fn();

const mockGate = jest.fn();

afterAll(settleVariants);

describe('recordEntryScreen', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/sensors/lib/sensorManager', 0);
    useVariant('expo-notifications', 0);
    useVariant('@/features/recording/lib/liveActivity/bridge', 0);
    useVariant('expo-location', 0);
    useVariant('@/shared/app/sheetRequest', 0);
    useVariant('expo-router', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/recording/hooks/useCanRecord', 0);
    useVariant('@/features/recording/components/RecordingGate', 0);
    useVariant('@/features/recording/components/RecordingMap', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/recording/hooks/useLocationPermission', 0);
    useVariant('@/features/recording/components/DataFieldGrid', 0);
    useVariant('@/features/recording/components/ControlBar', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: the record button lands on the entry screen, and a tap there has to
   * read as a response before the clock appears. The tap used to start the ride
   * on arrival with nothing between, and raised the notification prompt over the
   * screen it opened.
   *
   * Expected behaviour: Start replaces the entry screen with the armed recording screen and does
   * nothing else, the chips choose the sport it starts, and today's planned
   * workouts follow the engine's calendar announcement. The notification dialog
   * is raised at most once ever, and while notifications or the lock-screen card
   * are off one line says the ride's controls stay inside the app.
   */

  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue({
      status: 'undetermined',
      canAskAgain: true,
    });
    (Notifications.requestPermissionsAsync as jest.Mock).mockResolvedValue({
      status: 'granted',
      canAskAgain: true,
    });
    mockOpenedSheets.length = 0;
    for (const key of Object.keys(mockListeners)) delete mockListeners[key];
    mockEvents = [];
    mockLines = [];
    useRecordingStore.getState().reset();
    useRecordingPreferences.setState({
      isLoaded: true,
      recentActivityTypes: [],
      notificationsAsked: false,
      initialise: initialisePreferences,
    } as never);
    useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true, authMethod: 'apiKey' });
    useSensorStore.setState({
      knownSensors: [],
      connections: {},
      activeSources: {},
      suppliedKinds: {},
      isLoaded: true,
    });
  });

  describe('a session already in the store', () => {
    afterEach(() => {
      mockStrengthFocus = null;
    });

    it('opens the live strength workout rather than offering a new recording', async () => {
      mockStrengthFocus = { startedAt: 1_800_000_000 };
      await render(<RecordScreen />);
      expect(returnTo).toHaveBeenCalledWith('/recording/WeightTraining');
    });

    it('is returned to for a files library, which has a library id and no athlete', async () => {
      useAuthStore.setState({ athleteId: null, isAuthenticated: true, authMethod: 'files' });
      useRecordingStore.getState().startRecording('Ride', 'gps');
      expect(useRecordingStore.getState().athleteId).toBe('lib-9');
      await render(<RecordScreen />);
      expect(returnTo).toHaveBeenCalledWith('/recording/Ride');
    });
  });

  describe('a Start tap is answered at once', () => {
    const platform = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'android';
    });
    afterEach(() => {
      Platform.OS = platform;
    });

    it('asks for notifications on arrival once location is answered, never on the tap', async () => {
      let answerLocation!: (answer: { status: string }) => void;
      (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({
        status: 'undetermined',
      });
      (Location.requestForegroundPermissionsAsync as jest.Mock).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerLocation = resolve;
          })
      );
      await render(<RecordScreen />);

      await waitFor(() => expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalled());
      expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

      await act(async () => {
        answerLocation({ status: 'granted' });
      });
      expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);

      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride?from=entry');
      expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    });

    it('navigates to the armed recording screen and does nothing else', async () => {
      await render(<RecordScreen />);
      const asksBefore = askRequested();

      await fireEvent.press(screen.getByTestId('record-start'));

      expect(replaceTo).toHaveBeenCalledTimes(1);
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride?from=entry');
      expect(askRequested()).toBe(asksBefore);
      expect(useRecordingStore.getState().status).toBe('idle');
    });

    it('starts the sport the athlete last recorded, and says so on the button', async () => {
      useRecordingPreferences.setState({ recentActivityTypes: ['Run', 'Ride'] });
      await render(<RecordScreen />);

      expect(screen.getByTestId('record-start')).toHaveTextContent(/Run/);
      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Run?from=entry');
    });

    vaultIt(
      'holds the default sport from the first recorded read, so a sync never moves Start',
      async () => {
        const entry = await render(<RecordScreen />);
        expect(entry.getByTestId('record-start')).toHaveTextContent(/Ride/);

        await act(async () => {
          useRecordingPreferences.setState({ recentActivityTypes: ['Run'] });
        });
        expect(entry.getByTestId('record-start')).toHaveTextContent(/Run/);

        await act(async () => {
          useRecordingPreferences.setState({ recentActivityTypes: ['Swim', 'Run'] });
        });
        expect(entry.getByTestId('record-start')).toHaveTextContent(/Run/);
      }
    );

    it('a sport chosen from More joins the chips and is the one Start starts', async () => {
      const entry = await render(<RecordScreen />);

      void fireEvent.press(entry.getByTestId('record-sport-more'));
      mockOpenedSheets.at(-1)!.settle({ kind: 'selected', value: 'GravelRide' });
      await act(async () => {});

      expect(entry.getByTestId('record-type-GravelRide')).toBeTruthy();
      await fireEvent.press(entry.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/GravelRide?from=entry');
    });

    it('scrolls the chip row back to its start after a pick, so the pick is in view', async () => {
      const entry = await render(<RecordScreen />);
      const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {});

      void fireEvent.press(entry.getByTestId('record-sport-more'));
      mockOpenedSheets.at(-1)!.settle({ kind: 'selected', value: 'Yoga' });
      await act(async () => {});

      expect(scrollTo).toHaveBeenCalledWith({ x: 0, animated: false });
      scrollTo.mockRestore();
    });
  });

  describe('notifications on Android, which carry the ride outside the app', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    const platform = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'android';
    });
    afterEach(() => {
      Platform.OS = platform;
    });

    it('never stands between the athlete and Start', async () => {
      notificationsAre({ status: 'denied', canAskAgain: false });
      await render(<RecordScreen />);
      await screen.findByTestId('record-outside-app-notice');

      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride?from=entry');
    });
  });

  describe("the athlete's own lines", () => {
    const weekLine = (patch: Partial<FfiWeekPlanLine>): FfiWeekPlanLine =>
      ({
        id: 'line-1',
        week: '2026-01-05',
        day: null,
        sport: 'Run',
        text: 'Easy run',
        kind: FfiWeekPlanKind.Session,
        position: 0,
        createdAt: 0,
        updatedAt: 0,
        ...patch,
      }) as FfiWeekPlanLine;

    it('starts a line with its key and no paired event', async () => {
      mockLines = [weekLine({})];
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-line-start-line-1'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Run?from=entry&lineId=line-1');
    });

    it('lists a source workout beside a line, each starting by its own key', async () => {
      mockEvents = [planned];
      mockLines = [weekLine({})];
      await render(<RecordScreen />);

      expect(screen.getByTestId('record-event-77')).toBeTruthy();
      expect(screen.getByTestId('record-line-line-1')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('record-event-start-77'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Run?from=entry&pairedEventId=77');
    });

    it('does not offer a line already recorded from', async () => {
      mockLines = [weekLine({ recordedActivityId: 'i1' })];
      await render(<RecordScreen />);

      expect(screen.queryByTestId('record-line-line-1')).toBeNull();
    });
  });

  describe("today's planned workout", () => {
    it('follows a planned workout on the armed route with its event', async () => {
      mockEvents = [planned];
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-event-start-77'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Run?from=entry&pairedEventId=77');
    });

    vaultIt('starts the sport tapped in the plan family, with the plan attached', async () => {
      useRecordingPreferences.setState({ recentActivityTypes: ['Ride', 'Treadmill'] });
      mockEvents = [planned];
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-type-Treadmill'));
      await fireEvent.press(screen.getByTestId('record-event-start-77'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Treadmill?from=entry&pairedEventId=77');
    });

    vaultIt('names the sport it starts in the spoken label of Start with plan', async () => {
      useRecordingPreferences.setState({ recentActivityTypes: ['Ride', 'Treadmill'] });
      mockEvents = [planned];
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-type-Treadmill'));
      expect(screen.getByTestId('record-event-start-77').props.accessibilityLabel).toContain(
        'Treadmill'
      );
    });

    it('puts Start with plan under the title at large text', async () => {
      mockFontScale = 2;
      mockEvents = [planned];
      try {
        await render(<RecordScreen />);
        const row = screen.getByTestId('record-event-77');

        expect(StyleSheet.flatten(row.props.style)?.flexDirection).not.toBe('row');
      } finally {
        mockFontScale = null;
      }
    });

    it('keeps Start with plan beside the title at the default size', async () => {
      mockEvents = [planned];
      await render(<RecordScreen />);

      expect(
        StyleSheet.flatten(screen.getByTestId('record-event-77').props.style)?.flexDirection
      ).toBe('row');
    });

    it('starts nothing when the row itself is pressed', async () => {
      mockEvents = [planned];
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-event-77'));
      expect(replaceTo).not.toHaveBeenCalled();
    });

    it('draws the step bar with one block per entry of the event bar', async () => {
      mockEvents = [
        plannedEvent({
          id: 77,
          day: '2026-01-02',
          name: 'Threshold 3 x 4 min',
          sport: 'Run',
          movingTime: 2400,
          bar: [
            { seconds: 600, rest: false, zone: 2 },
            { seconds: 240, rest: false, zone: 4 },
            { seconds: 120, rest: true },
          ],
        }),
      ];
      await render(<RecordScreen />);

      const bar = within(screen.getByTestId('record-event-77')).getByTestId('workout-step-bar');
      expect(bar.children).toHaveLength(3);
    });

    it('drops the stored workout when a source is removed and the engine stops offering it', async () => {
      mockEvents = [planned];
      await render(<RecordScreen />);
      expect(screen.getByTestId('record-event-77')).toBeTruthy();

      mockEvents = [];
      await act(() => {
        for (const listener of mockListeners.settings ?? []) listener();
      });

      expect(screen.queryByTestId('record-event-77')).toBeNull();
    });
  });

  /** Whether the first test id renders before the second in the screen's tree. */

  describe('the paired sensors and the fix before Start', () => {
    const STRAP = { id: 'strap-1', name: 'Chest strap', kinds: ['heartRate' as const] };

    it('connects nothing when the screen is left while Bluetooth access is being asked', async () => {
      let answer!: (access: string) => void;
      (requestBlePermissions as jest.Mock).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          })
      );
      (holdsSensors as jest.Mock).mockReturnValueOnce(false);
      useSensorStore.setState({ knownSensors: [STRAP] });
      const entry = await render(<RecordScreen />);
      await waitFor(() => expect(requestBlePermissions).toHaveBeenCalled());

      await entry.unmount();
      await act(async () => {
        answer('granted');
      });

      expect(holdsSensors).toHaveBeenCalledWith('entry');
      expect(connectKnownSensors).not.toHaveBeenCalled();
    });

    it('lets go of the sensors when the screen is left', async () => {
      useSensorStore.setState({ knownSensors: [STRAP] });
      const entry = await render(<RecordScreen />);
      await waitFor(() => expect(holdSensors).toHaveBeenCalledWith('entry'));

      await entry.unmount();

      expect(releaseSensors).toHaveBeenCalledWith('entry');
    });
  });
});

describe('recordingPermissionHydration', () => {
  beforeAll(() => {
    useVariant('@tanstack/react-query', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/sensors/lib/sensorManager', 1);
    useVariant('expo-notifications', 1);
    useVariant('@/features/recording/lib/liveActivity/bridge', 1);
    useVariant('expo-location', 1);
    useVariant('@/shared/app/sheetRequest', 1);
    useVariant('expo-router', 1);
    useVariant('@/features/recording', 1);
    useVariant('@/features/recording/hooks/useCanRecord', 0);
    useVariant('@/features/recording/components/RecordingGate', 0);
    useVariant('@/features/recording/components/RecordingMap', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/recording/hooks/useLocationPermission', 1);
    useVariant('@/features/recording/components/DataFieldGrid', 1);
    useVariant('@/features/recording/components/ControlBar', 1);
    useVariant('@/shared/storage', 1);
  });

  /**
   * Scenario: a widget, tile, shortcut or Siri phrase cold-starts the app straight
   * into the recording screen, on a launch where the upload-permission store has
   * not finished loading. `hasWritePermission` is still null, and null used to
   * read as "no write scope".
   *
   * Expected behaviour: "not yet known" and "known to be missing" are different
   * answers. The recording screen waits for the store rather than gating on an
   * answer that has not arrived, and it does not start the ride while it waits
   * either. The picker keeps today's behaviour, where gating on an unknown answer
   * costs an athlete who is still choosing a sport nothing.
   */

  // The screens take the answer from the feature barrel, so it is set here, and
  // the hook itself is driven through its own path in the blocks above.

  beforeEach(() => {
    jest.clearAllMocks();
    useUploadPermissionStore.setState({
      hasWritePermission: null,
      isLoaded: false,
      needsUpgrade: false,
      bannerDismissed: false,
      grantedScopes: null,
    });
  });

  describe('an answer that has not arrived is not an answer of no', () => {
    it('says checking while the store is still loading', async () => {
      useAuthStore.setState({ authMethod: 'oauth' });
      const { result } = await renderHook(() => useCanRecord());
      expect(result.current).toEqual({ canRecord: false, reason: 'checking' });
    });

    it('says no permission once the store has loaded and there is none', async () => {
      useAuthStore.setState({ authMethod: 'oauth' });
      useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: false });
      const { result } = await renderHook(() => useCanRecord());
      expect(result.current).toEqual({ canRecord: false, reason: 'no_permission' });
    });

    it('records once the store has loaded and there is', async () => {
      useAuthStore.setState({ authMethod: 'oauth' });
      useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: true });
      const { result } = await renderHook(() => useCanRecord());
      expect(result.current).toEqual({ canRecord: true, reason: 'ok' });
    });

    it('does not wait for a store that cannot answer for this account', async () => {
      for (const authMethod of ['apiKey', 'demo'] as const) {
        useAuthStore.setState({ authMethod });
        const { result } = await renderHook(() => useCanRecord());
        expect(result.current).toEqual({ canRecord: true, reason: 'ok' });
      }
    });

    it('still says not signed in first, whatever the store is doing', async () => {
      useAuthStore.setState({ authMethod: null });
      const { result } = await renderHook(() => useCanRecord());
      expect(result.current.reason).toBe('not_signed_in');
    });

    it('does not answer early on a scope that arrived before the store loaded', async () => {
      // setFromOAuthScope is how a fresh sign-in answers, and it answers for good.
      useAuthStore.setState({ authMethod: 'oauth' });
      useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ,ACTIVITY:WRITE');
      const { result } = await renderHook(() => useCanRecord());
      expect(result.current).toEqual({ canRecord: true, reason: 'ok' });
    });
  });

  describe('the store says when it has an answer', () => {
    it('is loaded even when the read throws, or the screen waits forever', async () => {
      mockGetSetting.mockRejectedValue(new Error('no'));
      await useUploadPermissionStore.getState().initialise();
      expect(useUploadPermissionStore.getState().isLoaded).toBe(true);
    });
  });

  describe('the screens act on the difference', () => {
    const CHECKING = { canRecord: false, reason: 'checking' as const };

    beforeAll(() => {
      useVariant('@/features/recording/hooks/useCanRecord', 1);
      useVariant('@/features/recording/components/RecordingGate', 1);
    });

    afterAll(() => {
      useVariant('@/features/recording/hooks/useCanRecord', 0);
      useVariant('@/features/recording/components/RecordingGate', 0);
    });

    beforeEach(() => {
      useRecordingStore.getState().reset();
      mockCanRecord.mockReturnValue(CHECKING);
    });

    afterEach(() => {
      useRecordingStore.getState().reset();
    });

    it('the recording screen waits rather than gating, and starts nothing while it waits', async () => {
      await render(<RecordingScreen />);

      expect(screen.getByTestId('recording-checking')).toBeTruthy();
      expect(screen.getByTestId('recording-close')).toBeTruthy();
      expect(mockGate).not.toHaveBeenCalled();
      expect(useRecordingStore.getState().status).toBe('idle');
    });

    it('the recording screen starts the ride once the answer is yes', async () => {
      mockCanRecord.mockReturnValue({ canRecord: true, reason: 'ok' });
      await render(<RecordingScreen />);

      expect(screen.queryByTestId('recording-checking')).toBeNull();
      expect(useRecordingStore.getState().status).not.toBe('idle');
    });
  });
});
