import React from 'react';
import { act, render, fireEvent, screen } from '@testing-library/react-native';
import ActivityDetailRoute from '@/app/activity/[id]';
import { activityDetailRead as mockActivityDetailRead } from '../__shared__/activityDetailBundle';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useLocalSearchParams: () => ({ id: 'act-1' }),
      useNavigation: () => mockOwn,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      useLocalSearchParams: () => ({ id: 'act-1' }),
      router: { back: jest.fn(), push: jest.fn(), canGoBack: () => false },
      Stack: Object.assign(() => null, { Screen: () => null }),
    }),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => ({
      withScreenBoundary: (Component: unknown) => Component,
    }),
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
  ])
);

jest.mock('@/features/activity', () =>
  require('../__shared__/moduleVariants').variants('@/features/activity', [
    () => {
      const { Text } = require('react-native');
      return {
        ActivityDetailLoading: () => null,
        loadActivityDetailScreenContent: () =>
          function Content({ transitionSettled }: { transitionSettled: boolean }) {
            return <Text testID="content">{String(transitionSettled)}</Text>;
          },
      };
    },
    () => jest.requireActual('@/features/activity'),
  ])
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/async/useAfterNavigationTransition', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/async/useAfterNavigationTransition',
    [
      () => jest.requireActual('@/shared/async/useAfterNavigationTransition'),
      () => ({
        useAfterNavigationTransition: () => {},
      }),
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

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        useTheme: () => ({ isDark: false, colors: { text: '#000', textSecondary: '#888' } }),
        useMetricSystem: () => true,
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useCacheDays', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/useCacheDays',
    [() => jest.requireActual('@/shared/app/useCacheDays'), () => ({ useCacheDays: () => 90 })],
    1
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/useAthlete',
    [
      () => jest.requireActual('@/shared/app/useAthlete'),
      () => ({ useAthlete: () => ({ data: undefined }) }),
    ],
    1
  )
);

jest.mock('@/shared/debug/renderTimer', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/debug/renderTimer',
    [
      () => jest.requireActual('@/shared/debug/renderTimer'),
      () => ({ logScreenRender: () => () => {} }),
    ],
    1
  )
);

jest.mock('@/shared/ui/MapDetailSkeleton', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/ui/MapDetailSkeleton',
    [
      () => jest.requireActual('@/shared/ui/MapDetailSkeleton'),
      () => {
        const React = require('react');
        const actual = jest.requireActual('@/shared/ui/MapDetailSkeleton');
        return {
          ...actual,
          MapDetailSkeleton: (props: object) => {
            React.useLayoutEffect(() => {
              mockFirstFrameCommitted = true;
            }, []);
            return <actual.MapDetailSkeleton {...props} />;
          },
        };
      },
    ],
    1
  )
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/ui',
    [
      () => jest.requireActual('@/shared/ui'),
      () => {
        const { View } = require('react-native');
        return {
          ScreenSafeAreaView: ({ children, ...props }: { children: React.ReactNode }) => (
            <View {...props}>{children}</View>
          ),
          ChartSkeleton: () => <View testID="chart-skeleton" />,
          ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
          ErrorState: () => null,
          useHeroMapHeight: () => 300,
          Shimmer: () => <View testID="shimmer" />,
          SwipeableTabs: () => null,
        };
      },
    ],
    1
  )
);

jest.mock('@/features/activity/hooks', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/activity/hooks',
    [
      () => jest.requireActual('@/features/activity/hooks'),
      () => ({
        useActivity: () => {
          mockActivityReadCommits.push(mockFirstFrameCommitted);
          return { data: undefined, isLoading: true, bodyStatus: 'pending' };
        },
        useActivityDetailStreams: () => ({ data: undefined, isLoading: true, coordinates: [] }),
        useActivityStreams: () => ({ data: undefined, isLoading: true }),
        useActivityIntervals: (...args: unknown[]) => {
          mockIntervalsIds.push(args[0]);
          return { data: undefined };
        },
        useActivitySectionHighlights: () => ({ routes: new Map(), newGround: new Map() }),
        useSectionOverlays: () => ({ sectionOverlays: [] }),
      }),
    ],
    1
  )
);

jest.mock('@/features/activity/hooks/useActivityDetailData', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/activity/hooks/useActivityDetailData',
    [
      () => jest.requireActual('@/features/activity/hooks/useActivityDetailData'),
      () => ({
        useActivityDetailData: (...args: unknown[]) => {
          mockDetailEnabled.push(args[1]);
          return mockActivityDetailRead();
        },
      }),
    ],
    1
  )
);

