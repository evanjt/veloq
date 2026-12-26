// Screen freezing is enabled once this module loads, below the imports.
// Inactive screens do not re-render during navigation while it is on.
import { enableFreeze } from 'react-native-screens';

import { LogBox, AppState, Platform, View } from 'react-native';

import { installGlobalCrashHandler, setCrashScreen } from '@/shared/debug/crashLog';
import { ForcedRenderCrash } from '@/shared/debug/forcedRenderCrash';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Stack, useSegments, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { PaperProvider } from 'react-native-paper';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { configureReanimatedLogger, ReanimatedLogLevel } from 'react-native-reanimated';
import { isRetryableInit, launch, settings } from 'veloqrs';

import { pushCredentialsToEngine, useAuthStore } from '@/shared/app/AuthStore';
import { useUsbWatchSessionSync } from '@/shared/native/usbWatch';
import { seedDemoEngine } from '@/shared/app/seedDemoEngine';
import { handleAppBackground } from '@/composition/appBackground';
import { useAppOrientation } from '@/shared/app/appOrientation';
import { signedOutRouteNeedsLogin } from '@/shared/app/signedOutRoute';
import { useAppLockFeed } from '@/shared/app/useAppLockFeed';
import { useLockCovered, whenFrontUnlocked } from '@/shared/app/appLock';
import { AppLockGate } from '@/composition/AppLockGate';
import { refreshSampleWidgets } from '@/features/home';
import { sweepUnstoredActivities } from '@/features/maps/light';
import { useInteractionPacing } from '@/shared/app/useInteractionPacing';
import {
  isHeatmapEnabled,
  registerMapSurfaceReclaimer,
  registerTileListenerResume,
} from '@/features/maps';
import {
  TrackFetchPill,
  useRouteReoptimisation,
  useRouteSettingsFollowsEngine,
} from '@/features/routes';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { NetworkProvider, pushInteracting } from '@/shared/app/NetworkContext';
import { useResolvedColorScheme } from '@/shared/app/ThemeProvider';
import { NavigationThemeProvider } from '@/shared/app/NavigationThemeProvider';
import { startMemoryPressureListener } from '@/shared/app/memoryPressure';
import { startLanguageFollower } from '@/shared/app/LanguageStore';
import { watchRefusedSettings } from '@/shared/app/refusedSettingNotice';
import {
  registerEngineReclaimer,
  registerImageCacheReclaimer,
  registerQueryCacheReclaimer,
} from '@/shared/app/memoryReclaimers';
import {
  BeneathTopSlot,
  TopSafeAreaProvider,
  useStackHeaderOptions,
} from '@/shared/app/TopSafeAreaContext';
import { QueryProvider, queryClient } from '@/shared/query/QueryProvider';
import {
  SCREEN_HEADERS,
  headerTitleOf,
  largeTitleScreenOptions,
  overMapHeaderOptions,
  screenAnimation,
  screenGestureOptions,
  sheetScreenOptions,
} from '@/shared/app/screenHeaders';
import {
  adoptOwnerlessRecordingBackup,
  adoptOwnerlessRecordings,
  libraryIntervalsAccount,
  RecordingTitle,
  recordingOwnerId,
  resumeHeldRecordingForAthlete,
  RecordingReturnPill,
  WatchLiftOffer,
  installRecordingSession,
  crashRideSource,
  followLiveLiftOnWatch,
  startUploadQueue,
} from '@/features/recording';
import { sensorSessionPort } from '@/features/sensors';
import { formatLocalDate } from '@/shared/time/localDay';
import { onSystemZoneChange, resetTimezoneCache } from '@/shared/time/zone';
import { seedSyncRange } from '@/shared/app/syncRangeSeed';
import { queryKeys } from '@/shared/query/queryKeys';
import { i18n } from '@/i18n';
import { lightTheme, darkTheme, darkColors } from '@/theme';
import {
  ShaderWarmup,
  SyncErrorBanner,
  BottomPillStack,
  BottomTabBar,
  FloatingPillStack,
  NoticeHost,
  DialogHost,
  GlobalErrorBoundary,
  Spinner,
} from '@/shared/ui';
import { DemoBanner } from '@/shared/app/DemoBanner';
import { GlobalDataSync } from '@/composition/GlobalDataSync';
import { EngineInitBanner } from '@/shared/app/EngineInitBanner';
import {
  captureQuarantineReport,
  warnWhenLibraryReplaced,
  runLaunchRestores,
  resumeImportAtLaunch,
  onAppForeground,
  initWebdavConfig,
  MapPreferencesProvider,
  reconcilePushRegistrationOnLaunch,
  reconcilePushRegistrationOnForeground,
  WhatsNewModal,
  GarminAllowPrompt,
  TourReturnPill,
  initialiseNotifications,
  startBackupKeyReminder,
  startPlanReminder,
  dismissLinkWakeNotifications,
  setupNotificationReceivedHandler,
  setupNotificationResponseHandler,
  useWatchCableNotice,
  usePlanExchangeNotices,
  handleInitialNotificationResponse,
  restoreGarminKey,
  remoteLink,
  RemoteLinkBanner,
  syncSectionsToWatch,
  useLinkedSettingsFollowEngine,
  useLinkNoticesFollowEngine,
} from '@/features/settings';
import { takePostEntryRoute } from '@/shared/app/postEntryRoute';
import { getEngine, getRouteDbPath } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { reconsiderFallback } from '@/shared/native/eventFallback';
import { askBackgroundWatchSync } from '@/shared/native/garminWatch';
import {
  runEngineInit,
  startEngineInitRun,
  type EngineInitAttempt,
} from '@/shared/app/engineInitRun';
import {
  DEMO_LIBRARY_SETTING,
  readLibraryIdMirror,
  rememberStoredActivityCount,
  migrateSettingsToSqlite,
  wipeLibrary,
} from '@/shared/storage';
import { launchIdentityAction, completeLaunchIdentity, getLibraryId } from '@/features/auth';

