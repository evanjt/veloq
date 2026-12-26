import { Alert, Platform, Linking } from 'react-native';
import { act, renderHook, fireEvent, render } from '@testing-library/react-native';
import { useGpsSessionEffect } from '@/features/recording/hooks/useGpsSessionEffect';
import { GPS_ALERT_MS, GPS_WARNING_MS } from '@/features/recording/lib/constants';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import * as Location from 'expo-location';
import { useGpsWarningClearEffect } from '@/features/recording/hooks/useGpsWarningClearEffect';
import type { LocationPrecision } from '@/shared/app/permissions/locationGrant';
import { useRecordingScreenState } from '@/features/recording/hooks/useRecordingScreenState';
import { StatusSlot } from '@/features/recording/components/StatusSlot';
import { ensureLocationWatch } from '@/features/recording/lib/recordingSession';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/features/recording/lib/storage/recordingBackup', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingBackup',
    [
      () => ({
        ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
        saveRecordingBackup: (...args: unknown[]) => mockSaveBackup(...args),
        clearRecordingBackup: (...args: unknown[]) => mockClearBackup(...args),
      }),
      () => jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
    ]
  )
);

jest.mock('@/features/recording/lib/recordingSession', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/lib/recordingSession', [
    () => ({
      ensureLocationWatch: jest.fn().mockResolvedValue(undefined),
    }),
    () => ({
      ensureLocationWatch: jest.fn().mockResolvedValue(true),
    }),
    () => ({
      ensureLocationWatch: jest.fn().mockResolvedValue(false),
    }),
  ])
);