jest.mock('@/features/wellness', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/wellness',
    [
      () => jest.requireActual('@/features/wellness'),
      () => ({ useWellnessForDate: () => ({ data: undefined }) }),
    ],
    1
  )
);

jest.mock('@/features/settings/hooks/exportIndex', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/hooks/exportIndex',
    [
      () => jest.requireActual('@/features/settings/hooks/exportIndex'),
      () => ({
        useGpxExport: () => ({ exportGpx: jest.fn(), exporting: false }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useCustomSections', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useCustomSections',
    [
      () => jest.requireActual('@/features/routes/hooks/useCustomSections'),
      () => ({
        useCustomSections: () => ({
          createSection: jest.fn(),
          removeSection: jest.fn(),
          sections: [],
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useRouteMatch', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useRouteMatch',
    [
      () => jest.requireActual('@/features/routes/hooks/useRouteMatch'),
      () => ({
        useRouteMatch: () => ({ routeGroup: null, representativeActivityId: null }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useSectionMatches', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionMatches',
    [
      () => jest.requireActual('@/features/routes/hooks/useSectionMatches'),
      () => ({
        useSectionMatches: () => ({ sections: [], count: 0, isReady: false }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        useRouteSettings: () => ({ settings: {} }),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/DebugStore', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/stores/DebugStore',
    [
      () => jest.requireActual('@/features/settings/stores/DebugStore'),
      () => ({
        useDebugStore: () => false,
      }),
    ],
    1
  )
);

jest.mock('@/features/strength', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/strength',
    [
      () => jest.requireActual('@/features/strength'),
      () => ({
        useExerciseSets: () => ({ data: undefined }),
        ExerciseTable: () => null,
        MuscleGroupView: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/maps', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/maps',
    [
      () => jest.requireActual('@/features/maps'),
      () => ({
        calculateTerrainCamera: jest.fn(),
        deleteCameraOverride: jest.fn(),
        getCameraOverride: () => null,
        setCameraOverride: jest.fn(),
        submitSectionCreation: jest.fn(),
        mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
          .mapDataLicenceEntries,
        useDrawnMapStyle: jest.requireActual('@/features/maps/hooks/useDrawnMapStyle')
          .useDrawnMapStyle,
        hasTerrainPreview: (id: string, style: string, is3D: boolean) =>
          mockCached.has(`${id}-${style}-${is3D}`),
        getTerrainPreviewUri: (id: string, style: string, is3D: boolean) =>
          `file:///previews/${id}-${style}-${is3D}.jpg`,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => 'light',
          getTerrain3DMode: () => 'off',
        }),
      }),
    ],
    1
  )
);

type TransitionEvent = { data: { closing: boolean } };

const parentListeners = new Map<string, (event: TransitionEvent) => void>();

const mockOwn = { addListener: jest.fn(() => () => {}), getParent: () => mockParent };

const mockParent = {
  addListener: (name: string, listener: (event: TransitionEvent) => void) => {
    parentListeners.set(name, listener);
    return () => parentListeners.delete(name);
  },
};

const POSTER = 'map-detail-skeleton-preview';

const mockCached = new Set<string>();

let mockFirstFrameCommitted = false;

const mockActivityReadCommits: boolean[] = [];

const mockIntervalsIds: unknown[] = [];

const mockDetailEnabled: unknown[] = [];

const mockFrames: FrameRequestCallback[] = [];

async function flushFrame() {
  await act(() => {
    const callbacks = mockFrames.splice(0);
    callbacks.forEach((callback) => callback(0));
  });
}

afterAll(settleVariants);

describe('activityRouteTransition', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/features/activity', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/async/useAfterNavigationTransition', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/ui/MapDetailSkeleton', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/features/activity/hooks/useActivityDetailData', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/settings/hooks/exportIndex', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/features/routes/hooks/useRouteMatch', 0);
    useVariant('@/features/routes/hooks/useSectionMatches', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/features/strength', 0);
    useVariant('@/features/maps', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
  });

  /**
   * Scenario: the activity route sits inside a nested stack, so its own navigation
   * object never reports the opening push; the parent's does.
   *
   * Expected behaviour: the route hands the content a settled transition as soon as the
   * parent's opening transition ends, well before the one-second fallback.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    parentListeners.clear();
  });

  afterEach(() => jest.useRealTimers());

  it('settles on the parent stack opening transition, not on the fallback', async () => {
    const view = await render(<ActivityDetailRoute />);
    await act(() => jest.advanceTimersByTime(260));
    await act(() => jest.advanceTimersByTime(100));
    expect(view.getByTestId('content').props.children).toBe('false');

    await act(() => parentListeners.get('transitionEnd')?.({ data: { closing: false } }));
    expect(view.getByTestId('content').props.children).toBe('true');
  });
});

vaultDescribe('activityDetailFirstPaint', () => {
  beforeAll(() => {
    useVariant('expo-router', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/features/activity', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/async/useAfterNavigationTransition', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useCacheDays', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('@/shared/ui/MapDetailSkeleton', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/features/activity/hooks', 1);
    useVariant('@/features/activity/hooks/useActivityDetailData', 1);
    useVariant('@/features/wellness', 1);
    useVariant('@/features/settings/hooks/exportIndex', 1);
    useVariant('@/features/routes/hooks/useCustomSections', 1);
    useVariant('@/features/routes/hooks/useRouteMatch', 1);
    useVariant('@/features/routes/hooks/useSectionMatches', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/features/strength', 1);
    useVariant('@/features/maps', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the detail screen opens on an activity whose body and stream
   * reads are still pending, and the feed card just tapped left a poster on disk.
   *
   * Expected behaviour: the first frame is the map screen's own shape. The ground
   * paints the cached poster under the sheet's Peek blocks. Without a poster the
   * ground is the map's bare land, under the same Peek blocks.
   */

  beforeEach(() => {
    mockCached.clear();
    mockFirstFrameCommitted = false;
    mockActivityReadCommits.length = 0;
    mockIntervalsIds.length = 0;
    mockDetailEnabled.length = 0;
    mockFrames.length = 0;
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
      mockFrames.push(callback);
      return mockFrames.length;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('activity detail first paint', () => {
    it('paints the cached poster under the Peek blocks while the reads are pending', async () => {
      mockCached.add('act-1-light-false');

      await render(<ActivityDetailRoute />);

      const poster = screen.getByTestId(POSTER, { includeHiddenElements: true });
      expect(poster.props.source).toEqual({ uri: 'file:///previews/act-1-light-false.jpg' });
      expect(poster.props.fadeDuration).toBe(0);
      expect(
        screen.getByTestId('map-detail-skeleton-peek', { includeHiddenElements: true })
      ).toBeTruthy();
      expect(screen.getByLabelText('maps.detailLoading.activity')).toBeTruthy();
    });

    it('prefers the 3D poster the feed card drew over the flat one', async () => {
      mockCached.add('act-1-light-true');
      mockCached.add('act-1-light-false');

      await render(<ActivityDetailRoute />);

      expect(screen.getByTestId(POSTER, { includeHiddenElements: true }).props.source).toEqual({
        uri: 'file:///previews/act-1-light-true.jpg',
      });
    });

    it('stands on the bare land under the same Peek blocks when no poster exists', async () => {
      await render(<ActivityDetailRoute />);

      expect(
        screen.getByTestId('map-detail-skeleton-ground', { includeHiddenElements: true })
      ).toBeTruthy();
      expect(
        screen.getByTestId('map-detail-skeleton-peek', { includeHiddenElements: true })
      ).toBeTruthy();
      expect(screen.queryByTestId(POSTER, { includeHiddenElements: true })).toBeNull();
    });

    it('starts detail reads after the poster loads and a frame has passed', async () => {
      mockCached.add('act-1-light-false');
      await render(<ActivityDetailRoute />);

      expect(mockActivityReadCommits).toEqual([]);
      await fireEvent(screen.getByTestId(POSTER, { includeHiddenElements: true }), 'load');
      await flushFrame();
      expect(mockActivityReadCommits).toEqual([]);
      await flushFrame();

      expect(mockActivityReadCommits).toEqual([true]);
      // The card makes the detail reads once the activity is read, so none runs while it loads.
      expect(mockIntervalsIds).toEqual([]);
      expect(mockDetailEnabled).toEqual([]);
    });

    it('continues after an empty poster slot commits', async () => {
      await render(<ActivityDetailRoute />);
      await flushFrame();
      await flushFrame();

      expect(mockActivityReadCommits).toEqual([true]);
    });

    it('continues when a cached poster fails to load', async () => {
      mockCached.add('act-1-light-false');
      await render(<ActivityDetailRoute />);
      await fireEvent(screen.getByTestId(POSTER, { includeHiddenElements: true }), 'error');
      await flushFrame();
      await flushFrame();

      expect(mockActivityReadCommits).toEqual([true]);
    });

    it('continues when a cached poster sends no load event', async () => {
      jest.useFakeTimers({ doNotFake: ['requestAnimationFrame'] });
      mockCached.add('act-1-light-false');
      await render(<ActivityDetailRoute />);

      await act(() => jest.advanceTimersByTime(250));
      await flushFrame();
      await flushFrame();

      expect(mockActivityReadCommits).toEqual([true]);
    });
  });
});