// Registers the background insight task at module scope (required by TaskManager)
import { registerBackgroundNotificationTask } from '@/features/insights';
// Registers each feature's sign-out, wipe and storage-size steps; nothing runs them before it loads.
import '@/composition/lifecycleRegistrations';
import { debug } from '@/shared/debug/debug';
import { retryStartupAreas, startLaunch } from '@/composition/launch';
// Evaluated at launch for its side effect: it holds the native splash, and a
// lazily required module would only run when the splash is released.
// eslint-disable-next-line import/no-duplicates
import '@/shared/app/splash';
// eslint-disable-next-line import/no-duplicates
import { FEED_HOLD_MS, releaseSplash, shouldReleaseSplash } from '@/shared/app/splash';
import { deviceSecretSettled, openLibraryAsync } from '@/shared/storage/routeDbLocation';
import { StartupErrorBanner, type StartupArea } from '@/shared/ui/StartupErrorBanner';
import { rootScreenLayout } from '@/shared/ui/rootScreenLayout';
import { ReduceMotionSync } from '@/shared/ui/reduceMotion';

const log = debug.create('RootLayout');
enableFreeze(true);
if (!__DEV__) {
  // Keep production logs quieter without hiding warnings while developing.
  LogBox.ignoreLogs(['Require cycle:', 'Sending `onAnimatedValueUpdate`']);
}

installGlobalCrashHandler();

// Reanimated's strict mode warns about shared values read during render. Strict
// mode is off, so only Reanimated errors are logged.
configureReanimatedLogger({ level: ReanimatedLogLevel.error, strict: false });

/**
 * Every stack screen has the tab group under it. A cold link (a notification, a
 * widget, a Live Activity) would otherwise open its screen as the only route,
 * so back on Android leaves the app and iOS draws no back control.
 */
export const unstable_settings = { initialRouteName: '(tabs)' };

/** The join of the linked rooms waiting for Veloq to be in front and unlocked. */
let cancelFrontJoin: (() => void) | null = null;

