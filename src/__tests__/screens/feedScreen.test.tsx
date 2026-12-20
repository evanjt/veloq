import React from 'react';
import { fireEvent, render, screen, waitFor, act, within } from '@testing-library/react-native';
import { SYNC_NOTICE_THRESHOLD_MS } from '@/shared/ui/syncPillVisible';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  FfiSourceKind,
  FfiSyncErrorReason,
  SyncState,
  FfiInitOutcome,
  routesStatus,
  activities,
  FfiSyncStep,
} from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { navigateTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import FeedScreen from '@/app/(tabs)/(feed)';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { Keyboard, StyleSheet } from 'react-native';
import { openLaunchSession } from '../__shared__/launchSession';
import { useDashboardPreferences } from '@/features/settings';
import { CARD_MARGIN } from '@/features/activity/lib/cardLayout';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { offerRestorePrompt } from '@/features/settings/lib/backup/restorePrompt';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { initialiseI18n } from '@/i18n';
import { SyncPill } from '@/shared/ui/SyncPill';
import { formatDateSpan } from '@/shared/format/format';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
}));

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({
      ...jest.requireActual('@/shared/app/navigation'),
      navigateTo: jest.fn(),
    }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/shared/native/syncRefresh', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/syncRefresh', [
    () => ({
      requestSyncRefresh: jest.fn(() => false),
      cancelSyncRefresh: jest.fn(),
    }),
    () => ({
      requestSyncRefresh: jest.fn(),
      cancelSyncRefresh: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/syncRefresh'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/i18nMock').keysExcept({
    'feed.emptyLibrary.pausedBody': (v: { source?: string }) =>
      `feed.emptyLibrary.pausedBody:${v?.source}`,
    'feed.emptyLibrary.emptyBodyHealth': (v: { source?: string }) =>
      `feed.emptyLibrary.emptyBodyHealth:${v?.source}`,
    'feed.filter.importRun': (v: { date?: string }) => `feed.filter.importRun:${v?.date}`,
  })
);

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 40, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      useIsFocused: () => true,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: Object.assign(() => null, { Screen: () => null }),
      router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn() },
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => mockFocused,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: require('../__shared__/nativeHeaderStandIn').Stack,
      useLocalSearchParams: () => mockRouteParams,
      useRouter: () => ({ setParams: mockSetRouteParams, push: jest.fn(), back: jest.fn() }),
    }),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  useTopSafeArea: () => ({ screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
  useWindowInsets: () => ({ top: 40, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        ...require('../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ),
        decodeCoords: () => [],
      }),
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        activities: require('../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
        decodeCoords: () => [],
      }),
    () => require('../__shared__/veloqrsStub').withOverrides({ decodeCoords: () => [] }),
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        settings: require('../__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).settings,
        decodeCoords: () => [],
      }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: jest.fn(),
      isEngineReady: () => true,
      getNativeModule: () => null,
      getRouteDbPath: () => null,
    }),
    () => ({
      getEngine: jest.fn(),
      isEngineReady: () => mockEngineOpen.value,
      getNativeModule: () => null,
      getRouteDbPath: () => null,
    }),
  ])
);

jest.mock('@/features/activity/hooks', () =>
  require('../__shared__/moduleVariants').variants('@/features/activity/hooks', [
    () => ({
      ...jest.requireActual('@/features/activity/hooks'),
      useInfiniteActivities: () => ({
        data: { pages: [[]] },
        isLoading: false,
        isError: false,
        error: null,
        isRefetching: false,
        fetchNextPage: jest.fn(),
        fetchPreviousPage: jest.fn(),
        hasPreviousPage: false,
        isFetchingPreviousPage: false,
        hasNextPage: false,
        isFetchingNextPage: false,
        refetch: jest.fn(),
      }),
    }),
    () => ({
      ...jest.requireActual('@/features/activity/hooks'),
      useInfiniteActivities: () => ({
        data: { pages: [[]] },
        isLoading: false,
        isError: mockFeedRead.isError,
        error: mockFeedRead.isError ? new Error('engine read failed: SQLITE_BUSY') : null,
        isRefetching: false,
        fetchNextPage: jest.fn(),
        fetchPreviousPage: jest.fn(),
        hasPreviousPage: false,
        isFetchingPreviousPage: false,
        hasNextPage: false,
        isFetchingNextPage: false,
        refetch: jest.fn(),
      }),
    }),
    () => ({
      ...jest.requireActual('@/features/activity/hooks'),
      useInfiniteActivities: () => ({
        data: { pages: [[]] },
        isLoading: false,
        isError: false,
        isRefetching: false,
        fetchNextPage: jest.fn(),
        fetchPreviousPage: jest.fn(),
        hasPreviousPage: false,
        isFetchingPreviousPage: false,
        hasNextPage: false,
        isFetchingNextPage: false,
        refetch: jest.fn(),
      }),
    }),
    () => ({
      ...jest.requireActual('@/features/activity/hooks'),
      useInfiniteActivities: () => ({
        data: { pages: [mockActivities] },
        isLoading: false,
        isError: false,
        error: null,
        isRefetching: false,
        fetchNextPage: jest.fn(),
        fetchPreviousPage: jest.fn(),
        hasPreviousPage: false,
        isFetchingPreviousPage: false,
        hasNextPage: false,
        isFetchingNextPage: false,
        refetch: jest.fn(),
      }),
    }),
  ])
);

