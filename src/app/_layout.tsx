// Enable screen freezing BEFORE any other imports
// This prevents inactive screens from re-rendering during navigation
import { enableFreeze } from 'react-native-screens';

import { LogBox, AppState, Platform, View } from 'react-native';

import { installGlobalCrashHandler, setCrashScreen } from '@/shared/debug/crashLog';
import { ForcedRenderCrash } from '@/shared/debug/forcedRenderCrash';

import { useEffect, useRef, useState } from 'react';
import { Stack, useSegments, useRouter, Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { PaperProvider } from 'react-native-paper';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { configureReanimatedLogger, ReanimatedLogLevel } from 'react-native-reanimated';
// Use legacy API for SDK 54 compatibility (new API uses File/Directory classes)
import { connectivity, isRetryableInit, launch, settings } from 'veloqrs';

import { pushCredentialsToEngine, useAuthStore } from '@/shared/app/AuthStore';
import { seedDemoEngine } from '@/shared/app/seedDemoEngine';
import { handleAppBackground } from '@/shared/app/appBackground';
import { useAppOrientation } from '@/shared/app/appOrientation';
import { refreshSampleWidgets } from '@/features/home';
import { useInteractionPacing } from '@/shared/app/useInteractionPacing';
import { useFormPreferenceAtLaunch } from '@/shared/app/useFormPreferenceAtLaunch';
import {
  isHeatmapEnabled,
  registerMapSurfaceReclaimer,
  registerTileListenerResume,
} from '@/features/maps';
import {
  useEngineStatus,
  useRouteReoptimisation,
  useRouteSettingsFollowsEngine,
} from '@/features/routes';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { NetworkProvider } from '@/shared/app/NetworkContext';
import { useResolvedColorScheme } from '@/shared/app/ThemeProvider';
import { NavigationThemeProvider } from '@/shared/app/NavigationThemeProvider';
import { startMemoryPressureListener } from '@/shared/app/memoryPressure';
import { startLanguageFollower } from '@/shared/app/LanguageStore';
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
  settleOwnerlessAdoptions,
  RecordingTitle,
  resumeHeldRecordingForAthlete,
  RecordingReturnPill,
  installRecordingSession,
  startUploadQueue,
} from '@/features/recording';
import { formatLocalDate } from '@/shared/time/localDay';
import { seedSyncRange } from '@/shared/app/syncRangeSeed';
import { queryKeys } from '@/shared/query/queryKeys';
import { i18n } from '@/i18n';
import { lightTheme, darkTheme, darkColors } from '@/theme';
import {
  ShaderWarmup,
  SyncErrorBanner,
  TrackFetchPill,
  BottomPillStack,
  BottomTabBar,
  FloatingPillStack,
  NoticeHost,
  GlobalErrorBoundary,
  Spinner,
} from '@/shared/ui';
import { DemoBanner } from '@/shared/app/DemoBanner';
import { GlobalDataSync } from '@/shared/app/GlobalDataSync';
import { EngineInitBanner } from '@/shared/app/EngineInitBanner';
import {
  captureQuarantineReport,
  LibraryRebuiltNotice,
  runLaunchRestores,
  resumeImportAtLaunch,
  onAppForeground,
  initWebdavConfig,
  MapPreferencesProvider,
  reconcilePushRegistrationOnLaunch,
  reconcilePushRegistrationOnForeground,
  WhatsNewModal,
  TourReturnPill,
  initialiseNotifications,
  dismissLinkWakeNotifications,
  setupNotificationReceivedHandler,
  setupNotificationResponseHandler,
  handleInitialNotificationResponse,
  restoreGarminKey,
  remoteLink,
  RemoteLinkBanner,
  useExperimental,
} from '@/features/settings';
import { sourceFor } from '@/shared/app/source';
import { takePostEntryRoute } from '@/shared/app/postEntryRoute';
import { getEngine, getRouteDbPath } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { reconsiderFallback } from '@/shared/native/eventFallback';
import { pullGarminNow } from '@/shared/native/garminPull';
import { pullHealthConnect } from '@/features/health';
import { readLibraryCount } from '@/shared/native/libraryCount';
import {
  runEngineInit,
  startEngineInitRun,
  type EngineInitAttempt,
} from '@/shared/app/engineInitRun';
import {
  rememberCachedAthleteId,
  rememberStoredActivityCount,
  migrateSettingsToSqlite,
  wipeLibrary,
} from '@/shared/storage';
import {
  promptAccountMismatch,
  launchIdentityAction,
  completeLaunchIdentity,
  getCachedAthleteId,
  getLibraryId,
  nameLibrary,
} from '@/features/auth';

