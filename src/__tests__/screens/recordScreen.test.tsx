import React from 'react';
import { AppState, Linking, Platform, StyleSheet, type ViewStyle } from 'react-native';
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
import { SafeAreaInsetsContext, SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import RecordScreen from '@/app/record';
import { initialiseI18n } from '@/i18n';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { isLiveActivitySupported } from '@/features/recording/lib/liveActivity/bridge';
import { useAuthStore } from '@/shared/app/AuthStore';
import { navigateTo, replaceTo } from '@/shared/app/navigation';
import { useSensorStore } from '@/features/sensors/store';
import {
  connectKnownSensors,
  connectSensorForSession,
  dropSensorForSession,
  holdSensors,
  holdsSensors,
  releaseSensors,
  requestBlePermissions,
} from '@/features/sensors/lib/sensorManager';
import { FfiPlannedCategory, type FfiPlannedEvent } from 'veloqrs';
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

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));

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

const mockOpenedSheets: { route: string; input: unknown; settle: (result: unknown) => void }[] = [];

const planned = plannedEvent({
  id: 77,
  day: '2026-01-02',
  name: 'Threshold 3 x 4 min',
  sport: 'Run',
  movingTime: 2400,
});

const note = plannedEvent({
  id: 78,
  day: '2026-01-02',
  category: FfiPlannedCategory.Note,
  name: 'Bike in for a service',
  sport: 'Ride',
});

const askRequested = () => (Notifications.requestPermissionsAsync as jest.Mock).mock.calls.length;

const initialisePreferences = useRecordingPreferences.getState().initialise;

function notificationsAre(response: { status: string; canAskAgain: boolean }) {
  (Notifications.getPermissionsAsync as jest.Mock).mockResolvedValue(response);
  (Notifications.requestPermissionsAsync as jest.Mock).mockResolvedValue(response);
}