jest.mock('@/shared/app/permissions/locationServices', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/permissions/locationServices', [
    () => ({
      ...jest.requireActual('@/shared/app/permissions/locationServices'),
      readLocationServices: jest.fn().mockResolvedValue(true),
      useLocationServices: () => ({ enabled: true, turnOn: jest.fn() }),
    }),
    () => jest.requireActual('@/shared/app/permissions/locationServices'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({
      navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
    }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { replace: (...args: unknown[]) => mockRouterReplace(...args) },
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('../__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('expo-location', () =>
  require('../__shared__/moduleVariants').variants('expo-location', [
    () => jest.requireActual('expo-location'),
    () => ({
      ...jest.requireActual('expo-location'),
      hasServicesEnabledAsync: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      hasServicesEnabledAsync: jest.fn(),
      enableNetworkProviderAsync: jest.fn(),
    }),
  ])
);

const mockSaveBackup = jest.fn();

const mockClearBackup = jest.fn();

const mockNavigateTo = jest.fn();

const mockRouterReplace = jest.fn();

function useRecordingScreenGps() {
  const screen = useRecordingScreenState();
  const status = useRecordingStore((s) => s.status);
  useGpsSessionEffect({
    mode: 'gps',
    status,
    hasPermission: true,
    precision: 'precise',
    requestPermission: async () => true,
    upgradePrecision: async () => {},
    setGpsWarning: screen.setGpsWarning,
  });
  return screen;
}

type LineAction = { label: string; destructive?: boolean; onPress: () => void };

/** The line the recorder shows after 60 s with no fix, as the screen holds it. */
async function openNoFixLine() {
  const { result } = await renderHook(() => useRecordingScreenGps());
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
    jest.advanceTimersByTime(GPS_ALERT_MS);
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
  return result;
}

async function stopFromLine() {
  const line = await openNoFixLine();
  const stop = line.current.gpsWarningActions.find((a) => a.destructive);
  expect(stop).toBeDefined();
  await act(async () => {
    stop?.onPress();
    await Promise.resolve();
  });
}

/** The line a mocked setter was last given: its text and what it carries. */
function lastLine(set: jest.Mock): {
  text: string | null;
  detail?: string;
  actions?: readonly LineAction[];
} {
  const call = set.mock.calls.at(-1) as
    [string | null, { detail?: string; actions?: readonly LineAction[] }?] | undefined;
  return { text: call?.[0] ?? null, ...(call?.[1] ?? {}) };
}

function lineAction(set: jest.Mock, label: string): LineAction {
  const action = lastLine(set).actions?.find((a) => a.label === label);
  expect(action).toBeDefined();
  return action as LineAction;
}

const location = Location as jest.Mocked<typeof Location>;

function mountGps(precision: LocationPrecision, upgradePrecision = jest.fn()) {
  const setGpsWarning = jest.fn();
  renderHook(() =>
    useGpsSessionEffect({
      mode: 'gps',
      status: useRecordingStore((s) => s.status),
      hasPermission: true,
      precision,
      requestPermission: async () => true,
      upgradePrecision,
      setGpsWarning,
    })
  );
  return setGpsWarning;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

async function advance(ms: number) {
  await flush();
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
}

function useRefusedGpsRide() {
  const screen = useRecordingScreenState();
  const status = useRecordingStore((s) => s.status);
  useGpsSessionEffect({
    mode: 'gps',
    status,
    hasPermission: false,
    precision: 'precise',
    requestPermission: async () => false,
    upgradePrecision: async () => {},
    setGpsWarning: screen.setGpsWarning,
  });
  return screen;
}

const originalOS = Platform.OS;

const requestPermission = jest.fn();

const setGpsWarning = jest.fn();

function mountRide(hasPermission: boolean) {
  return renderHook(() =>
    useGpsSessionEffect({
      mode: 'gps',
      status: useRecordingStore((s) => s.status),
      hasPermission,
      precision: 'precise',
      requestPermission,
      upgradePrecision: jest.fn(),
      setGpsWarning,
    })
  );
}

function lastWarning(): string | null {
  const calls = setGpsWarning.mock.calls;
  return calls.length ? (calls[calls.length - 1][0] as string | null) : null;
}

afterAll(settleVariants);

describe('gpsAlertStopKeepsTheRide', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/storage/recordingBackup', 0);
    useVariant('@/features/recording/lib/recordingSession', 0);
    useVariant('@/shared/app/permissions/locationServices', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('expo-router', 0);
    useVariant('react-i18next', 0);
    useVariant('expo-location', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a GPS ride starts indoors on a trainer, or with the phone in a
   * jersey pocket. After 60 s with no fix the recorder's line offers Stop and
   * the ride keeps recording under it. Forty minutes later the athlete takes
   * "Stop Recording".
   *
   * Expected behaviour: no dialog covers the recorder. The ride stops and goes
   * to review with its streams and its crash backup intact, exactly as the
   * screen's own stop does. Nothing is discarded.
   */

  /** The recording screen's GPS session, as it mounts it for a GPS ride. */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    // A trainer ride: sensors write every second, the GPS never fixes.
    useRecordingStore.setState((s) => ({
      streams: {
        ...s.streams,
        time: [0, 1, 2],
        heartrate: [120, 121, 122],
        power: [200, 210, 220],
        cadence: [85, 86, 87],
      },
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('the no-GPS line', () => {
    it('opens no dialog, and leaves the warning with its Stop on the recorder', async () => {
      const line = await openNoFixLine();

      expect(Alert.alert).not.toHaveBeenCalled();
      expect(line.current.gpsWarning).toBe('recording.gpsAlertTitle');
      expect(line.current.gpsWarningDetail).toBe('recording.gpsAlertMessage');
      expect(line.current.gpsWarningActions.map((a) => [a.label, a.destructive ?? false])).toEqual([
        ['recording.gpsAlertStop', true],
        ['common.openSettings', false],
      ]);
      expect(useRecordingStore.getState().status).toBe('recording');
    });

    it('draws Stop on the status slot, and closing the line keeps the ride', async () => {
      const line = await openNoFixLine();
      const slot = await render(
        <StatusSlot
          backgroundTrackingWarning={null}
          gpsWarning={line.current.gpsWarning}
          gpsWarningDetail={line.current.gpsWarningDetail}
          gpsWarningActions={line.current.gpsWarningActions}
          sensorIssue={null}
          splitBanner={null}
          onDismissGpsWarning={() => line.current.setGpsWarning(null)}
        />
      );
      expect(slot.getByTestId('status-slot-gps-stop')).toBeTruthy();
      await fireEvent.press(slot.getByLabelText('Close'));
      expect(line.current.gpsWarning).toBeNull();
      expect(useRecordingStore.getState().status).toBe('recording');
    });

    it('keeps every stream when its stop option is taken', async () => {
      await stopFromLine();

      const { streams, status } = useRecordingStore.getState();
      expect(status).toBe('stopped');
      expect(streams.heartrate).toEqual([120, 121, 122]);
      expect(streams.power).toEqual([200, 210, 220]);
      expect(streams.cadence).toEqual([85, 86, 87]);
    });

    it('writes the stopped ride to the crash backup rather than clearing it', async () => {
      await stopFromLine();

      expect(mockClearBackup).not.toHaveBeenCalled();
      expect(mockSaveBackup).toHaveBeenCalledTimes(1);
      expect(mockSaveBackup.mock.calls[0][0]).toMatchObject({ status: 'stopped' });
    });

    it('goes to review, not home', async () => {
      await stopFromLine();

      expect(mockNavigateTo).toHaveBeenCalledWith('/recording/review');
      expect(mockRouterReplace).not.toHaveBeenCalled();
    });
  });
});

describe('gpsApproximateLocation', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/storage/recordingBackup', 1);
    useVariant('@/features/recording/lib/recordingSession', 1);
    useVariant('@/shared/app/permissions/locationServices', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('expo-router', 1);
    useVariant('react-i18next', 1);
    useVariant('expo-location', 1);
  });

  /**
   * Scenario: the athlete granted location as approximate. The status reads
   * granted, every fix reports hundreds of metres, and the session drops each one
   * against its accuracy threshold, so the ride records no track.
   *
   * Expected behaviour: the recording screen says the location is approximate
   * from the start rather than blaming the signal, a coarse fix does not clear
   * that, and the line names approximate location and offers precise, with no
   * dialog over the recorder.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('a ride under an approximate location grant', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    it.each(['android', 'ios'] as const)(
      'asks for precise location as recording starts, before any no-fix wait, on %s',
      async (os) => {
        jest.replaceProperty(Platform, 'OS', os);
        const set = mountGps('approximate');
        await flush();

        expect(Alert.alert).not.toHaveBeenCalled();
        expect(lastLine(set).text).toBe('recording.gpsApproximateAlertTitle');
      }
    );

    it('asks once: no wait after the offer replaces it', async () => {
      const set = mountGps('approximate');
      await flush();
      const offers = set.mock.calls.length;
      await advance(GPS_ALERT_MS);
      expect(set.mock.calls).toHaveLength(offers);
      expect(lastLine(set).text).toBe('recording.gpsApproximateAlertTitle');
    });

    it('does not ask a precise grant for anything at the start', async () => {
      const set = mountGps('precise');
      await flush();
      expect(Alert.alert).not.toHaveBeenCalled();
      expect(set).not.toHaveBeenCalled();
    });

    it.each([
      ['android', 'recording.gpsApproximateAllow'],
      ['ios', 'common.openSettings'],
    ] as const)(
      'names approximate location in the line and offers precise on %s',
      async (os, action) => {
        jest.replaceProperty(Platform, 'OS', os);
        const upgradePrecision = jest.fn().mockResolvedValue(undefined);
        const set = mountGps('approximate', upgradePrecision);
        await advance(GPS_ALERT_MS);

        expect(Alert.alert).not.toHaveBeenCalled();
        expect(lastLine(set).text).toBe('recording.gpsApproximateAlertTitle');
        expect(lastLine(set).detail).toBe('recording.gpsApproximateAlertMessage');
        lineAction(set, action).onPress();
        expect(upgradePrecision).toHaveBeenCalledTimes(1);
      }
    );

    it('keeps the signal advice for a precise grant', async () => {
      const setGpsWarning = mountGps('precise');
      await advance(GPS_WARNING_MS);
      await advance(GPS_ALERT_MS - GPS_WARNING_MS);
      expect(setGpsWarning).not.toHaveBeenCalledWith('recording.gpsApproximateWarning');
      expect(setGpsWarning).toHaveBeenCalledWith('recording.gpsWaiting');
      expect(lastLine(setGpsWarning).text).toBe('recording.gpsAlertTitle');
      expect(Alert.alert).not.toHaveBeenCalled();
    });

    it('names the location switch over the grant when the switch is off', async () => {
      location.hasServicesEnabledAsync.mockResolvedValue(false);
      const setGpsWarning = mountGps('approximate');
      await advance(GPS_ALERT_MS);
      expect(setGpsWarning).not.toHaveBeenCalledWith('recording.gpsApproximateWarning');
      expect(lastLine(setGpsWarning).text).toBe('recording.gpsServicesOffTitle');
      expect(Alert.alert).not.toHaveBeenCalled();
    });
  });

  describe('the GPS warning on a new fix', () => {
    function mountClear(precision: LocationPrecision) {
      const setGpsWarning = jest.fn();
      const { rerender } = renderHook(
        ({ location }: { location: { latitude: number; longitude: number } | null }) =>
          useGpsWarningClearEffect(location, 'shown', setGpsWarning, precision),
        { initialProps: { location: null as { latitude: number; longitude: number } | null } }
      );
      rerender({ location: { latitude: 46.5, longitude: 6.6 } });
      return setGpsWarning;
    }

    it('stays while the grant is approximate, since the session drops that fix', () => {
      expect(mountClear('approximate')).not.toHaveBeenCalled();
    });

    it('clears under a precise grant', () => {
      expect(mountClear('precise')).toHaveBeenCalledWith(null);
    });
  });
});

describe('gpsRefusedOffersSettings', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/storage/recordingBackup', 1);
    useVariant('@/features/recording/lib/recordingSession', 0);
    useVariant('@/shared/app/permissions/locationServices', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('expo-router', 1);
    useVariant('react-i18next', 1);
    useVariant('expo-location', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a GPS ride starts and the location request is refused. The ride
   * pauses and the status slot says why.
   *
   * Expected behaviour: the warning carries the settings action, the slot draws
   * it beside the close button, and a plain signal warning carries none.
   */

  beforeEach(() => {
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });

  it('pauses the ride and offers the settings page from the status slot', async () => {
    const { result } = await renderHook(() => useRefusedGpsRide());
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.gpsWarning).toBe('recording.gpsPermissionDenied');
    expect(result.current.gpsWarningOpensSettings).toBe(true);
    expect(useRecordingStore.getState().status).toBe('paused');

    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    const slot = await render(
      <StatusSlot
        backgroundTrackingWarning={null}
        gpsWarning={result.current.gpsWarning}
        gpsWarningOpensSettings={result.current.gpsWarningOpensSettings}
        sensorIssue={null}
        splitBanner={null}
        onDismissGpsWarning={jest.fn()}
      />
    );
    await fireEvent.press(slot.getByText('common.openSettings'));
    expect(openSettings).toHaveBeenCalledTimes(1);
    openSettings.mockRestore();
  });
});

describe('gpsSessionServicesOff', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/storage/recordingBackup', 1);
    useVariant('@/features/recording/lib/recordingSession', 2);
    useVariant('@/shared/app/permissions/locationServices', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('expo-router', 1);
    useVariant('react-i18next', 0);
    useVariant('expo-location', 2);
  });

  /**
   * Scenario: a GPS ride starts with the phone's location switch off. Android
   * holds the permission and sends no fix; iOS reports the permission denied.
   *
   * Expected behaviour: the ride names the switch at once and keeps recording,
   * rather than waiting 20 s to call the signal weak or pausing on a denial. The
   * no-fix line names the switch and never offers the app's settings page,
   * which does not hold it: Android turns it on from the line, iOS says where
   * it is.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    location.hasServicesEnabledAsync.mockResolvedValue(false);
    location.enableNetworkProviderAsync.mockResolvedValue(undefined);
    requestPermission.mockResolvedValue(false);
    useRecordingStore.getState().reset();
    useRecordingStore.getState().startRecording('Ride', 'gps');
  });

  afterEach(() => {
    Platform.OS = originalOS;
    jest.useRealTimers();
  });

  describe('a ride on Android with location off', () => {
    beforeEach(() => {
      Platform.OS = 'android';
    });

    it('names the switch at once and keeps recording', async () => {
      await mountRide(true);
      await flush();

      expect(lastWarning()).toBe('recording.gpsServicesOffAndroid');
      expect(useRecordingStore.getState().status).toBe('recording');
    });

    it('asks the session for the watch again once the switch is turned on', async () => {
      await mountRide(true);
      await flush();
      expect(ensureLocationWatch).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(GPS_ALERT_MS);
      });
      await flush();
      location.hasServicesEnabledAsync.mockResolvedValue(true);
      const turnOn = lineAction(setGpsWarning, 'recording.gpsServicesTurnOn');
      await act(async () => {
        turnOn.onPress();
      });
      await flush();

      expect(ensureLocationWatch).toHaveBeenCalledTimes(2);
    });

    it('offers to turn the switch on from the no-fix line, and not the app settings', async () => {
      await mountRide(true);
      await flush();
      await act(async () => {
        jest.advanceTimersByTime(GPS_ALERT_MS);
      });
      await flush();

      expect(Alert.alert).not.toHaveBeenCalled();
      expect(lastLine(setGpsWarning).text).toBe('recording.gpsServicesOffTitle');
      expect(lastLine(setGpsWarning).detail).toBe('recording.gpsServicesOffAndroid');
      const labels = lastLine(setGpsWarning).actions?.map((a) => a.label);
      expect(labels).not.toContain('common.openSettings');

      location.hasServicesEnabledAsync.mockResolvedValue(true);
      const turnOn = lineAction(setGpsWarning, 'recording.gpsServicesTurnOn');
      await act(async () => {
        turnOn.onPress();
      });
      await flush();

      expect(location.enableNetworkProviderAsync).toHaveBeenCalledTimes(1);
      expect(lastWarning()).toBeNull();
    });
  });

  describe('a ride on iOS with Location Services off', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
    });

    it('names the switch rather than the permission, and does not pause the ride', async () => {
      await mountRide(false);
      await flush();

      expect(lastWarning()).toBe('recording.gpsServicesOffIos');
      expect(requestPermission).not.toHaveBeenCalled();
      expect(useRecordingStore.getState().status).toBe('recording');
    });
  });
});