// Registers the background insight task at module scope (required by TaskManager)
import { registerBackgroundNotificationTask } from '@/features/insights';
import { debug } from '@/shared/debug/debug';
import { initialiseApp, retryStartupAreas } from '@/shared/app/launch';
// Evaluated at launch for its side effect: it holds the native splash, and a
// lazily required module would only run when the splash is released.
// eslint-disable-next-line import/no-duplicates
import '@/shared/app/splash';
// eslint-disable-next-line import/no-duplicates
import { FEED_HOLD_MS, releaseSplash, shouldReleaseSplash } from '@/shared/app/splash';
import { openLibrary } from '@/shared/storage/routeDbLocation';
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

// Suppress Reanimated strict mode warnings from Victory Native charts
// These occur because Victory uses shared values during render (known library behaviour)
configureReanimatedLogger({ level: ReanimatedLogLevel.error, strict: false });

/**
 * Every stack screen has the tab group under it. A cold link (a notification, a
 * widget, a Live Activity) would otherwise open its screen as the only route,
 * so back on Android leaves the app and iOS draws no back control.
 */
export const unstable_settings = { initialRouteName: '(tabs)' };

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

  // A long stay in the background can take the tile listener's sockets.
  useEffect(() => registerTileListenerResume(), []);

  // Trigger route re-detection when sync date range expands
  useRouteReoptimisation();

  // A linked browser can change the detection settings this store hydrated once.
  useRouteSettingsFollowsEngine();

  // Initialise Rust route engine with persistent storage when authenticated
  // Data persists in SQLite - GPS tracks, routes, sections load instantly
  const setEngineInitFailed = useEngineStatus((s) => s.setInitFailed);
  const setEngineInitFailureReason = useEngineStatus((s) => s.setInitFailureReason);
  const setEngineStorageShortfall = useEngineStatus((s) => s.setStorageShortfall);
  const engineRetryNonce = useEngineStatus((s) => s.retryNonce);
  const markEngineReady = useEngineStatus((s) => s.markEngineReady);
  useEffect(() => {
    const run = startEngineInitRun();
    launchIdentityRef.current = 'pending';
    const settleLaunchIdentity = (state: 'settled' | 'unopened') => {
      launchIdentityRef.current = state;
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
        const afterInit = (cachedAthleteId?: string) => {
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
          // The name translations, the heatmap toggle, the athlete id the
          // backup's cross-athlete guard reads, and the stats the date range
          // opens from, in one call. These were five round trips through the
          // binding before first paint, and each one a place a sync page write
          // could hold the launch behind the engine's write lock.
          const athleteId = useAuthStore.getState().athleteId;
          let stats: ReturnType<typeof launch.launchData>;
          try {
            stats = launch.launchData({
              routeWord: i18n.t('routes.routeWord'),
              sectionWord: i18n.t('routes.sectionWord'),
              athleteId,
              heatmapEnabled: isHeatmapEnabled(),
            });
          } catch (error) {
            console.warn('[Engine] Launch data failed:', engineErrorTag(error) ?? error);
          }
          settleLaunchIdentity('settled');
          // No count is not a count of 0: the login screen reads 0 in this mirror
          // as no library on the device, so a failed read leaves the last one.
          if (stats) rememberStoredActivityCount(stats.libraryCount).catch(() => {});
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
          if (athleteId) {
            rememberCachedAthleteId(athleteId).catch(() => {});
          } else if (cachedAthleteId) {
            // Installs from before the mirror existed only have the SQLite
            // setting. Seed the mirror so the login screen can still name
            // whose data is on disk once the engine is down.
            rememberCachedAthleteId(cachedAthleteId).catch(() => {});
          }
          // AuthStore.initialise() usually runs before the engine exists, so
          // its credential push was a no-op. Repeat it now the engine is up.
          pushCredentialsToEngine();
          // An import a kill ended goes on from its next entry, before the Garmin pull below
          // can take the one importer's place.
          resumeImportAtLaunch();
          // The Garmin key lives in the keychain; the engine holds it in memory.
          // With no intervals.icu sync to end in a Garmin pull, a Garmin-only
          // session starts its pull here, once the key is held.
          restoreGarminKey()
            .then(() => {
              if (sourceFor({ authMethod: useAuthStore.getState().authMethod })?.id === 'garmin') {
                pullGarminNow();
              }
            })
            .catch(() => {});
          // A connected Health Connect source is read on every open.
          void pullHealthConnect();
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
            // The count is read before the launch sync stores any, so an
            // empty library is offered a backup it can see.
            const launchCount = stats?.activityCount ?? 0;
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
          if (openLibrary(engine, dbPath)) {
            captureQuarantineReport();
            // An older build's unowned crash backup goes to whoever this library
            // belongs to, read before the identity check below can wipe it.
            await adoptOwnerlessRecordingBackup(getCachedAthleteId);
            // The same for the rides an older build kept in AsyncStorage.
            await adoptOwnerlessRecordings(getCachedAthleteId);
            // Engine holds at most one identity's data at a time. If the cached
            // __athlete_id setting belongs to someone else (different real
            // account, or demo data left over after a force-quit), wipe and
            // re-init so the new identity starts from a clean slate.
            // A failed read is not an absent identity: proceeding on it would sync
            // one athlete's credentials into a library that may be another's.
            let cachedAthleteId: string | undefined;
            try {
              cachedAthleteId = settings.getSetting('__athlete_id');
            } catch {
              return 'failed';
            }
            const credentialsAthleteId = useAuthStore.getState().athleteId;
            const activityCount = readLibraryCount(engine);
            const action = launchIdentityAction(
              cachedAthleteId,
              credentialsAthleteId,
              activityCount
            );
            if (action !== 'proceed' && __DEV__) {
              log.log(
                `[Engine] Identity mismatch (cached=${cachedAthleteId}, credentials=${credentialsAthleteId}), ${action}`
              );
            }
            // A restored library is the athlete's only copy, so it is never
            // wiped without being asked, and nothing launch does runs until the
            // question is answered. An empty engine has nothing to ask about and
            // takes the new identity as it stands.
            const settled = await completeLaunchIdentity(action, {
              // An adopted library keeps every row and takes the signed-in
              // athlete's identity before the launch sync runs under it.
              adopt: () => {
                nameLibrary(credentialsAthleteId as string).catch(() => {});
              },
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
              reopen: () => {
                const opened = openLibrary(engine, dbPath);
                if (opened) captureQuarantineReport();
                return opened;
              },
              ask: () =>
                promptAccountMismatch({
                  storedAthleteId: cachedAthleteId as string,
                  credentialsAthleteId: credentialsAthleteId as string,
                  activityCount,
                }),
              // A wipe took the cached id with it, so only an identity that
              // was already settled has one left to seed the mirror from.
              proceed: () => afterInit(action === 'proceed' ? cachedAthleteId : undefined),
            });
            // `ask-first` is waiting on the athlete rather than failing, and
            // everything else that did not settle failed to re-open, which is
            // the same condition the retry is for.
            if (action === 'ask-first') return 'waiting';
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
    return () => run.cancel();
  }, [
    isAuthenticated,
    initialiseRange,
    setEngineInitFailed,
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

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        handleAppBackground();
        remoteLink.background();
      }
      if (state === 'active') {
        onAppForeground();
        remoteLink.foreground();
        // Coming to front joins every linked room, so the fallback entry is done.
        void dismissLinkWakeNotifications();
        const today = formatLocalDate(new Date());
        if (today !== lastForegroundDateRef.current) {
          lastForegroundDateRef.current = today;
          queryClient.resetQueries({
            queryKey: queryKeys.activities.infinite.all,
          });
        }

        void reconcilePushRegistrationOnForeground();
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (isLoading) return undefined;

    const inLoginScreen = routeParts.includes('login' as never);

    if (!isAuthenticated && !inLoginScreen) {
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
        else router.replace('/login' as Href);
      }, 100);
      return () => clearTimeout(timer);
    } else if (isAuthenticated && inLoginScreen) {
      if (launchIdentityRef.current === 'pending') return undefined;
      // The root layout seats the tab group under the login screen of a cold
      // start, so the way in returns to it rather than stacking a second one.
      const enterApp = () => {
        router.dismissTo('/' as Href);
        // A destination the sign-in screen asked for opens over the tabs.
        const next = takePostEntryRoute();
        if (next) setTimeout(() => router.push(next as Href), 0);
      };
      const engine = getEngine();
      const currentAthleteId = useAuthStore.getState().athleteId;
      // Update athlete ID for this account, only on a library whose identity
      // was settled: an unopened one has nobody to stamp it for.
      if (launchIdentityRef.current === 'settled' && currentAthleteId && engine) {
        let stampedId: string | undefined;
        try {
          stampedId = settings.getSetting('__athlete_id');
        } catch {
          // An unreadable identity is not stamped over: the next launch reads it again.
          enterApp();
          // empty-on-error: an effect's cleanup slot, not a value any screen reads.
          return undefined;
        }
        if (stampedId !== currentAthleteId) {
          // The identity changes only once the adoptions are durably ended; a
          // failed marker write leaves it as it was for the next launch to judge.
          let cancelled = false;
          settleOwnerlessAdoptions().then(
            () => {
              if (cancelled) return;
              nameLibrary(currentAthleteId).catch(() => {});
              enterApp();
            },
            () => {
              if (!cancelled) enterApp();
            }
          );
          return () => {
            cancelled = true;
          };
        }
        nameLibrary(currentAthleteId).catch(() => {});
      }
      // Authenticated but on login screen - redirect to main app
      enterApp();
    }
    return undefined;
  }, [isAuthenticated, isLoading, identitySettledRun, routeParts, router]);

  useEffect(() => {
    if (!isAuthenticated || !athleteId) {
      heldRideChecked.current = null;
      return;
    }
    if (routeParts.includes('login' as never) || heldRideChecked.current === athleteId) return;
    heldRideChecked.current = athleteId;
    // The ride takes the place of a screen a cold link opened, and is pushed over
    // the tab group, which a replace would take the place of.
    const overStackScreen = routeParts.length > 0 && routeParts[0] !== '(tabs)';
    void resumeHeldRecordingForAthlete(athleteId).then((route) => {
      if (!route || useAuthStore.getState().athleteId !== athleteId) return;
      if (overStackScreen) router.replace(route as Href);
      else router.push(route as Href);
    });
  }, [athleteId, isAuthenticated, routeParts, router]);

  const interactionTouch = useInteractionPacing(pushInteracting);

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
    <View style={{ flex: 1 }} {...interactionTouch}>
      {children}
    </View>
  );
}