jest.mock('@/features/insights', () => ({ useInsights: () => ({ insights: [] }) }));

jest.mock('@/features/home/components/SupportCard', () => ({ SupportCard: () => null }));

jest.mock('@/features/home', () =>
  require('../__shared__/moduleVariants').variants('@/features/home', [
    () => ({
      ...jest.requireActual('@/features/settings/stores/summaryCardPreferences'),
      feedEmptyState: jest.requireActual('@/features/home/lib/feedEmptyState').feedEmptyState,
      FeedScreen: jest.requireActual('@/features/home/components/FeedScreen').FeedScreen,
      FeedEmptyLibrary: jest.requireActual('@/features/home/components/FeedEmptyLibrary')
        .FeedEmptyLibrary,
      summaryCardTarget: jest.requireActual('@/features/home/lib/summaryCardTargets')
        .summaryCardTarget,
      summaryCardPhase: jest.requireActual('@/features/home/lib/summaryCardPhase').summaryCardPhase,
      useFeedRefresh: jest.requireActual('@/features/home/hooks/useFeedRefresh').useFeedRefresh,
      useSummaryCardData: () => ({ showSparkline: false, refetch: jest.fn() }),
      useStartupData: () => ({ data: undefined, refresh: jest.fn() }),
      SummaryCard: () => null,
      FeedOffers: jest.requireActual('@/features/home/components/FeedOffers').FeedOffers,
    }),
    () => ({
      ...jest.requireActual('@/features/settings/stores/summaryCardPreferences'),
      feedEmptyState: jest.requireActual('@/features/home/lib/feedEmptyState').feedEmptyState,
      summaryCardTarget: jest.requireActual('@/features/home/lib/summaryCardTargets')
        .summaryCardTarget,
      summaryCardPhase: jest.requireActual('@/features/home/lib/summaryCardPhase').summaryCardPhase,
      useFeedRefresh: jest.requireActual('@/features/home/hooks/useFeedRefresh').useFeedRefresh,
      useSummaryCardData: () => ({ showSparkline: false, refetch: jest.fn() }),
      useStartupData: () => ({ data: undefined, refresh: jest.fn() }),
      SummaryCard: () => null,
      FeedOffers: jest.requireActual('@/features/home/components/FeedOffers').FeedOffers,
      FeedFirstSyncStandby: () => null,
      FeedEmptyLibrary: () => null,
    }),
    () => ({
      ...jest.requireActual('@/features/settings/stores/summaryCardPreferences'),
      feedEmptyState: jest.requireActual('@/features/home/lib/feedEmptyState').feedEmptyState,
      FeedFirstSyncStandby: jest.requireActual('@/features/home/components/FeedFirstSyncStandby')
        .FeedFirstSyncStandby,
      FeedEmptyLibrary: jest.requireActual('@/features/home/components/FeedEmptyLibrary')
        .FeedEmptyLibrary,
      summaryCardTarget: jest.requireActual('@/features/home/lib/summaryCardTargets')
        .summaryCardTarget,
      summaryCardPhase: jest.requireActual('@/features/home/lib/summaryCardPhase').summaryCardPhase,
      useFeedRefresh: jest.requireActual('@/features/home/hooks/useFeedRefresh').useFeedRefresh,
      useSummaryCardData: () => ({ showSparkline: false, refetch: jest.fn() }),
      useStartupData: () => ({ data: undefined, refresh: jest.fn() }),
      SummaryCard: () => null,
      FeedOffers: jest.requireActual('@/features/home/components/FeedOffers').FeedOffers,
    }),
  ])
);

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () => ({
      RecordFAB: () => null,
      PendingUploadsCard: () => null,
    }),
    () => ({
      RecordFAB: () => null,
      PendingUploadsCard: () => {
        const { View: Pinned } = jest.requireActual('react-native');
        return <Pinned testID="stand-in-pending-uploads-card" />;
      },
    }),
  ])
);

jest.mock('@/features/maps/components/TerrainSnapshotWebView', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/maps/components/TerrainSnapshotWebView',
    [
      () => ({
        TerrainSnapshotWebView: () => null,
      }),
      () => {
        const { forwardRef, useImperativeHandle } = jest.requireActual('react');
        return {
          TerrainSnapshotWebView: forwardRef(function MockPool(_props: unknown, ref: unknown) {
            mockPoolMounted();
            useImperativeHandle(ref, () => ({
              requestSnapshot: jest.fn(),
              retryFailed: jest.fn(),
              holdForScroll: mockHoldForScroll,
            }));
            return null;
          }),
        };
      },
    ]
  )
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => ({
        initTerrainPreviewCache: jest.fn(),
      }),
      () => ({
        ...jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
        initTerrainPreviewCache: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/maps/lib/storage/terrainCameraOverrides', () => ({
  initCameraOverrides: jest.fn(),
}));

