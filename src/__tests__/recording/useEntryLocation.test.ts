import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import * as Location from 'expo-location';
import {
  useEntryLocation,
  GPS_READINESS_TIMEOUT_MS,
  ENTRY_FIX_MAX_AGE_MS,
} from '@/features/recording/hooks/useEntryLocation';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('expo-location', () =>
  require('../__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      hasServicesEnabledAsync: jest.fn(),
      enableNetworkProviderAsync: jest.fn(),
      getForegroundPermissionsAsync: jest.fn(),
      requestForegroundPermissionsAsync: jest.fn(),
      watchPositionAsync: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      hasServicesEnabledAsync: jest.fn(),
      getForegroundPermissionsAsync: jest.fn(),
      requestForegroundPermissionsAsync: jest.fn(),
      watchPositionAsync: jest.fn(),
    }),
  ])
);

const location = Location as jest.Mocked<typeof Location>;

const appStateListeners: Record<string, ((state?: AppStateStatus) => void)[]> = {};

const originalOS = Platform.OS;

function permission(status: 'granted' | 'denied', canAskAgain = true) {
  return { status, granted: status === 'granted', canAskAgain, expires: 'never' } as never;
}

function emitAppState(state: AppStateStatus) {
  for (const listener of appStateListeners.change ?? []) listener(state);
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

function permissionEntryLocationServicesOff(status: 'granted' | 'denied') {
  return { status, granted: status === 'granted', canAskAgain: true, expires: 'never' } as never;
}

function emitAppStateEntryLocationServicesOff(event: 'change' | 'focus', state?: AppStateStatus) {
  for (const listener of appStateListeners[event] ?? []) listener(state);
}

let deliver: (position: unknown) => void = () => {};

const position = (latitude: number, ageMs: number) => ({
  coords: { latitude, longitude: 6.6, accuracy: 5 },
  timestamp: Date.now() - ageMs,
});

afterAll(settleVariants);

describe('entryLocationRegrant', () => {
  beforeAll(() => {
    useVariant('expo-location', 0);
  });

  /**
   * Scenario: the athlete refuses location on the record screen, takes Open
   * settings, allows it there, and comes back to the app.
   *
   * Expected behaviour: the grant is read again on the return, so the line stops
   * saying location is denied and the watch starts without leaving the screen.
   * A grant taken away while the app was away is read the same way.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Platform.OS = 'android';
    for (const key of Object.keys(appStateListeners)) delete appStateListeners[key];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      event: string,
      listener: (state?: AppStateStatus) => void
    ) => {
      (appStateListeners[event] ??= []).push(listener);
      return {
        remove: () => {
          appStateListeners[event] = appStateListeners[event].filter((l) => l !== listener);
        },
      };
    }) as never);
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.watchPositionAsync.mockResolvedValue({ remove: jest.fn() } as never);
  });

  afterEach(() => {
    Platform.OS = originalOS;
    jest.useRealTimers();
  });

  describe('a refusal fixed in system settings', () => {
    beforeEach(() => {
      location.getForegroundPermissionsAsync.mockResolvedValue(permission('denied', false));
      location.requestForegroundPermissionsAsync.mockResolvedValue(permission('denied', false));
    });

    it('reads the grant again on the return and starts the watch', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();
      expect(result.current.state).toBe('none');
      expect(location.watchPositionAsync).not.toHaveBeenCalled();

      location.getForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
      emitAppState('background');
      emitAppState('active');
      await flush();

      expect(result.current.state).toBe('checking');
      expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);
    });

    vaultIt('raises no second dialog on the return', async () => {
      await renderHook(() => useEntryLocation(true));
      await flush();
      expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);

      emitAppState('active');
      await flush();
      emitAppState('active');
      await flush();

      expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    });

    it('stays denied when the athlete came back without allowing it', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      emitAppState('active');
      await flush();

      expect(result.current.state).toBe('none');
      expect(location.watchPositionAsync).not.toHaveBeenCalled();
    });
  });

  describe('a grant taken away while the app was away', () => {
    it('stops the watch and names the refusal', async () => {
      location.getForegroundPermissionsAsync.mockResolvedValue(permission('granted'));
      const remove = jest.fn();
      location.watchPositionAsync.mockResolvedValue({ remove } as never);

      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();
      expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);

      location.getForegroundPermissionsAsync.mockResolvedValue(permission('denied'));
      emitAppState('active');
      await flush();

      expect(result.current.state).toBe('none');
      expect(remove).toHaveBeenCalled();
    });
  });

  describe('an inactive screen', () => {
    vaultIt('reads nothing on the return', async () => {
      location.getForegroundPermissionsAsync.mockResolvedValue(permission('denied'));
      await renderHook(() => useEntryLocation(false));
      await flush();

      emitAppState('active');
      await flush();

      expect(location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    });
  });
});

describe('entryLocationServicesOff', () => {
  beforeAll(() => {
    useVariant('expo-location', 0);
  });

  /**
   * Scenario: the athlete opens Record for a GPS sport with the phone's location
   * switch off. Android grants the permission anyway and sends no fix; iOS
   * reports the permission denied.
   *
   * Expected behaviour: the entry screen names the switch at once, on both
   * platforms, rather than waiting out the fix timeout and calling the signal
   * weak. When the athlete turns it on and comes back, the watch starts.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    for (const key of Object.keys(appStateListeners)) delete appStateListeners[key];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      event: string,
      listener: (state?: AppStateStatus) => void
    ) => {
      (appStateListeners[event] ??= []).push(listener);
      return {
        remove: () => {
          appStateListeners[event] = appStateListeners[event].filter((l) => l !== listener);
        },
      };
    }) as never);
    location.watchPositionAsync.mockResolvedValue({ remove: jest.fn() } as never);
    location.enableNetworkProviderAsync.mockResolvedValue(undefined);
  });

  afterEach(() => {
    Platform.OS = originalOS;
    jest.useRealTimers();
  });

  describe('Android with the location switch off', () => {
    beforeEach(() => {
      Platform.OS = 'android';
      location.hasServicesEnabledAsync.mockResolvedValue(false);
      location.getForegroundPermissionsAsync.mockResolvedValue(
        permissionEntryLocationServicesOff('granted')
      );
    });

    it('names the switch at once and starts no watch', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      expect(result.current.state).toBe('servicesOff');
      expect(location.watchPositionAsync).not.toHaveBeenCalled();
    });

    it('still names the switch once the wait for a fix has run out', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();
      await act(async () => {
        jest.advanceTimersByTime(GPS_READINESS_TIMEOUT_MS + 1);
      });

      expect(result.current.state).toBe('servicesOff');
    });

    it('turns the switch on from the app and starts the watch', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      location.hasServicesEnabledAsync.mockResolvedValue(true);
      await act(async () => {
        await result.current.turnOnServices();
      });
      await flush();

      expect(location.enableNetworkProviderAsync).toHaveBeenCalledTimes(1);
      expect(result.current.state).toBe('checking');
      expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);
    });

    it('keeps naming the switch when the dialog is refused', async () => {
      location.enableNetworkProviderAsync.mockRejectedValue(new Error('refused'));
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      await act(async () => {
        await result.current.turnOnServices();
      });
      await flush();

      expect(result.current.state).toBe('servicesOff');
      expect(location.watchPositionAsync).not.toHaveBeenCalled();
    });

    it('reads the switch again when the quick settings shade gives focus back', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      location.hasServicesEnabledAsync.mockResolvedValue(true);
      emitAppStateEntryLocationServicesOff('focus');
      await flush();

      expect(result.current.state).toBe('checking');
      expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);
    });
  });

  describe('iOS with Location Services off', () => {
    beforeEach(() => {
      Platform.OS = 'ios';
      location.hasServicesEnabledAsync.mockResolvedValue(false);
      location.getForegroundPermissionsAsync.mockResolvedValue(
        permissionEntryLocationServicesOff('denied')
      );
      location.requestForegroundPermissionsAsync.mockResolvedValue(
        permissionEntryLocationServicesOff('denied')
      );
    });

    it('names the switch rather than a denied permission', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      expect(result.current.state).toBe('servicesOff');
    });

    it('never raises the dialog, which iOS does not have', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      await act(async () => {
        await result.current.turnOnServices();
      });

      expect(location.enableNetworkProviderAsync).not.toHaveBeenCalled();
      expect(result.current.state).toBe('servicesOff');
    });

    it('reads the switch again on the way back from Settings', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      location.hasServicesEnabledAsync.mockResolvedValue(true);
      emitAppStateEntryLocationServicesOff('change', 'active');
      await flush();

      expect(result.current.state).toBe('none');
    });
  });

  describe('the switch on', () => {
    beforeEach(() => {
      location.hasServicesEnabledAsync.mockResolvedValue(true);
      location.getForegroundPermissionsAsync.mockResolvedValue(
        permissionEntryLocationServicesOff('granted')
      );
    });

    it('waits for a fix, then calls the signal weak once the wait runs out', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();
      expect(result.current.state).toBe('checking');

      await act(async () => {
        jest.advanceTimersByTime(GPS_READINESS_TIMEOUT_MS + 1);
      });
      expect(result.current.state).toBe('weak');
    });

    it('counts a switch that cannot be read as on', async () => {
      location.hasServicesEnabledAsync.mockRejectedValue(new Error('unavailable'));
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      expect(result.current.state).toBe('checking');
      expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);
    });

    vaultIt('reads nothing for a sport that records no position', async () => {
      await renderHook(() => useEntryLocation(false));
      await flush();

      expect(location.hasServicesEnabledAsync).not.toHaveBeenCalled();
      expect(location.watchPositionAsync).not.toHaveBeenCalled();
    });
  });
});

describe('entryStaleFix', () => {
  beforeAll(() => {
    useVariant('expo-location', 1);
  });

  /**
   * Scenario: the platform's location watch delivers a cached position taken somewhere else, minutes
   * or hours before, as its first callback, and the entry screen reads saved routes around it.
   *
   * Expected behaviour: a fix older than the freshness window is not used, so no route is offered
   * until a fix taken this session arrives; a fresh one is used.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    location.hasServicesEnabledAsync.mockResolvedValue(true);
    location.getForegroundPermissionsAsync.mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: true,
      expires: 'never',
    } as never);
    location.watchPositionAsync.mockImplementation((async (_options: unknown, cb: never) => {
      deliver = cb;
      return { remove: jest.fn() };
    }) as never);
  });

  describe('the entry fix', () => {
    it('ignores a cached position older than the window and takes the first fresh one', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();

      act(() => deliver(position(47.4, ENTRY_FIX_MAX_AGE_MS + 1_000)));
      expect(result.current.location).toBeNull();

      act(() => deliver(position(46.5, 2_000)));
      expect(result.current.location).toEqual({ latitude: 46.5, longitude: 6.6 });
    });

    it('uses a position exactly inside the window', async () => {
      const { result } = await renderHook(() => useEntryLocation(true));
      await flush();
      act(() => deliver(position(46.5, ENTRY_FIX_MAX_AGE_MS - 1_000)));
      expect(result.current.location).toEqual({ latitude: 46.5, longitude: 6.6 });
    });
  });
});