function pushInteracting(interacting: boolean): void {
  connectivity.setInteracting(interacting);
}

function RootStack({ children }: { children: React.ReactNode }) {
  const headerOptions = useStackHeaderOptions();
  // The form flag lives on the athlete profile, and Home and the widget need it before any screen reads that.
  useFormPreferenceAtLaunch();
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

export default function RootLayout() {
  const [appReady, setAppReady] = useState(false);
  const [startupError, setStartupError] = useState<StartupArea[] | null>(null);
  const colorScheme = useResolvedColorScheme();
  const isDark = colorScheme === 'dark';
  const theme = isDark ? darkTheme : lightTheme;
  const { t } = useTranslation();
  useAppOrientation();

  useEffect(() => {
    let mounted = true;
    const initialise = async () => {
      try {
        const areas = await initialiseApp().catch((error: unknown): StartupArea[] => {
          console.warn('[AppInit] launch rejected:', error);
          return ['other'];
        });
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

  // Set up notification handlers once on mount
  useEffect(() => {
    initialiseNotifications();
    registerBackgroundNotificationTask();
    const receivedSub = setupNotificationReceivedHandler();
    const responseSub = setupNotificationResponseHandler();
    return () => {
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
  useEffect(() => installRecordingSession(), []);

  // The app opens in front, so the linked rooms are joined once the engine can
  // list them; later foregrounds join them from the app-state listener.
  const engineReadyNonce = useEngineStatus((s) => s.readyNonce);
  useEffect(() => {
    if (engineReadyNonce === 0 || AppState.currentState !== 'active') return;
    remoteLink.foreground();
  }, [engineReadyNonce]);

  // Turning the remote link's switch on or off joins or leaves its rooms at once.
  const remoteLinkOn = useExperimental('remoteLink');
  useEffect(() => {
    remoteLink.refresh();
  }, [remoteLinkOn]);

  // Re-register push token on app open (refreshes TTL on server)
  // Also retry any failed unregister from a previous session
  useEffect(() => {
    if (!appReady) return;
    reconcilePushRegistrationOnLaunch();
  }, [appReady]);

  // Show minimal loading while initialising
  if (!appReady) return null;

  return (
    <GlobalErrorBoundary>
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
                    <LibraryRebuiltNotice />
                    <WhatsNewModal />
                    <BottomPillStack
                      pills={{
                        recording: <RecordingReturnPill />,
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
                </PaperProvider>
              </MapPreferencesProvider>
            </TopSafeAreaProvider>
          </NetworkProvider>
        </QueryProvider>
      </GestureHandlerRootView>
    </GlobalErrorBoundary>
  );
}