jest.mock('@/features/activity/components', () => ({ ActivityCard: () => null }));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('../__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => ({ width: 430, height: 932, scale: 3, fontScale: mockFontScale.current }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage/platformRecord', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/storage/platformRecord',
    [
      () => jest.requireActual('@/shared/storage/platformRecord'),
      () => ({ platformRecordUri: () => null }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/webdavConfig', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/webdavConfig',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/webdavConfig'),
      () => ({
        getWebdavConfig: () => ({ url: 'https://example.invalid/backups' }),
        initWebdavConfig: async () => {},
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends'),
      () => ({
        webdavBackend: {
          isAvailable: async () => true,
          listBackups: async () => mockBackups,
        },
        googleDriveBackend: { isAvailable: async () => false, listBackups: async () => [] },
        icloudBackend: { listBackups: async () => [] },
        isIcloudSupported: () => false,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/hooks/useBackup', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useBackup',
    [
      () => jest.requireActual('@/features/settings/hooks/useBackup'),
      () => ({
        confirmLegacyImport: jest.fn(),
        useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/components/WebdavConfigForm', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/components/WebdavConfigForm',
    [
      () => jest.requireActual('@/features/settings/components/WebdavConfigForm'),
      () => ({
        WebdavConfigForm: () => null,
      }),
    ],
    1
  )
);

async function renderFeedAfterSync(
  state: SyncState,
  lastErrorReason: FfiSyncErrorReason | null,
  sources: { kind: FfiSourceKind; enabled: boolean }[] | undefined = undefined,
  failedKind: FfiSourceKind = FfiSourceKind.Intervals,
  resumes?: { kind: FfiSourceKind }
) {
  (getEngine as jest.Mock).mockReturnValue({
    getLibrarySources: () => sources,
    getLibraryState: () => ({
      running: false,
      failed: lastErrorReason === null ? [] : [{ kind: failedKind, reason: lastErrorReason }],
      capabilities: [],
      ...(resumes ? { resumesAtMs: 1, resumesKind: resumes.kind } : {}),
    }),
    getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
    searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
    getSyncStatus: () => ({
      state,
      inFlight: 0,
      completed: 0,
      total: 0,
      lastError: lastErrorReason === null ? undefined : 'sync failed',
      lastErrorReason: lastErrorReason ?? undefined,
    }),
    subscribe: () => () => {},
    getSetting: () => undefined,
  });
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  );
}

const mockFeedRead = { isError: true };

async function renderFeed() {
  (getEngine as jest.Mock).mockReturnValue({
    getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
    searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
    getSyncStatus: () => ({ state: 0, inFlight: 0, completed: 0, total: 0 }),
    subscribe: () => () => {},
  });
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  );
}

const mockEngineOpen = { value: false };

function renderFeedFeedFailedEngine() {
  (getEngine as jest.Mock).mockReturnValue({
    getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
    searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
    getSyncStatus: () => ({ state: 0, inFlight: 0, completed: 0, total: 0 }),
    subscribe: () => () => {},
  });
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  );
}

const mockFontScale = { current: 1 };

async function renderFeedFeedPinnedCardGap(fontScale = 1) {
  mockFontScale.current = fontScale;
  (getEngine as jest.Mock).mockReturnValue({
    getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
    searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
    getSyncStatus: () => ({ state: 0, inFlight: 0, completed: 0, total: 0 }),
    subscribe: () => () => {},
  });
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  openLaunchSession();
  (routesStatus.getRoutesStatusData as jest.Mock).mockReturnValue({
    stream: {
      phase: 'awaiting_consent',
      completed: 0,
      total: 0,
      stored: 0,
      estimateRequests: 400,
      estimateBytes: 120_000_000,
    },
    streamRemaining: 400,
    streamRemainingBytes: 120_000_000,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  );
  const cards = StyleSheet.flatten(screen.getByTestId('home-head-cards').props.style);
  return { cardsBottom: cards.paddingBottom ?? 0 };
}

function drawOrder(): string[] {
  const ids: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const { props, children } = node as { props?: { testID?: string }; children?: unknown };
    if (props?.testID) ids.push(props.testID);
    walk(children);
  };
  walk(screen.toJSON());
  return ids;
}

const mockPoolMounted = jest.fn();

const mockHoldForScroll = jest.fn();

const PENDING_KEY = 'veloq-pending-terrain-snapshots';

const renderFeedFeedSnapshotPoolDefer = async () => {
  (getEngine as jest.Mock).mockReturnValue({
    getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [] }),
    searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
    getSyncStatus: () => ({ state: 0, inFlight: 0, completed: 0, total: 0 }),
    subscribe: () => () => {},
  });
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  );
};

const mockSettings = new Map<string, string>();

let mockBackups: { id: string; timestamp: string; sizeBytes: number; appVersion: string }[] = [];

function renderFeedFeedRestoreOffer() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FeedScreen />
    </QueryClientProvider>
  );
}

let mockFocused = true;

let mockRouteParams: Record<string, string | undefined> = {};

const mockSetRouteParams = jest.fn();

const mockSearchFeedCards = jest.fn((_query: { filters?: { importRun?: number } }) => ({
  cards: [],
  matchedCount: 0,
  hasMore: false,
}));

let mockActivities: { id: string }[] = [];

async function renderFeedDuringFirstSync() {
  (getEngine as jest.Mock).mockReturnValue({
    getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
    searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
    getSyncStatus: () => ({
      state: SyncState.Syncing,
      inFlight: 1,
      completed: 4,
      total: 8,
      step: FfiSyncStep.FirstActivities,
      stepItemsDone: 12,
      stepItemsTotal: 40,
    }),
    getLibrarySources: () => undefined,
    getSetting: () => null,
    subscribe: () => () => {},
  });
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FeedScreen />
      <SyncPill />
    </QueryClientProvider>
  );
}

afterAll(settleVariants);

