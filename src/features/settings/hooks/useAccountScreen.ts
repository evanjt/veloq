import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import { useFocusEffect, useIsFocused } from 'expo-router';
import {
  FfiProviderState_Tags,
  FfiSourceKind,
  settings,
  type FfiAccountScreenData,
  type FfiProvider,
} from 'veloqrs';

import {
  APPLE_HEALTH_AVAILABLE,
  HEALTH_CONNECT_AVAILABLE,
  healthConnectInstalled,
} from '@/features/health';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useSyncRetryAtMs, useSyncState } from '@/shared/native/useSyncStatus';

import { useGarminAccountShown } from '../lib/experimental';
import { onGarminConnectorChange } from '../lib/garmin/garminConnector';

/**
 * A held state the dev gallery draws the sources screens from, in place of the engine's read:
 * demo holds no sources, and the gallery has no account to hold them.
 */
export const AccountScreenFixture = createContext<FfiAccountScreenData | undefined>(undefined);

/** How often a Garmin pull that is running or held back is read again, in milliseconds. */
const FOLLOW_MS = 5000;

/**
 * The kinds this build and phone can connect, which the engine cannot know: a
 * demo has no Garmin account, and a health store needs its platform and the
 * build's permissions. Health Connect waits for the phone to say it has it.
 */
function useOfferedKinds(): FfiSourceKind[] | undefined {
  const garmin = useGarminAccountShown();
  // Null until the phone has answered, since the engine reads a health store
  // left out of the kinds as one this phone cannot read.
  const [healthConnect, setHealthConnect] = useState<boolean | null>(() =>
    Platform.OS === 'android' && HEALTH_CONNECT_AVAILABLE ? null : false
  );
  useEffect(() => {
    if (Platform.OS !== 'android' || !HEALTH_CONNECT_AVAILABLE) return;
    // empty-on-error: a phone whose status cannot be read is offered no Health Connect row.
    healthConnectInstalled().then(setHealthConnect, () => setHealthConnect(false));
  }, []);
  const appleHealth = Platform.OS === 'ios' && APPLE_HEALTH_AVAILABLE;

  return useMemo(() => {
    if (healthConnect === null) return undefined;
    return [
      FfiSourceKind.Intervals,
      ...(garmin ? [FfiSourceKind.Garmin] : []),
      FfiSourceKind.Files,
      ...(healthConnect ? [FfiSourceKind.HealthConnect] : []),
      ...(appleHealth ? [FfiSourceKind.AppleHealth] : []),
    ];
  }, [garmin, healthConnect, appleHealth]);
}

/** The connected provider of `kind`, or undefined when the library has none. */
function providerOf(
  data: FfiAccountScreenData | undefined,
  kind: FfiSourceKind
): FfiProvider | undefined {
  return data?.providers.find((provider) => provider.kind === kind);
}

/**
 * The library's providers from the engine's account screen read, the one
 * reader the Settings hub, the account page and Sources share. It is read again
 * when the screen comes back into view, when the sync starts, settles or is
 * held, and when a Garmin key is connected, restored or removed. No engine
 * event announces the Garmin pull, so a running or held one is read on a short
 * timer while the screen is in view. Undefined while the engine cannot answer
 * or the phone has not said whether it has Health Connect.
 */
export function useAccountScreen(): {
  data: FfiAccountScreenData | undefined;
  reload: () => void;
} {
  const fixture = useContext(AccountScreenFixture);
  const offers = useOfferedKinds();
  const authMethod = useAuthStore((s) => s.authMethod);
  const syncState = useSyncState();
  const retryAt = useSyncRetryAtMs();
  const focused = useIsFocused();
  const [asked, reload] = useReducer((n: number) => n + 1, 0);
  const readEngine = useEngineRead(
    ['settings', 'activities'],
    [asked, authMethod, syncState, retryAt]
  );
  const data = useMemo(
    () =>
      readEngine(() => {
        if (!offers) return undefined;
        try {
          return settings.getAccountScreenData(offers);
        } catch {
          // empty-on-error: undefined is "could not answer", which no row reads as no provider.
          return undefined;
        }
      }),
    [readEngine, offers]
  );

  useEffect(() => onGarminConnectorChange(reload), []);

  // The mount has just read, so only a later focus reads again.
  const mounted = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (mounted.current) reload();
      mounted.current = true;
    }, [])
  );

  const garmin = providerOf(data, FfiSourceKind.Garmin)?.state.tag;
  const following =
    focused &&
    (garmin === FfiProviderState_Tags.Reading || garmin === FfiProviderState_Tags.Paused);
  useEffect(() => {
    if (!following) return undefined;
    const timer = setInterval(reload, FOLLOW_MS);
    return () => clearInterval(timer);
  }, [following]);

  return { data: fixture ?? data, reload };
}