/**
 * Join the linked rooms once Veloq is in front and unlocked, and not while a lock screen covers it.
 * `afterJoin` runs once they are joined.
 */
function joinLinkedRooms(afterJoin?: () => void): void {
  cancelFrontJoin?.();
  cancelFrontJoin = whenFrontUnlocked(() => {
    // The relay signs with the device secret, so it waits for the hand-over.
    void deviceSecretSettled().then(() => {
      if (cancelFrontJoin === null) return;
      remoteLink.foreground();
      afterJoin?.();
    });
  });
}

/** Leave the linked rooms, and cancel a join still waiting for the unlock. */
function leaveLinkedRooms(): void {
  cancelFrontJoin?.();
  cancelFrontJoin = null;
  remoteLink.background();
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const routeParts = useSegments();
  const router = useRouter();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  // Where this launch's library stands for the redirect off the login screen:
  // `settled` once its identity is known, `unopened` once there is no library
  // to settle (no engine, no path, or an init that gave up). Only `pending`
  // holds the athlete on the login screen.
  const launchIdentityRef = useRef<'pending' | 'settled' | 'unopened'>('pending');
  const [identitySettledRun, setIdentitySettledRun] = useState(0);
  const athleteId = useAuthStore((s) => s.athleteId);
  const authMethod = useAuthStore((s) => s.authMethod);
  // The held ride is named by the library's id, which the engine reports only once it is open.
  const engineReadyNonce = useEngineStatus((s) => s.readyNonce);
  const heldRideChecked = useRef<string | null>(null);
  const initialiseRange = useSyncDateRange((s) => s.initialiseRange);

  // The widgets draw the sample library while nobody is signed in, so a sign-out
  // and demo entry write it, and a sign-in replaces it at the first sync after.
  // Held until the credentials are read: before that the athlete may be signed in.
  useEffect(() => {
    if (isLoading) return;
    refreshSampleWidgets();
  }, [isLoading, authMethod]);

  useEffect(() => {
    setCrashScreen(routeParts.join('/') || 'root');
  }, [routeParts]);

  useEffect(() => {
    const reclaimers = [
      registerQueryCacheReclaimer(),
      registerImageCacheReclaimer(),
      registerEngineReclaimer(),
      registerMapSurfaceReclaimer(),
    ];
    const stop = startMemoryPressureListener();
    return () => {
      stop();
      for (const off of reclaimers) off();
    };
  }, []);

  // The phone's language, and the platform's per-app one, can change while the
  // app is in the background.
  useEffect(() => startLanguageFollower(), []);
  useEffect(() => watchRefusedSettings(), []);

  // A long stay in the background can take the tile listener's sockets.
  useEffect(() => registerTileListenerResume(), []);

  // Trigger route re-detection when sync date range expands
  useRouteReoptimisation();

  // A linked browser can change the detection settings this store hydrated once.
  useRouteSettingsFollowsEngine();

  // Theme, units and primary sport can be written by a linked browser too.
  useLinkedSettingsFollowEngine();

  // A linked computer can unlink itself while the phone is on any screen.
  useLinkNoticesFollowEngine();

  // Initialise Rust route engine with persistent storage when authenticated
  // Data persists in SQLite - GPS tracks, routes, sections load instantly
  const setEngineInitFailed = useEngineStatus((s) => s.setInitFailed);
  const setLibraryOpening = useEngineStatus((s) => s.setLibraryOpening);
  const setEngineInitFailureReason = useEngineStatus((s) => s.setInitFailureReason);
  const setEngineStorageShortfall = useEngineStatus((s) => s.setStorageShortfall);
  const engineRetryNonce = useEngineStatus((s) => s.retryNonce);
  const markEngineReady = useEngineStatus((s) => s.markEngineReady);
  useEffect(() => {
    const run = startEngineInitRun();
    launchIdentityRef.current = 'pending';
    const settleLaunchIdentity = (state: 'settled' | 'unopened') => {
      launchIdentityRef.current = state;
      setLibraryOpening(false);
      setIdentitySettledRun((previous) => previous + 1);
    };
    if (isAuthenticated) {
      const engine = getEngine();
      if (!engine) {
        settleLaunchIdentity('unopened');
      } else {
        const dbPath = getRouteDbPath();
        if (!dbPath) {
          if (__DEV__) {
            console.warn('[Engine] Cannot initialise - document directory not available.');
          }
          settleLaunchIdentity('unopened');
          return () => run.cancel();
        }

        /**
         * Everything launch does once the library on disk is known to belong to
         * the athlete who signed in. The launch sync, the elevation backfill and
         * the detector cutover all write with their credentials, so none of it
         * may run before that is settled. `completeLaunchIdentity` is the gate.
         */
        const afterInit = () => {
          // A chain the athlete abandoned by tapping retry must not reach this
          // block: two of them ask the backfill and cutover questions twice.
          if (!run.live) return;
          setEngineInitFailed(false);
          setEngineInitFailureReason(null);
          setEngineStorageShortfall(null);
          // Effects mounted below this one ran while the handle was null.
          // The bump is what lets them try again, the launch sync first.
          markEngineReady();
          reconsiderFallback();
          // The name translations, the heatmap toggle and the stats the date
          // range opens from, in one call. These were separate round trips
          // through the binding before first paint, and each one a place a sync
          // page write could hold the launch behind the engine's write lock.
          const launchInput = {
            routeWord: i18n.t('routes.routeWord'),
            sectionWord: i18n.t('routes.sectionWord'),
            heatmapEnabled: isHeatmapEnabled(),
          };
          let stats: ReturnType<typeof launch.launchData>;
          try {
            stats = launch.launchData(launchInput);
          } catch (error) {
            console.warn('[Engine] Launch data failed:', engineErrorTag(error) ?? error);
          }
          settleLaunchIdentity('settled');
          // No count is not a count of 0: the login screen reads 0 in this mirror
          // as no library on the device, so a failed read leaves the last one.
          if (stats)
            rememberStoredActivityCount(stats.libraryCount, stats.holdsAthleteData).catch(() => {});
          // A library filled from files is named by its own id alone, and the
          // login screen it is left for on a cold start reads that id from the
          // mirror this read writes.
          getLibraryId().catch(() => {});
          if (__DEV__) {
            log.log(
              `[Engine] Initialised with persistent storage: ${stats?.activityCount ?? 0} cached activities`
            );
          }
          // Migrate AsyncStorage preferences to SQLite (idempotent). The launch ran it
          // already; this covers a library opened or wiped and reopened here.
          migrateSettingsToSqlite().catch(() => {});
          // Load WebDAV credentials into memory cache
          initWebdavConfig().catch(() => {});
          // AuthStore.initialise() usually runs before the engine exists, so
          // its credential push was a no-op. Repeat it now the engine is up.
          pushCredentialsToEngine();
          // An import a kill ended goes on from its next entry, before the launch pull
          // can start a Garmin pass in the one importer's place.
          resumeImportAtLaunch();
          // The Garmin key lives in the keychain; the engine holds it in memory.
          restoreGarminKey().catch(() => {});
          // A launch that finds nobody signed in writes the sample the engine
          // could not compose while it was closed.
          refreshSampleWidgets();
          // The engine uploads and sweeps the recording queue itself; it is
          // started behind the credential so its first sweep can read back.
          void startUploadQueue();
          // Demo mode reads the same tables as live mode, so the fixtures
          // have to be in SQLite before any screen queries the engine.
          if (useAuthStore.getState().isDemoMode) {
            seedDemoEngine();
          } else {
            // A library not yet filled stores nothing to compare with, and
            // sweeping against it would drop a restored backup's cameras.
            if (stats && stats.libraryCount > 0) {
              void sweepUnstoredActivities(
                (heldIds) =>
                  launch.launchData({ ...launchInput, heldIds })?.unstoredCandidateIds ?? []
              ).catch(() => {});
            }
            // The count is read before the launch sync stores any, so an
            // empty library is offered a backup it can see.
            // libraryCount, not activityCount: indoor activities have no GPS row. An
            // unread count offers nothing.
            const launchCount = stats ? stats.libraryCount : null;
            runLaunchRestores(launchCount, i18n.t, () => run.live).catch(() => {});
          }
          // Initialise SyncDateRangeStore from engine's actual cached data
          if (seedSyncRange(stats, initialiseRange) && __DEV__) {
            log.log(
              `[SyncDateRange] Initialised from engine window: ${stats?.activityWindowOldest}`
            );
          }
        };

        // Set when the launch wipe rejects, so giving up names the wipe.
        let wipeRejected = false;

        const attemptInit = async (attempt: number): Promise<EngineInitAttempt> => {
          // Read before the open: a later `getLibraryId` rewrites the mirror.
          const mirroredLibraryId = await readLibraryIdMirror();
          if (await openLibraryAsync(engine, dbPath)) {
            // The run can end while an upgrade runs (a sign-out, a retry). Nothing
            // below may then reach the athlete's identity or a wipe.
            if (!run.live) return 'failed';
            warnWhenLibraryReplaced(mirroredLibraryId, captureQuarantineReport());
            // An older build's crash backups go to this library's own id, read
            // before the identity check below can wipe it. A demo library is the
            // one that check wipes, and its id goes with the wipe, so nothing
            // is adopted into it.
            await adoptOwnerlessRecordingBackup(async () => {
              if (settings.getSetting(DEMO_LIBRARY_SETTING) === '1') return null;
              return getLibraryId();
            }, libraryIntervalsAccount);
            // The rides an older build kept in AsyncStorage join the library.
            await adoptOwnerlessRecordings();
            // A library another real account last synced for is kept whole.
            // Demo data left over after a force-quit is wiped and re-opened so
            // the new identity starts from a clean slate.
            // A failed read is not an absent marker: proceeding on it would sync
            // one athlete's credentials into the demo fixtures.
            let demoLibrary: boolean;
            try {
              demoLibrary = settings.getSetting(DEMO_LIBRARY_SETTING) === '1';
            } catch {
              return 'failed';
            }
            const credentialsAthleteId = useAuthStore.getState().athleteId;
            const action = launchIdentityAction(
              demoLibrary,
              credentialsAthleteId,
              useAuthStore.getState().authMethod
            );
            if (action !== 'proceed' && __DEV__) {
              log.log(`[Engine] Demo library under ${credentialsAthleteId}, ${action}`);
            }
            const settled = await completeLaunchIdentity(action, {
              // The wipe runs on a Rust thread, so the re-open has to follow it
              // rather than race it. It takes the other athlete's files with
              // the tables, the decisions zip among them.
              wipe: async () => {
                try {
                  await wipeLibrary();
                } catch (error) {
                  wipeRejected = true;
                  throw error;
                }
              },
              reopen: async () => {
                const opened = await openLibraryAsync(engine, dbPath);
                if (opened) captureQuarantineReport();
                return opened;
              },
              proceed: afterInit,
            });
            if (settled) return 'settled';
          }
          if (__DEV__) {
            console.warn(`[Engine] Init attempt ${attempt + 1} failed`);
          }
          return 'failed';
        };

        // Only a held file lifts on its own: a database from a newer build and
        // a directory nothing can be written to answer the same way in 500 ms,
        // so the athlete waits a second to be told what they could have been
        // told at once.
        setLibraryOpening(true);
        void runEngineInit(run, {
          attempt: attemptInit,
          retryable: () => !wipeRejected && isRetryableInit(engine.initOutcome()),
          giveUp: () => {
            if (__DEV__) {
              console.warn(`[Engine] Persistent init failed for path: ${dbPath}`);
            }
            setEngineInitFailureReason(wipeRejected ? 'wipeFailed' : engine.initOutcome());
            setEngineStorageShortfall(engine.initStorageShortfall());
            setEngineInitFailed(true);
            // Nothing will settle this library's identity now, so the athlete
            // is taken to the init banner rather than held here.
            settleLaunchIdentity('unopened');
          },
        });
      }
    }
    return () => {
      run.cancel();
      setLibraryOpening(false);
    };
  }, [
    isAuthenticated,
    initialiseRange,
    setEngineInitFailed,
    setLibraryOpening,
    setEngineInitFailureReason,
    setEngineStorageShortfall,
    engineRetryNonce,
    markEngineReady,
  ]);

  // Reset infinite activities query when the date rolls over while backgrounded.
  // initialPageParam is computed at render time with today's date, but the feed tab
  // stays mounted (enableFreeze). If the app was opened yesterday, refetch() would
  // still query with yesterday's date, missing today's activities.
  const lastForegroundDateRef = useRef(formatLocalDate(new Date()));

  const rollOverDay = useCallback(() => {
    const today = formatLocalDate(new Date());
    if (today !== lastForegroundDateRef.current) {
      lastForegroundDateRef.current = today;
      queryClient.resetQueries({
        queryKey: queryKeys.activities.infinite.all,
      });
    }
  }, []);

  // The runtime caches the zone offset, so it is read again before the day is.
  const onZoneMayHaveMoved = useCallback(() => {
    resetTimezoneCache();
    rollOverDay();
  }, [rollOverDay]);

  useEffect(() => onSystemZoneChange(onZoneMayHaveMoved), [onZoneMayHaveMoved]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        handleAppBackground();
        leaveLinkedRooms();
      }
      if (state === 'active') {
        onAppForeground();
        // A lift the watch can still change takes its link back once the app is in front.
        followLiveLiftOnWatch();
        // The watch takes what it is still owed, by the sync that runs once Veloq closes.
        if (Platform.OS === 'android') askBackgroundWatchSync();
        // Coming to front joins every linked room, so the fallback entry is done.
        joinLinkedRooms(() => void dismissLinkWakeNotifications());
        onZoneMayHaveMoved();

        void reconcilePushRegistrationOnForeground();
      }
    });
    return () => sub.remove();
  }, [onZoneMayHaveMoved]);

  useEffect(() => {
    if (isLoading) return undefined;

    const inLoginScreen = routeParts.includes('login' as never);

    if (!isAuthenticated && signedOutRouteNeedsLogin(routeParts)) {
      // Defer navigation so Android finishes the current render pass before
      // the tab navigator is torn down. Without this delay, Android crashes
      // with NullPointerException in ViewGroup.dispatchGetDisplayList.
      // The screens a cold link opened over the tab group are popped first, and
      // the pass that runs on the tab group replaces it, so the login screen is
      // the only route and back from it leaves the app. Issued together, the
      // replace is resolved against the stack before the pop.
      const onTabs = routeParts[0] === '(tabs)';
      const timer = setTimeout(() => {
        if (!onTabs && router.canGoBack()) router.dismissAll();
        else router.replace('/login');
      }, 100);
      return () => clearTimeout(timer);
    } else if (isAuthenticated && inLoginScreen) {
      if (launchIdentityRef.current === 'pending') return undefined;
      // The root layout seats the tab group under the login screen of a cold
      // start, so the way in returns to it rather than stacking a second one.
      const enterApp = () => {
        router.dismissTo('/');
        // A destination the sign-in screen asked for opens over the tabs.
        const next = takePostEntryRoute();
        if (next) setTimeout(() => router.push(next), 0);
      };
      // Authenticated but on login screen - redirect to main app
      enterApp();
    }
    return undefined;
  }, [isAuthenticated, isLoading, identitySettledRun, routeParts, router]);

  // Keyed on the library's owner rather than the account, so a files library with
  // no account resumes too, and a sign-in to the same library does not reset a live ride.
  useEffect(() => {
    const owner = isAuthenticated ? recordingOwnerId() : null;
    if (!owner) {
      heldRideChecked.current = null;
      return;
    }
    if (routeParts.includes('login' as never) || heldRideChecked.current === owner) return;
    heldRideChecked.current = owner;
    // The ride takes the place of a screen a cold link opened, and is pushed over
    // the tab group, which a replace would take the place of.
    const overStackScreen = routeParts.length > 0 && routeParts[0] !== '(tabs)';
    void resumeHeldRecordingForAthlete(owner).then((route) => {
      if (!route || recordingOwnerId() !== owner) return;
      if (overStackScreen) router.replace(route);
      else router.push(route);
    });
  }, [athleteId, authMethod, engineReadyNonce, isAuthenticated, routeParts, router]);

  const interactionTouch = useInteractionPacing(pushInteracting);
  // Under the lock screen the app stays mounted and out of reach of a screen reader.
  const lockCovered = useLockCovered();

  if (isLoading) {
    return (
      <View
        testID="auth-loading"
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: darkColors.surfacePage,
        }}
      >
        <Spinner size="large" color={darkColors.actionLink} label={i18n.t('common.loading')} />
      </View>
    );
  }

  return (
    <View
      style={{ flex: 1 }}
      {...interactionTouch}
      accessibilityElementsHidden={lockCovered}
      importantForAccessibility={lockCovered ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </View>
  );
}