describe('feedEmptyLibraryCause', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/native/syncRefresh', 0);
    useVariant('expo-router', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/features/home', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: a fresh install whose first sync stored nothing. It was paused,
   * intervals.icu refused the login, the server could not be reached, or the
   * account really holds no activities.
   *
   * Expected behaviour: the feed names the cause with the action that fills it,
   * and never tells an athlete whose sync failed that they have no activities.
   */

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('names an unreachable server and retries the sync', async () => {
    await renderFeedAfterSync(SyncState.Idle, FfiSyncErrorReason.Network);

    expect(screen.getByText('feed.emptyLibrary.failedTitle')).toBeTruthy();
    expect(screen.getByText('emptyState.syncError.reason.network')).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.emptyTitle')).toBeNull();

    await fireEvent.press(screen.getByText('common.retry'));
    expect(requestSyncRefresh).toHaveBeenCalledTimes(1);
  });

  it('sends a refused login to sign in again', async () => {
    await renderFeedAfterSync(SyncState.AuthExpired, FfiSyncErrorReason.Unauthorized);

    expect(screen.getByText('feed.emptyLibrary.authExpiredTitle')).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.emptyTitle')).toBeNull();

    await fireEvent.press(screen.getByText('feed.emptyLibrary.signInAgain'));
    expect(navigateTo).toHaveBeenCalledWith('/login');
  });

  it('says a rate-limited sync is waiting, with nothing to press', async () => {
    await renderFeedAfterSync(SyncState.Idle, FfiSyncErrorReason.RateLimited);

    expect(screen.getByText('feed.emptyLibrary.pausedTitle')).toBeTruthy();
    expect(screen.getByText('emptyState.syncError.reason.rateLimited')).toBeTruthy();
    expect(screen.queryByText('common.retry')).toBeNull();
  });

  it('sends a refused Garmin key to the Garmin connector, not to the login screen', async () => {
    await renderFeedAfterSync(
      SyncState.Idle,
      FfiSyncErrorReason.Unauthorized,
      [{ kind: FfiSourceKind.Garmin, enabled: true }],
      FfiSourceKind.Garmin
    );

    expect(screen.getByText('feed.emptyLibrary.failedTitle')).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.authExpiredTitle')).toBeNull();

    await fireEvent.press(screen.getByText('settings.authGarmin'));
    expect(navigateTo).toHaveBeenCalledWith('/garmin-connector');
  });

  vaultIt('says a paused sync resumes', async () => {
    await renderFeedAfterSync(SyncState.Paused, null);

    expect(screen.getByText('feed.emptyLibrary.pausedTitle')).toBeTruthy();
    expect(screen.getByText('feed.emptyLibrary.pausedBody:sources.kind.intervals')).toBeTruthy();
  });

  vaultIt('names the source that is paused, not intervals.icu', async () => {
    await renderFeedAfterSync(
      SyncState.Idle,
      null,
      [{ kind: FfiSourceKind.Garmin, enabled: true }],
      FfiSourceKind.Intervals,
      { kind: FfiSourceKind.Garmin }
    );

    expect(screen.getByText('feed.emptyLibrary.pausedBody:sources.kind.garmin')).toBeTruthy();
  });

  vaultIt('names Health Connect as where its library comes from', async () => {
    await renderFeedAfterSync(SyncState.Idle, null, [
      { kind: FfiSourceKind.HealthConnect, enabled: true },
    ]);

    expect(
      screen.getByText('feed.emptyLibrary.emptyBodyHealth:sources.kind.healthConnect')
    ).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.addSource')).toBeNull();
  });

  it('tells an account with no activities where they come from and offers to record', async () => {
    useAuthStore.setState({ authMethod: 'oauth' });
    await renderFeedAfterSync(SyncState.Idle, null);

    expect(screen.getByText('feed.emptyLibrary.emptyTitle')).toBeTruthy();
    expect(screen.getByText('feed.emptyLibrary.emptyBody')).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.importFiles')).toBeNull();

    await fireEvent.press(screen.getByText('feed.emptyLibrary.record'));
    expect(navigateTo).toHaveBeenCalledWith('/record');
    useAuthStore.setState({ authMethod: null });
  });

  vaultIt('names Garmin, not intervals.icu, as where a Garmin library comes from', async () => {
    useAuthStore.setState({ authMethod: 'garmin' });
    await renderFeedAfterSync(SyncState.Idle, null);

    expect(screen.getByText('feed.emptyLibrary.emptyBodyGarmin')).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.emptyBody')).toBeNull();
    useAuthStore.setState({ authMethod: null });
  });

  it('names import and recording, and offers a source, for a library of files', async () => {
    useAuthStore.setState({ authMethod: 'files' });
    await renderFeedAfterSync(SyncState.Idle, null, [
      { kind: FfiSourceKind.Files, enabled: true },
      { kind: FfiSourceKind.Phone, enabled: true },
    ]);

    expect(screen.getByText('feed.emptyLibrary.emptyBodyLocal')).toBeTruthy();
    expect(screen.queryByText('feed.emptyLibrary.emptyBody')).toBeNull();

    await fireEvent.press(screen.getByText('feed.emptyLibrary.addSource'));
    expect(navigateTo).toHaveBeenCalledWith('/sheets/add-source');
    useAuthStore.setState({ authMethod: null });
  });

  it('names intervals.icu when the library holds that account beside imported files', async () => {
    await renderFeedAfterSync(SyncState.Idle, null, [
      { kind: FfiSourceKind.Intervals, enabled: true },
      { kind: FfiSourceKind.Files, enabled: true },
    ]);

    expect(screen.getByText('feed.emptyLibrary.emptyBody')).toBeTruthy();
  });
});