function precedes(first: string, second: string): boolean {
  const order: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { props?: { testID?: string }; children?: unknown[] };
    if (n.props?.testID) order.push(n.props.testID);
    (n.children ?? []).forEach(walk);
  };
  walk(screen.toJSON());
  return order.indexOf(first) >= 0 && order.indexOf(first) < order.indexOf(second);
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
      expect(replaceTo).toHaveBeenCalledWith('/recording/WeightTraining');
    });

    it('is returned to for a files library, which has a library id and no athlete', async () => {
      useAuthStore.setState({ athleteId: null, isAuthenticated: true, authMethod: 'files' });
      useRecordingStore.getState().startRecording('Ride', 'gps');
      expect(useRecordingStore.getState().athleteId).toBe('lib-9');
      await render(<RecordScreen />);
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride');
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

    vaultIt(
      'asks for nothing when a live session sends the athlete straight back to it',
      async () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await render(<RecordScreen />);

        await act(async () => {});
        expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
        expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
      }
    );

    it('navigates to the armed recording screen and does nothing else', async () => {
      await render(<RecordScreen />);
      const asksBefore = askRequested();

      await fireEvent.press(screen.getByTestId('record-start'));

      expect(replaceTo).toHaveBeenCalledTimes(1);
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride?from=entry');
      expect(askRequested()).toBe(asksBefore);
      expect(useRecordingStore.getState().status).toBe('idle');
    });

    vaultIt('names the header cog for the recording settings it opens', async () => {
      await render(<RecordScreen />);

      expect(screen.getByTestId('record-settings').props.accessibilityLabel).toBe(
        'Recording settings'
      );
    });

    it('starts the sport the athlete last recorded, and says so on the button', async () => {
      useRecordingPreferences.setState({ recentActivityTypes: ['Run', 'Ride'] });
      await render(<RecordScreen />);

      expect(screen.getByTestId('record-start')).toHaveTextContent(/Run/);
      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Run?from=entry');
    });

    vaultIt('a chip chooses the sport without leaving the screen', async () => {
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-type-Walk'));
      expect(replaceTo).not.toHaveBeenCalled();
      expect(screen.getByTestId('record-start')).toHaveTextContent(/Walk/);

      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Walk?from=entry');
    });

    it('a sport chosen from More joins the chips and is the one Start starts', async () => {
      const entry = await render(<RecordScreen />);

      void fireEvent.press(entry.getByTestId('record-sport-more'));
      mockOpenedSheets.at(-1)!.settle({ kind: 'selected', value: 'GravelRide' });
      await act(async () => {});

      expect(entry.getByTestId('record-type-GravelRide')).toBeTruthy();
      await fireEvent.press(entry.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/GravelRide?from=entry');
    });

    vaultIt('keeps the sport when the sheet is dismissed without a choice', async () => {
      const entry = await render(<RecordScreen />);

      void fireEvent.press(entry.getByTestId('record-sport-more'));
      expect(mockOpenedSheets.at(-1)).toMatchObject({
        route: 'sheets/activity-type',
        input: { selectedType: 'Ride', mode: 'recording' },
      });
      mockOpenedSheets.at(-1)!.settle({ kind: 'cancelled' });
      await act(async () => {});
      await fireEvent.press(entry.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride?from=entry');
    });

    vaultIt('swaps the map for the sport surface indoors', async () => {
      const entry = await render(<RecordScreen />);
      expect(entry.getByTestId('recording-map')).toBeTruthy();

      void fireEvent.press(entry.getByTestId('record-sport-more'));
      mockOpenedSheets.at(-1)!.settle({ kind: 'selected', value: 'VirtualRide' });
      await act(async () => {});
      expect(entry.queryByTestId('recording-map')).toBeNull();
      expect(entry.getByTestId('record-surface-indoor')).toBeTruthy();
    });

    vaultIt('opens on the manual surface when the last sport is entered by hand', async () => {
      useRecordingPreferences.setState({ recentActivityTypes: ['Yoga', 'Ride'] });
      await render(<RecordScreen />);

      expect(screen.queryByTestId('recording-map')).toBeNull();
      expect(screen.getByTestId('record-surface-manual')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Yoga?from=entry');
    });

    vaultIt('offers the rest of the sports from a Button named More', async () => {
      await render(<RecordScreen />);

      expect(screen.getByTestId('record-sport-more-label')).toHaveTextContent('More');
      expect(screen.getByRole('button', { name: 'More' })).toBe(
        screen.getByTestId('record-sport-more')
      );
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

    vaultIt('raises the dialog once, not again on the next visit after a refusal', async () => {
      notificationsAre({ status: 'denied', canAskAgain: true });

      const first = await render(<RecordScreen />);
      await waitFor(() => expect(askRequested()).toBe(1));
      await first.unmount();

      await render(<RecordScreen />);
      await act(async () => {});
      expect(askRequested()).toBe(1);
    });

    vaultIt('asks nothing before the preferences load, or a restart would ask again', async () => {
      notificationsAre({ status: 'denied', canAskAgain: true });
      useRecordingPreferences.setState({ isLoaded: false });
      useRecordingPreferences.setState({ initialise: jest.fn(async () => undefined) } as never);

      await render(<RecordScreen />);
      await act(async () => {});
      expect(askRequested()).toBe(0);
    });

    vaultIt(
      'says what a refusal costs, and Allow raises the dialog again while it can',
      async () => {
        notificationsAre({ status: 'denied', canAskAgain: true });
        useRecordingPreferences.setState({ notificationsAsked: true } as never);
        await render(<RecordScreen />);

        const notice = await screen.findByTestId('record-outside-app-notice');
        expect(notice).toHaveTextContent(/outside the app/);
        expect(askRequested()).toBe(0);

        (Notifications.requestPermissionsAsync as jest.Mock).mockResolvedValue({
          status: 'granted',
          canAskAgain: true,
        });
        await act(async () => {
          await fireEvent.press(screen.getByText('Allow'));
        });
        expect(askRequested()).toBe(1);
        await waitFor(() => expect(screen.queryByTestId('record-outside-app-notice')).toBeNull());
      }
    );

    vaultIt('offers the app settings once the system will not ask again', async () => {
      const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
      notificationsAre({ status: 'denied', canAskAgain: false });
      await render(<RecordScreen />);

      await screen.findByTestId('record-outside-app-notice');
      expect(screen.queryByText('Allow')).toBeNull();
      await fireEvent.press(screen.getByText('Open settings'));
      expect(openSettings).toHaveBeenCalledTimes(1);
      expect(askRequested()).toBe(0);
      openSettings.mockRestore();
    });

    vaultIt(
      'drops the line when the athlete comes back from settings having allowed them',
      async () => {
        notificationsAre({ status: 'denied', canAskAgain: false });
        await render(<RecordScreen />);
        await screen.findByTestId('record-outside-app-notice');

        notificationsAre({ status: 'granted', canAskAgain: true });
        const appStateListeners = (AppState.addEventListener as jest.Mock).mock.calls
          .filter(([event]) => event === 'change')
          .map(([, listener]) => listener as (state: string) => void);
        await act(async () => {
          for (const listener of appStateListeners) listener('active');
        });

        expect(screen.queryByTestId('record-outside-app-notice')).toBeNull();
      }
    );

    vaultIt('shows nothing and asks nothing when notifications are allowed', async () => {
      notificationsAre({ status: 'granted', canAskAgain: true });
      await render(<RecordScreen />);

      await act(async () => {});
      expect(screen.queryByTestId('record-outside-app-notice')).toBeNull();
      expect(askRequested()).toBe(0);
    });

    it('never stands between the athlete and Start', async () => {
      notificationsAre({ status: 'denied', canAskAgain: false });
      await render(<RecordScreen />);
      await screen.findByTestId('record-outside-app-notice');

      await fireEvent.press(screen.getByTestId('record-start'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Ride?from=entry');
    });
  });

  describe('the lock-screen card on iOS', () => {
    const platform = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'ios';
      Object.defineProperty(Platform, 'isPad', { value: false, configurable: true });
    });
    afterEach(() => {
      Platform.OS = platform;
      Object.defineProperty(Platform, 'isPad', { value: false, configurable: true });
      (isLiveActivitySupported as jest.Mock).mockReturnValue(true);
    });

    vaultIt('says the controls stay in the app when Live Activities are off', async () => {
      (isLiveActivitySupported as jest.Mock).mockReturnValue(false);
      await render(<RecordScreen />);

      const notice = await screen.findByTestId('record-outside-app-notice');
      expect(notice).toHaveTextContent(/lock screen/);
      expect(screen.getByText('Open settings')).toBeTruthy();
      expect(askRequested()).toBe(0);
    });

    vaultIt('shows nothing while the card is on', async () => {
      await render(<RecordScreen />);
      await act(async () => {});
      expect(screen.queryByTestId('record-outside-app-notice')).toBeNull();
    });

    vaultIt('shows nothing on a tablet, which has no lock-screen card to turn on', async () => {
      Object.defineProperty(Platform, 'isPad', { value: true, configurable: true });
      (isLiveActivitySupported as jest.Mock).mockReturnValue(false);
      await render(<RecordScreen />);
      await act(async () => {});
      expect(screen.queryByTestId('record-outside-app-notice')).toBeNull();
    });
  });

  describe("today's planned workout", () => {
    vaultIt('is absent when nothing is planned, not an empty card', async () => {
      await render(<RecordScreen />);
      expect(screen.queryByTestId('record-event-77')).toBeNull();
    });

    it('follows a planned workout on the armed route with its event', async () => {
      mockEvents = [planned];
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('record-event-start-77'));
      expect(replaceTo).toHaveBeenCalledWith('/recording/Run?from=entry&pairedEventId=77');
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

    vaultIt('offers only the workout when a note shares its day', async () => {
      mockEvents = [note, planned];
      await render(<RecordScreen />);

      expect(screen.getByTestId('record-event-77')).toBeTruthy();
      expect(screen.queryByTestId('record-event-78')).toBeNull();
    });

    vaultIt('appears when the engine stores the calendar body for today', async () => {
      await render(<RecordScreen />);
      expect(screen.queryByTestId('record-event-77')).toBeNull();

      mockEvents = [planned];
      await act(() => {
        for (const listener of mockListeners.bodyStored ?? []) listener({ kind: 'calendar' });
      });

      expect(screen.getByTestId('record-event-77')).toBeTruthy();
    });

    vaultIt('does not re-read for a body of another kind', async () => {
      await render(<RecordScreen />);

      mockEvents = [planned];
      await act(() => {
        for (const listener of mockListeners.bodyStored ?? []) listener({ kind: 'wellness' });
      });

      expect(screen.queryByTestId('record-event-77')).toBeNull();
    });

    vaultIt('still re-reads when a sync settles on the activities channel', async () => {
      await render(<RecordScreen />);

      mockEvents = [planned];
      await act(() => {
        for (const listener of mockListeners.activities ?? []) listener();
      });

      expect(screen.getByTestId('record-event-77')).toBeTruthy();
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

    vaultIt('clips the GPS warning line to the radius of the tint it wraps', async () => {
      (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({
        status: 'denied',
      });
      (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({
        status: 'denied',
      });
      await render(<RecordScreen />);

      await screen.findByTestId('record-gps-warning-dismiss');
      const line = screen.getByTestId('record-gps-status');
      const inner = StyleSheet.flatten(line.props.style) as ViewStyle;
      let ancestor = line.parent;
      while (
        ancestor &&
        (ancestor.props.style === line.props.style ||
          !StyleSheet.flatten(ancestor.props.style)?.backgroundColor)
      ) {
        ancestor = ancestor.parent;
      }
      const outer = StyleSheet.flatten(ancestor?.props.style) as ViewStyle;

      expect(outer.borderRadius).toBe(inner.borderRadius);
      expect(outer.overflow).toBe('hidden');
    });
  });

  describe('the panel under the map', () => {
    const STRAP = { id: 'strap-1', name: 'Chest strap', kinds: ['heartRate' as const] };
    const METER = { id: 'meter-1', name: 'Crank meter', kinds: ['power' as const] };

    vaultIt(
      'keeps the planned workouts and the sensors in one scroll region above Start',
      async () => {
        mockEvents = [
          planned,
          plannedEvent({ id: 79, day: '2026-01-02', name: 'Easy 60 min', sport: 'Ride' }),
          plannedEvent({ id: 80, day: '2026-01-02', name: 'Strides', sport: 'Run' }),
        ];
        useSensorStore.setState({ knownSensors: [STRAP, METER] });
        await render(<RecordScreen />);

        const region = screen.getByTestId('record-panel-scroll');
        for (const id of ['record-event-77', 'record-event-79', 'record-event-80']) {
          expect(within(region).getByTestId(id)).toBeTruthy();
        }
        expect(within(region).getByTestId('entry-sensor-strap-1')).toBeTruthy();
        expect(within(region).getByTestId('entry-sensor-meter-1')).toBeTruthy();
        expect(within(region).queryByTestId('record-start')).toBeNull();
        expect(precedes('record-panel-scroll', 'record-start')).toBe(true);
      }
    );

    vaultIt('caps the panel so the map keeps the rest of the screen', async () => {
      mockEvents = [planned];
      await render(<RecordScreen />);

      let node = screen.getByTestId('record-start').parent;
      let maxHeight: unknown;
      while (node && maxHeight === undefined) {
        maxHeight = StyleSheet.flatten(node.props.style)?.maxHeight;
        node = node.parent;
      }
      expect(maxHeight).toBeDefined();
    });
  });

  describe('the bottom edge', () => {
    vaultIt('clears the home indicator once, through the safe area alone', async () => {
      await render(
        <SafeAreaInsetsContext.Provider value={{ top: 47, left: 0, right: 0, bottom: 34 }}>
          <RecordScreen />
        </SafeAreaInsetsContext.Provider>
      );

      const safeArea = screen.UNSAFE_getByType(SafeAreaView);
      const fromSafeArea = safeArea.props.edges.includes('bottom') ? 34 : 0;
      let node = screen.getByTestId('record-start').parent;
      let fromPanel: number | undefined;
      while (node && fromPanel === undefined) {
        const padding = StyleSheet.flatten(node.props.style)?.paddingBottom;
        if (typeof padding === 'number') fromPanel = padding;
        node = node.parent;
      }
      expect((fromPanel ?? 0) + fromSafeArea).toBe(34);
    });
  });

  /** Whether the first test id renders before the second in the screen's tree. */

  describe('the paired sensors and the fix before Start', () => {
    const STRAP = { id: 'strap-1', name: 'Chest strap', kinds: ['heartRate' as const] };
    const METER = { id: 'meter-1', name: 'Crank meter', kinds: ['power' as const] };

    vaultIt('connects the paired sensors on arrival and holds them for this screen', async () => {
      useSensorStore.setState({ knownSensors: [STRAP] });
      await render(<RecordScreen />);

      await waitFor(() => expect(connectKnownSensors).toHaveBeenCalledTimes(1));
      expect(holdSensors).toHaveBeenCalledWith('entry');
    });

    vaultIt('connects nothing when no sensor is paired, and lists none', async () => {
      await render(<RecordScreen />);
      await act(async () => {});

      expect(connectKnownSensors).not.toHaveBeenCalled();
      expect(screen.queryByTestId('entry-sensors')).toBeNull();
    });

    vaultIt('offers a compact sensor chip in the readiness row when none is paired', async () => {
      await render(<RecordScreen />);

      const chip = screen.getByTestId('record-sensor-chip');
      expect(chip).toHaveTextContent('Add a sensor');
      expect(screen.getByTestId('record-readiness')).toContainElement(chip);
      expect(screen.queryByTestId('entry-sensor-add')).toBeNull();
      expect(precedes('record-sensor-chip', 'record-sport-row')).toBe(true);
      await fireEvent.press(chip);
      expect(navigateTo).toHaveBeenCalledWith('/sensor-settings');
    });

    vaultIt('pins More outside the scrolling sport chips', async () => {
      await render(<RecordScreen />);

      const more = screen.getByTestId('record-sport-more');
      expect(screen.getByTestId('record-sport-row')).not.toContainElement(more);
      expect(screen.getByTestId('record-sport-choice')).toContainElement(more);
    });

    vaultIt(
      'puts the paired sensors above the sport chips with a link to sensor setup',
      async () => {
        useSensorStore.setState({ knownSensors: [STRAP] });
        await render(<RecordScreen />);

        expect(precedes('entry-sensors', 'record-sport-row')).toBe(true);
        expect(screen.queryByTestId('entry-sensor-add')).toBeNull();
        await fireEvent.press(screen.getByTestId('entry-sensors-manage'));
        expect(navigateTo).toHaveBeenCalledWith('/sensor-settings');
      }
    );

    vaultIt(
      'says what to turn on when a paired heart rate sensor is connected and silent',
      async () => {
        useSensorStore.setState({
          knownSensors: [STRAP],
          connections: { [STRAP.id]: { status: 'noData', name: STRAP.name, kinds: STRAP.kinds } },
        });
        await render(<RecordScreen />);

        expect(screen.getByTestId('entry-sensor-status-strap-1')).toHaveTextContent(
          'Connected, but not sending heart rate. Turn on heart rate broadcast on the device.'
        );
        expect(screen.queryByText(/Connected, no data/)).toBeNull();
      }
    );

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

    vaultIt('lists each paired sensor with its kind, state, live value and battery', async () => {
      useSensorStore.setState({
        knownSensors: [STRAP, METER],
        connections: {
          [STRAP.id]: {
            status: 'connected',
            name: STRAP.name,
            kinds: STRAP.kinds,
            batteryPercent: 64,
            rssi: -55,
          },
          [METER.id]: { status: 'noData', name: METER.name, kinds: METER.kinds },
        },
        activeSources: { heartRate: STRAP.id },
      });
      useRecordingStore.getState().setSensorSample('heartrate', 141);
      await render(<RecordScreen />);

      expect(screen.getByTestId('entry-sensor-strap-1')).toHaveTextContent(/Chest strap/);
      expect(screen.getByTestId('entry-sensor-status-strap-1')).toHaveTextContent(
        /Heart rate · Connected · 141.* · 64%/
      );
      expect(screen.getByTestId('entry-sensor-signal-strap-1')).toBeTruthy();
      expect(screen.getByTestId('entry-sensor-status-meter-1')).toHaveTextContent(
        'Connected, but not sending power. Turn on power broadcast on the device.'
      );
    });

    vaultIt('disconnects one sensor for the session, and offers to connect it again', async () => {
      useSensorStore.setState({
        knownSensors: [STRAP],
        connections: { [STRAP.id]: { status: 'connected', name: STRAP.name, kinds: STRAP.kinds } },
      });
      await render(<RecordScreen />);

      await fireEvent.press(screen.getByTestId('entry-sensor-disconnect-strap-1'));
      expect(dropSensorForSession).toHaveBeenCalledWith(STRAP.id);

      await act(async () => {
        useSensorStore.getState().setConnection(STRAP.id, null);
      });
      expect(screen.getByTestId('entry-sensor-status-strap-1')).toHaveTextContent(
        'Heart rate · Not connected'
      );
      await fireEvent.press(screen.getByTestId('entry-sensor-connect-strap-1'));
      expect(connectSensorForSession).toHaveBeenCalledWith(STRAP.id);
    });

    vaultIt('leaves forgetting a pairing to sensor setup', async () => {
      useSensorStore.setState({ knownSensors: [STRAP, METER] });
      await render(<RecordScreen />);

      expect(screen.queryByTestId('entry-sensor-forget-strap-1')).toBeNull();
      expect(screen.queryByText('Forget')).toBeNull();
    });

    vaultIt('lists the sensors indoors too, where there is no fix to show', async () => {
      useRecordingPreferences.setState({ recentActivityTypes: ['VirtualRide'] });
      useSensorStore.setState({ knownSensors: [STRAP] });
      await render(<RecordScreen />);

      expect(screen.getByTestId('entry-sensor-strap-1')).toBeTruthy();
      expect(screen.queryByTestId('record-gps-status')).toBeNull();
    });

    vaultIt('gives the fix state with its accuracy in metres', async () => {
      (Location.watchPositionAsync as jest.Mock).mockImplementationOnce(
        async (_options: unknown, onFix: (p: unknown) => void) => {
          onFix({ coords: { latitude: -33.9, longitude: 151.2, accuracy: 6 } });
          return { remove: jest.fn() };
        }
      );
      await render(<RecordScreen />);

      await waitFor(() =>
        expect(screen.getByTestId('record-gps-status')).toHaveTextContent('GPS ready · 6 m')
      );
    });

    vaultIt('names the fix state alone before the first fix', async () => {
      await render(<RecordScreen />);
      await act(async () => {});

      expect(screen.getByTestId('record-gps-status')).toHaveTextContent('Hunting for GPS…');
    });

    vaultIt('names the GPS state once while the fix is being sought', async () => {
      await render(<RecordScreen />);
      await act(async () => {});

      expect(screen.getAllByText('Hunting for GPS…')).toHaveLength(1);
    });

    vaultIt(
      'shows a denied location once, and once still after the warning is dismissed',
      async () => {
        (Location.getForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({
          status: 'denied',
        });
        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValueOnce({
          status: 'denied',
        });
        await render(<RecordScreen />);

        await screen.findByTestId('record-gps-warning-dismiss');
        expect(screen.getAllByText('Location denied')).toHaveLength(1);

        await fireEvent.press(screen.getByTestId('record-gps-warning-dismiss'));

        expect(screen.queryByTestId('record-gps-warning-dismiss')).toBeNull();
        expect(screen.getAllByText('Location denied')).toHaveLength(1);
      }
    );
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
    vaultIt('is loaded once initialise has run, with nothing stored', async () => {
      mockGetSetting.mockResolvedValue(null);
      await useUploadPermissionStore.getState().initialise();
      expect(useUploadPermissionStore.getState().isLoaded).toBe(true);
      expect(useUploadPermissionStore.getState().hasWritePermission).toBeNull();
    });

    vaultIt('is loaded once initialise has run, with something stored', async () => {
      mockGetSetting.mockResolvedValue(JSON.stringify({ hasWritePermission: true }));
      await useUploadPermissionStore.getState().initialise();
      expect(useUploadPermissionStore.getState().isLoaded).toBe(true);
      expect(useUploadPermissionStore.getState().hasWritePermission).toBe(true);
    });

    it('is loaded even when the read throws, or the screen waits forever', async () => {
      mockGetSetting.mockRejectedValue(new Error('no'));
      await useUploadPermissionStore.getState().initialise();
      expect(useUploadPermissionStore.getState().isLoaded).toBe(true);
    });

    vaultIt('is unloaded again on reset, because a sign-out has no answer either', () => {
      useUploadPermissionStore.setState({ isLoaded: true, hasWritePermission: true });
      useUploadPermissionStore.getState().reset();
      expect(useUploadPermissionStore.getState().isLoaded).toBe(false);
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

    vaultIt('the recording screen offers a way off beside the gate', async () => {
      mockCanRecord.mockReturnValue({ canRecord: false, reason: 'no_permission' as const });
      await render(<RecordingScreen />);

      expect(mockGate).toHaveBeenCalled();
      expect(screen.getByTestId('recording-close')).toBeTruthy();
    });

    it('the recording screen starts the ride once the answer is yes', async () => {
      mockCanRecord.mockReturnValue({ canRecord: true, reason: 'ok' });
      await render(<RecordingScreen />);

      expect(screen.queryByTestId('recording-checking')).toBeNull();
      expect(useRecordingStore.getState().status).not.toBe('idle');
    });

    vaultIt('the picker keeps gating, where an athlete is still choosing a sport', async () => {
      await render(<RecordScreen />);

      expect(mockGate).toHaveBeenCalled();
      // The gate is never handed an answer that has not come: the picker shows
      // it as the scope gate, with no way to continue past a scope not yet known
      // to be missing.
      const props = mockGate.mock.calls[0][0] as { reason: string; onContinue?: unknown };
      expect(props.reason).toBe('no_permission');
      expect(props.onContinue).toBeUndefined();
    });
  });
});