function RootStack({ children }: { children: React.ReactNode }) {
  const headerOptions = useStackHeaderOptions();
  return (
    <Stack
      screenLayout={rootScreenLayout}
      screenOptions={{
        // The iOS edge swipe. Android's back key and gesture are not
        // governed by this, and a screen that must hold back does it
        // with useBackIntercept.
        gestureEnabled: true,
        gestureDirection: 'horizontal',
        ...headerOptions,
      }}
    >
      {children}
    </Stack>
  );
}

// At module load, not in an effect: the effect waits on the first render under
// the providers, which can be a frame or two later.
const launched = startLaunch();

export default function RootLayout() {
  const [appReady, setAppReady] = useState(false);
  const [startupError, setStartupError] = useState<StartupArea[] | null>(null);
  const colorScheme = useResolvedColorScheme();
  const isDark = colorScheme === 'dark';
  const theme = isDark ? darkTheme : lightTheme;
  const { t } = useTranslation();
  useAppOrientation();
  const lockCovered = useAppLockFeed();

  useEffect(() => {
    let mounted = true;
    const initialise = async () => {
      try {
        const areas = await launched;
        if (!mounted) return;
        if (areas) setStartupError(areas);
      } finally {
        if (mounted) setAppReady(true);
      }
    };
    void initialise();
    return () => {
      mounted = false;
    };
  }, []);

  const authLoading = useAuthStore((s) => s.isLoading);
  const signedIn = useAuthStore((s) => s.isAuthenticated || s.isDemoMode);
  useEffect(() => {
    const gate = { appReady, authLoading, signedIn, feedSettled: false };
    if (shouldReleaseSplash(gate)) {
      releaseSplash();
      return undefined;
    }
    if (!appReady || authLoading) return undefined;
    // The feed releases the splash itself once its first read settles. This
    // bound keeps a read that never settles from holding the launch screen.
    const timer = setTimeout(releaseSplash, FEED_HOLD_MS);
    return () => clearTimeout(timer);
  }, [appReady, authLoading, signedIn]);

  useUsbWatchSessionSync();
  useWatchCableNotice();
  usePlanExchangeNotices();

  // Set up notification handlers once on mount
  useEffect(() => {
    initialiseNotifications();
    registerBackgroundNotificationTask();
    const stopKeyReminder = startBackupKeyReminder();
    const stopPlanReminder = startPlanReminder();
    const receivedSub = setupNotificationReceivedHandler();
    const responseSub = setupNotificationResponseHandler();
    return () => {
      stopKeyReminder();
      stopPlanReminder();
      receivedSub.remove();
      responseSub.remove();
    };
  }, []);

  // Handle cold-start taps - addNotificationResponseReceivedListener misses
  // these on Android because it registers after JS has booted, but the tap
  // intent was already delivered. Gate on appReady so the router is mounted
  // when we call router.push.
  useEffect(() => {
    if (!appReady) return;
    handleInitialNotificationResponse();
  }, [appReady]);

  // The recording session belongs to the store, not to the recording screen, so
  // leaving that screen mid-ride no longer stops the GPS.
  useEffect(() => installRecordingSession(sensorSessionPort), []);

  // The app opens in front, so the linked rooms are joined once the engine can
  // list them; later foregrounds join them from the app-state listener.
  const engineReadyNonce = useEngineStatus((s) => s.readyNonce);
  useEffect(() => {
    if (engineReadyNonce === 0 || AppState.currentState !== 'active') return;
    joinLinkedRooms();
    // The watch link belongs to the lift, so a lift the app was closed in follows it again here
    // rather than when its screen is next opened.
    followLiveLiftOnWatch();
    // A watch screen open in a run takes the sections it is owed as Veloq opens.
    if (Platform.OS === 'android') void syncSectionsToWatch();
  }, [engineReadyNonce]);

  // Re-register push token on app open (refreshes TTL on server)
  // Also retry any failed unregister from a previous session
  useEffect(() => {
    if (!appReady) return;
    reconcilePushRegistrationOnLaunch();
  }, [appReady]);

  // Show minimal loading while initialising
  if (!appReady) return null;

  return (
    <GlobalErrorBoundary rideSource={crashRideSource}>
      <ForcedRenderCrash />
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ReduceMotionSync />
        <QueryProvider>
          <NetworkProvider>
            <TopSafeAreaProvider startupErrorShown={startupError !== null}>
              <MapPreferencesProvider>
                <PaperProvider theme={theme}>
                  <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} animated />
                  <AuthGate>
                    {startupError ? (
                      <StartupErrorBanner
                        areas={startupError}
                        onRetry={() => {
                          void retryStartupAreas(startupError).then(setStartupError);
                        }}
                        onDismiss={() => setStartupError(null)}
                      />
                    ) : null}
                    <SyncErrorBanner />
                    <EngineInitBanner />
                    <GlobalDataSync />
                    <DemoBanner />
                    <RemoteLinkBanner />
                    <WhatsNewModal />
                    <GarminAllowPrompt />
                    <BottomPillStack
                      pills={{
                        recording: <RecordingReturnPill />,
                        watchLift: <WatchLiftOffer />,
                        tour: <TourReturnPill />,
                        trackFetch: <TrackFetchPill />,
                      }}
                    />
                    <ShaderWarmup />
                    <BeneathTopSlot>
                      <NavigationThemeProvider>
                        <RootStack>
                          {Object.entries(SCREEN_HEADERS).map(([name, header]) => (
                            <Stack.Screen
                              key={name}
                              name={name}
                              options={{
                                headerShown: header !== null,
                                title: headerTitleOf(header, t),
                                animation: screenAnimation(name),
                                // An active recording must not be swipeable away on iOS.
                                // The edge swipe runs in the same direction as the
                                // slide-to-unlock track, so a stray palm swipe would
                                // drop the rider out of the screen mid-ride. The screen has
                                // no header: during a ride leaving is the stop flow, and
                                // before one starts the close control is the way off. This
                                // setting is iOS only; the screen holds Android's back
                                // itself while it is locked.
                                gestureEnabled: name !== 'recording/[type]',
                                ...largeTitleScreenOptions(name, Platform.OS),
                                ...sheetScreenOptions(name, Platform.OS, Platform.Version),
                                ...screenGestureOptions(name),
                                ...(header?.overMap && overMapHeaderOptions({ isDark })),
                                ...(name === 'recordings/[id]' && {
                                  headerTitle: () => <RecordingTitle />,
                                }),
                              }}
                            />
                          ))}
                        </RootStack>
                      </NavigationThemeProvider>
                    </BeneathTopSlot>
                    <BottomTabBar />
                    <FloatingPillStack />
                    <NoticeHost />
                  </AuthGate>
                  {/* Beside the stack, never around it: the screens beneath stay mounted. */}
                  <AppLockGate covered={lockCovered} />
                  <DialogHost />
                </PaperProvider>
              </MapPreferencesProvider>
            </TopSafeAreaProvider>
          </NetworkProvider>
        </QueryProvider>
      </GestureHandlerRootView>
    </GlobalErrorBoundary>
  );
}