describe('feedErrorState', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('expo-router', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 1);
    useVariant('@/features/home', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: the feed's activity read throws an Error whose text is English
   * and built in the engine, or a search matches no activities.
   * Expected behaviour: the error state shows the translated failure line and
   * never the thrown message. A search with no match draws the shared EmptyState.
   */

  it('shows the translated failure line, not the thrown message', async () => {
    mockFeedRead.isError = true;
    await renderFeed();
    expect(screen.getByText('feed.failedToLoad')).toBeTruthy();
    expect(screen.queryByText(/SQLITE_BUSY/)).toBeNull();
  });

  vaultIt('draws the shared empty state for a search that matches nothing', async () => {
    mockFeedRead.isError = false;
    await renderFeed();
    // The search settles on a timer, so a loaded machine must not decide when it lands.
    jest.useFakeTimers();
    try {
      await fireEvent.changeText(screen.getByTestId('native-header-search'), 'nowhere');
      await act(async () => {
        jest.runOnlyPendingTimers();
      });
    } finally {
      jest.useRealTimers();
    }
    await waitFor(() => expect(screen.getByTestId('home-empty-state-title')).toBeTruthy());
    expect(screen.getByTestId('home-empty-state-title').props.children).toMatch(
      /^feed\.noActivitiesFor/
    );
  });

  vaultIt("stacks the search field under the title, clear of the app's own tab bar", async () => {
    mockFeedRead.isError = false;
    await renderFeed();
    expect(screen.getByTestId('native-header-search').props.accessibilityHint).toBe('stacked');
  });
});

describe('feedFailedEngine', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('expo-router', 0);
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/features/home', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: the engine gave up opening, so the feed's read answers with the
   * closed engine's empty default and the library on the device is untouched.
   * Expected behaviour: the feed says the library could not be opened, with the
   * engine's reason and a Retry that re-runs the open, and never says there are
   * no activities.
   */

  beforeEach(() => {
    mockEngineOpen.value = false;
    useEngineStatus.setState({ initFailed: false, initFailureReason: null, retryNonce: 0 });
  });

  it('says why the library could not be opened, not that there are no activities', () => {
    useEngineStatus.setState({ initFailed: true, initFailureReason: FfiInitOutcome.Busy });
    renderFeedFeedFailedEngine();
    expect(screen.queryByText('feed.emptyLibrary.emptyTitle')).toBeNull();
    expect(screen.getByText('engine.initReason.busy')).toBeTruthy();

    fireEvent.press(screen.getByText('common.retry'));
    expect(useEngineStatus.getState().retryNonce).toBe(1);
  });

  vaultIt('keeps the skeletons while the engine is still opening', () => {
    renderFeedFeedFailedEngine();
    expect(screen.queryByText('feed.emptyLibrary.emptyTitle')).toBeNull();
    expect(screen.getByTestId('home-loading-skeletons')).toBeTruthy();
  });

  it('says there are no activities only once the engine is open', () => {
    mockEngineOpen.value = true;
    renderFeedFeedFailedEngine();
    expect(screen.getByText('feed.emptyLibrary.emptyTitle')).toBeTruthy();
  });
});

describe('feedPinnedCardGap', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('expo-router', 0);
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/features/home', 0);
    useVariant('@/features/recording', 1);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: the feed opens with its filter section scrolled exactly past, so the
   * cards above the activities sit at the top of the list.
   * Expected behaviour: the space under the head cards is the space between cards,
   * with the filter section hidden or shown, and the space either side of a shown
   * filter section is the same. Settings is a tab, so the feed draws no way into
   * it, with the summary card on or off.
   *
   * Scenario: the feed shows the summary card and its notices at any text size.
   * Expected behaviour: they are part of the list, below the filter section, and
   * scroll away with the feed like an activity card. The feed opens scrolled past
   * the filter section alone, so the summary card is the first thing on screen, and
   * a search typed into the header opens the list at the filter section.
   *
   * Scenario: the feed shows a card above its activities.
   * Expected behaviour: every head card sits in the one container that insets the
   * column by the activity card's margin, so the cards and the list share one edge.
   */

  describe('feed gap under the head cards', () => {
    vaultIt('leaves the card spacing above the first card', async () => {
      const { cardsBottom } = await renderFeedFeedPinnedCardGap();
      expect(cardsBottom).toBe(CARD_MARGIN);
    });
  });

  describe('feed head card column', () => {
    vaultIt('insets every head card by the activity card margin', async () => {
      await renderFeedFeedPinnedCardGap();
      const cards = screen.getByTestId('home-head-cards');
      expect(StyleSheet.flatten(cards.props.style).paddingHorizontal).toBe(CARD_MARGIN);
      for (const card of ['stand-in-pending-uploads-card']) {
        expect(within(cards).getByTestId(card)).toBeTruthy();
      }
    });
  });

  /** The test ids in the rendered tree, in the order they are drawn. */

  describe.each([1, 2])('feed head cards at font scale %s', (fontScale) => {
    afterEach(() => jest.restoreAllMocks());

    vaultIt('scrolls the cards with the list', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      const list = screen.getByTestId('home-activity-list');
      expect(within(list).getByTestId('home-head-cards')).toBeTruthy();
    });

    vaultIt('opens the list at its first card with nothing scrolled past', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      expect(screen.getByTestId('home-activity-list').props.contentOffset).toBeUndefined();
    });

    vaultIt('draws no filter panel while nothing is set and it is shut', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      expect(screen.queryByTestId('home-filter-panel')).toBeNull();
    });

    it('carries the jobs mark in the title bar and no filter button beside it', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      expect(drawOrder()).toContain('background-jobs-header-item');
      expect(screen.queryByTestId('home-filter-button')).toBeNull();
    });

    vaultIt('pins the filter panel above the list, outside it', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      await fireEvent(screen.getByTestId('native-header-search'), 'focus');

      const panel = screen.getByTestId('home-filter-panel');
      const list = screen.getByTestId('home-activity-list');
      expect(within(list).queryByTestId('home-filter-panel')).toBeNull();
      const order = drawOrder();
      expect(order.indexOf('home-filter-panel')).toBeLessThan(order.indexOf('home-activity-list'));
      expect(panel).toBeTruthy();
    });

    it('reads the filter ranges only once the filter panel opens', async () => {
      (activities.getFeedFilterBounds as jest.Mock).mockClear();
      await renderFeedFeedPinnedCardGap(fontScale);
      expect(activities.getFeedFilterBounds).not.toHaveBeenCalled();
      await fireEvent(screen.getByTestId('native-header-search'), 'focus');
      await waitFor(() => expect(activities.getFeedFilterBounds).toHaveBeenCalled());
    });

    it('opens the panel when the search field takes focus and shuts it when search closes', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      await fireEvent(screen.getByTestId('native-header-search'), 'focus');
      expect(screen.getByTestId('home-filter-panel')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('native-header-search-close'));
      expect(screen.queryByTestId('home-filter-panel')).toBeNull();
    });

    it('shuts the panel on submit and keeps the name as a chip', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      const field = screen.getByTestId('native-header-search');
      await fireEvent(field, 'focus');
      await fireEvent.changeText(field, 'hill');
      await fireEvent(field, 'submitEditing');
      expect(screen.queryByTestId('home-filter-run')).toBeNull();
      expect(screen.getByTestId('home-filter-chip-name')).toBeTruthy();
    });

    vaultIt(
      'leaves the open panel open when the list is dragged or the keyboard hides',
      async () => {
        const keyboardHideListeners = jest.spyOn(Keyboard, 'addListener');
        await renderFeedFeedPinnedCardGap(fontScale);
        await fireEvent(screen.getByTestId('native-header-search'), 'focus');
        await fireEvent.press(screen.getByTestId('home-filter-run'));

        await fireEvent(screen.getByTestId('home-activity-list'), 'scrollBeginDrag');

        expect(screen.getByTestId('home-filter-run')).toBeTruthy();
        expect(screen.queryByTestId('home-filter-chip-sport-run')).toBeNull();

        // A drag dismisses the keyboard when one is up, and the platform reports that
        // as a hide, so the hide must not close the panel either.
        await act(() => {
          keyboardHideListeners.mock.calls
            .filter(([name]) => name === 'keyboardDidHide')
            .forEach(([, listener]) => listener(null as never));
        });
        expect(screen.getByTestId('home-filter-run')).toBeTruthy();
      }
    );

    vaultIt('clears one filter from its chip and drops the panel once none is left', async () => {
      await renderFeedFeedPinnedCardGap(fontScale);
      await fireEvent(screen.getByTestId('native-header-search'), 'focus');
      await fireEvent.press(screen.getByTestId('home-filter-run'));
      await fireEvent.press(screen.getByTestId('native-header-search-close'));

      await fireEvent.press(screen.getByTestId('home-filter-chip-sport-run-clear'));

      expect(screen.queryByTestId('home-filter-panel')).toBeNull();
    });
  });

  describe('feed settings control', () => {
    const initial = useDashboardPreferences.getState().summaryCard;
    afterEach(() => useDashboardPreferences.setState({ summaryCard: initial }));

    vaultIt.each([false, true])(
      'draws no way into Settings with the summary card %s, since Settings is a tab',
      async (enabled) => {
        useDashboardPreferences.setState({ summaryCard: { ...initial, enabled } });
        await renderFeedFeedPinnedCardGap();
        expect(screen.queryByLabelText('navigation.settings')).toBeNull();
        expect(screen.queryByLabelText('common.openSettings')).toBeNull();
      }
    );
  });

  describe('feed list under the native header', () => {
    it('lets iOS inset the list by the header and its search field', async () => {
      await renderFeedFeedPinnedCardGap();
      const list = screen.getByTestId('home-activity-list');
      expect(list.props.contentInsetAdjustmentBehavior).toBe('automatic');
    });
  });
});

describe('feedImportRun', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('expo-router', 4);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/features/home', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: a link from an import result opens the feed with its route naming
   * the import run, and the athlete clears that narrowing from its chip.
   *
   * Expected behaviour: the feed reads the engine over the whole library with that
   * run, names it in a chip by the day the import began, and the route parameter
   * is spent so a return to the feed does not narrow it again. The chip's cross
   * clears that run alone and the engine read drops it.
   */

  const IMPORT_DAY = formatDateSpan('2026-03-04', null);
  const importHistory = [
    {
      runId: 7,
      startedAt: new Date(2026, 2, 4, 12).getTime() / 1000,
      confirmed: true,
      state: 0,
      origin: 0,
      scanned: {},
      outcomes: {},
    },
  ];

  function renderImportRunFeed() {
    (getEngine as jest.Mock).mockReturnValue({
      getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
      getFeedFilterBounds: () => undefined,
      getFeedDateSpan: () => undefined,
      getLibrarySources: () => [],
      getLibraryState: () => ({ running: false, failed: [], capabilities: [] }),
      getSyncStatus: () => ({ state: 0, inFlight: 0, completed: 0, total: 0 }),
      getSetting: () => undefined,
      importHistory: () => importHistory,
      searchFeedCards: mockSearchFeedCards,
      subscribe: () => () => {},
    });
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <FeedScreen />
      </QueryClientProvider>
    );
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockRouteParams = { importRun: '7' };
  });

  afterEach(() => {
    jest.useRealTimers();
    mockRouteParams = {};
  });

  it('opens narrowed to the run the route names, and reads the engine with it', async () => {
    await renderImportRunFeed();

    expect(mockSearchFeedCards).toHaveBeenLastCalledWith(
      expect.objectContaining({ filters: expect.objectContaining({ importRun: 7 }) })
    );
    expect(screen.getByText(`feed.filter.importRun:${IMPORT_DAY}`)).toBeTruthy();
    expect(mockSetRouteParams).toHaveBeenCalledWith({ importRun: undefined });
  });

  it('is cleared with the other filters from the empty filtered feed', async () => {
    await renderImportRunFeed();

    fireEvent.press(screen.getByTestId('home-clear-filters'));

    expect(screen.queryByTestId('home-filter-chip-import')).toBeNull();
  });

  it('clears the run alone from its chip, and the engine read drops it', async () => {
    await renderImportRunFeed();

    const readsBefore = mockSearchFeedCards.mock.calls.length;
    fireEvent.press(screen.getByTestId('home-filter-chip-import-clear'));

    expect(screen.queryByTestId('home-filter-chip-import')).toBeNull();
    for (const [query] of mockSearchFeedCards.mock.calls.slice(readsBefore)) {
      expect(query.filters?.importRun).toBeUndefined();
    }
  });

  /**
   * Scenario: the athlete types five letters into the header search one after another.
   * Expected behaviour: the engine reads the library once, for the finished text, and
   * the field keeps showing what was typed.
   */
  it('reads the engine once for letters typed in quick succession', async () => {
    mockRouteParams = {};
    await renderImportRunFeed();
    const field = screen.getByTestId('native-header-search');
    const readsBefore = mockSearchFeedCards.mock.calls.length;

    for (const text of ['r', 'ri', 'rid', 'ride', 'rides']) {
      await fireEvent.changeText(field, text);
      await act(async () => {
        jest.advanceTimersByTime(40);
      });
    }
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    const reads = mockSearchFeedCards.mock.calls
      .slice(readsBefore)
      .map(([query]) => query as { text?: string; filters?: { text?: string } });
    expect(reads).toHaveLength(1);
    expect(JSON.stringify(reads[0])).toContain('rides');
    expect(screen.getByTestId('native-header-search')).toBe(field);
  });
});

describe('feedSnapshotPoolDefer', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('expo-router', 1);
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 2);
    useVariant('@/features/home', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: an install upgraded from a build that kept a list of activities
   * the background task had ingested still holds that list in AsyncStorage.
   * Expected behaviour: the snapshot pool mounts after its 500 ms defer on every
   * open, whatever the stale list holds.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    mockPoolMounted.mockClear();
    mockHoldForScroll.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('mounts the snapshot pool only after its defer, with a stale pending list stored', async () => {
    await AsyncStorage.setItem(
      PENDING_KEY,
      JSON.stringify([{ activityId: 'i1', timestamp: Date.now() }])
    );
    await renderFeedFeedSnapshotPoolDefer();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(499);
    });
    expect(mockPoolMounted).not.toHaveBeenCalled();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(mockPoolMounted).toHaveBeenCalled();
  });

  /**
   * Scenario: the athlete flings the feed once the pool is up.
   * Expected behaviour: the pool is held from the drag until the fling settles,
   * so no map render starts under the scroll.
   */

  vaultIt('holds the snapshot pool from a drag until its fling settles', async () => {
    await renderFeedFeedSnapshotPoolDefer();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(500);
    });
    const list = screen.getByTestId('home-activity-list');
    const fling = { nativeEvent: { velocity: { x: 0, y: 2 } } };

    await fireEvent(list, 'scrollBeginDrag', fling);
    await fireEvent(list, 'scrollEndDrag', fling);
    await fireEvent(list, 'momentumScrollBegin', fling);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });

    expect(mockHoldForScroll.mock.calls).toEqual([[true], [true]]);

    await fireEvent(list, 'momentumScrollEnd', fling);

    expect(mockHoldForScroll.mock.calls).toEqual([[true], [true], [false]]);
  });
});

describe('feedRestoreOffer', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('expo-router', 2);
    useVariant('veloqrs', 3);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/features/home', 1);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 1);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 1);
    useVariant('@/features/settings/lib/autobackup/backends', 1);
    useVariant('@/features/settings/hooks/useBackup', 1);
    useVariant('@/features/settings/components/WebdavConfigForm', 1);
  });

  /**
   * Scenario: a signed-in athlete opens the app on an empty library and a backup
   * can be seen on their WebDAV server, on the launch the tour also opens on.
   *
   * Expected behaviour: the restore offer is a card on the feed, not a sheet route
   * pushed over the tour. A swipe or a scroll cannot lose it: it stays until it is
   * answered, and once answered no later launch offers it again.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    openLaunchSession(true);
    mockSettings.clear();
    mockBackups = [
      {
        id: 'b1',
        timestamp: '2026-06-08T06:30:00.000Z',
        sizeBytes: 2_400_000,
        appVersion: '0.4.0',
      },
    ];
    (router.push as jest.Mock).mockClear();
    (router.navigate as jest.Mock).mockClear();
    useWhatsNewStore.setState({ launchModal: null, restoreOffer: null });
    (getEngine as jest.Mock).mockReturnValue({
      getActivityHighlightsBundle: () => ({ indicators: [], routeHighlights: [], newGround: [] }),
      searchFeedCards: () => ({ cards: [], matchedCount: 0, hasMore: false }),
      getSyncStatus: () => ({ state: 0, inFlight: 0, completed: 0, total: 0 }),
      subscribe: () => () => {},
      getSetting: (key: string) => mockSettings.get(key) ?? null,
      setSetting: (key: string, value: string) => mockSettings.set(key, value),
    });
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  });

  describe('the restore offer on an empty feed', () => {
    it('renders as a card on the feed and pushes no sheet route', async () => {
      await offerRestorePrompt(0, () => true);
      await renderFeedFeedRestoreOffer();

      expect(screen.getByTestId('restore-offer-card')).toBeTruthy();
      expect(router.push).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('stays through an unmount, since only an answer ends it', async () => {
      await offerRestorePrompt(0, () => true);
      await (await renderFeedFeedRestoreOffer()).unmount();

      await renderFeedFeedRestoreOffer();
      expect(screen.getByTestId('restore-offer-card')).toBeTruthy();
    });

    it('is gone once dismissed, and no later launch offers it', async () => {
      await offerRestorePrompt(0, () => true);
      await renderFeedFeedRestoreOffer();
      await act(async () => {
        await fireEvent.press(screen.getByTestId('restore-offer-dismiss'));
      });
      expect(screen.queryByTestId('restore-offer-card')).toBeNull();

      await offerRestorePrompt(0, () => true);
      expect(useWhatsNewStore.getState().restoreOffer).toBeNull();
    });

    it('is not offered when no backup can be seen', async () => {
      mockBackups = [];
      await offerRestorePrompt(0, () => true);
      await renderFeedFeedRestoreOffer();
      expect(screen.queryByTestId('restore-offer-card')).toBeNull();
    });
  });
});

vaultDescribe('feedFirstSyncOneIndicator', () => {
  beforeAll(() => {
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/native/syncRefresh', 2);
    useVariant('expo-router', 3);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/activity/hooks', 3);
    useVariant('@/features/home', 2);
    useVariant('@/features/recording', 0);
    useVariant('@/features/maps/components/TerrainSnapshotWebView', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/features/settings/hooks/useBackup', 0);
    useVariant('@/features/settings/components/WebdavConfigForm', 0);
  });

  /**
   * Scenario: a fresh install, its library still empty, partway through its first
   * sync. The feed draws its own first-sync view and the floating sync pill counts
   * the same steps above it.
   *
   * Expected behaviour: one indicator. While the feed's first-sync view is on
   * screen the pill steps aside; with the feed on another tab, or once the first
   * activity has landed, the pill shows the rest of the sync.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockFocused = true;
    mockActivities = [];
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** Let the running sync pass the point from which it shows its pill. */
  async function passSyncNoticeThreshold() {
    await act(async () => {
      jest.advanceTimersByTime(SYNC_NOTICE_THRESHOLD_MS);
    });
  }

  it('shows only the first-sync view while the library is empty and the feed is in front', async () => {
    await renderFeedDuringFirstSync();
    await passSyncNoticeThreshold();

    expect(screen.getByTestId('feed-first-sync-standby')).toBeTruthy();
    expect(screen.queryByTestId('sync-progress-pill')).toBeNull();
  });

  it('shows the pill once the first activity has landed', async () => {
    mockActivities = [
      {
        id: 'a1',
        name: 'Harbour loop',
        type: 'Ride',
        start_date_local: '2026-01-02T08:00:00',
      } as unknown as { id: string },
    ];
    await renderFeedDuringFirstSync();
    await passSyncNoticeThreshold();

    expect(screen.queryByTestId('feed-first-sync-standby')).toBeNull();
    expect(screen.getByTestId('sync-progress-pill')).toBeTruthy();
  });

  it('shows the pill while the feed sits on another tab', async () => {
    mockFocused = false;
    await renderFeedDuringFirstSync();
    await passSyncNoticeThreshold();

    expect(screen.getByTestId('sync-progress-pill')).toBeTruthy();
  });

  it('gives the pill back when the feed unmounts', async () => {
    const { unmount } = await renderFeedDuringFirstSync();
    await passSyncNoticeThreshold();
    expect(screen.queryByTestId('sync-progress-pill')).toBeNull();

    await unmount();
    const pill = await render(<SyncPill />);
    await passSyncNoticeThreshold();

    expect(pill.getByTestId('sync-progress-pill')).toBeTruthy();
  });
});
