import React from 'react';
import { render, screen, fireEvent, configure } from '@testing-library/react-native';
import type { ReactTestInstance, ReactTestRendererJSON } from 'react-test-renderer';
import { ActivityCard } from '@/features/activity/components/ActivityCard';
import {
  SummaryCard,
  SummaryCardSkeleton,
  type SummaryCardProps,
} from '@/features/home/components/SummaryCard';
import { RouteRow } from '@/features/routes/components/RouteRow';
import { SectionRow } from '@/features/routes/components/SectionRow';
import { ListSkeleton, RowSkeleton } from '@/features/routes/components/RowSkeleton';
import { ActivityCardSkeleton, ChartSkeleton } from '@/shared/ui/Shimmer';
import type { FeedCard, RouteGroup, Section } from '@/types';
import { treeHeight } from '@/__tests__/__shared__/stackHeight';
import { StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WhatsNewModal } from '@/features/settings/components/whatsNew/WhatsNewModal';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { useAuthStore } from '@/shared/app/AuthStore';
import { HeroNameRow, HeroStatsRow } from '@/shared/ui/DetailHero';
import { opacity, typography } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
        __esModule: true,
        default: () => mockDimensions(),
      }),
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
    ]
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => ({
      i18n: { t: (key: string) => key },
      getCurrentLanguage: () => 'en-GB',
    }),
    () => jest.requireActual('@/i18n'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({ navigateTo: jest.fn() }),
    () => jest.requireActual('@/shared/app/navigation'),
  ])
);

jest.mock('@/features/routes/hooks/useEngine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/hooks/useEngine', [
    () => ({}),
    () => jest.requireActual('@/features/routes/hooks/useEngine'),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => 'satellite',
          getTerrain3DMode: () => 'smart',
          getActivityCamera: () => undefined,
          hasActivityOverride: () => false,
        }),
      }),
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
    ]
  )
);

jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/hooks/useMapPreviewCoordinates',
    [
      () => ({
        ...jest.requireActual('@/features/activity/hooks/useMapPreviewCoordinates'),
        useMapPreviewCoordinates: () => ({
          coordinates: [],
          altitude: undefined,
          isLoading: false,
        }),
      }),
      () => jest.requireActual('@/features/activity/hooks/useMapPreviewCoordinates'),
    ]
  )
);

jest.mock('@/features/activity/components/ActivityMapPreview', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivityMapPreview',
    [
      () => {
        const { View: MockView } = require('react-native');
        return { ActivityMapPreview: () => <MockView /> };
      },
      () => {
        const { View } = require('react-native');
        return { ActivityMapPreview: () => <View testID="preview-stub" /> };
      },
    ]
  )
);

jest.mock('@/features/strength', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/strength', [
    () => ({ StrengthActivityCard: () => null }),
    () => jest.requireActual('@/features/strength'),
    () => ({
      StrengthActivityCard: () => null,
    }),
  ])
);

jest.mock('react-native/Libraries/Utilities/Platform', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/Platform',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/Platform'),
      () => {
        const actual = jest.requireActual('react-native/Libraries/Utilities/Platform');
        return {
          ...actual,
          __esModule: true,
          default: {
            ...actual.default,
            OS: 'android',
            select: (spec: Record<string, unknown>) =>
              'android' in spec ? spec.android : 'native' in spec ? spec.native : spec.default,
          },
        };
      },
    ],
    1
  )
);

jest.mock('expo', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo',
    [
      () => jest.requireActual('expo'),
      () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: () => false }),
    ],
    1
  )
);

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-haptics',
    [
      () => jest.requireActual('expo-haptics'),
      () => ({
        ...jest.requireActual('expo-haptics'),
        impactAsync: jest.fn(() => Promise.resolve()),
        ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn().mockResolvedValue(null),
        setSetting: jest.fn().mockResolvedValue(undefined),
        removeSetting: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/components/whatsNew/WhatsNewSlide', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/whatsNew/WhatsNewSlide',
    [
      () => jest.requireActual('@/features/settings/components/whatsNew/WhatsNewSlide'),
      () => ({
        WhatsNewSlide: () => null,
      }),
    ],
    1
  )
);

jest.mock('react-native-body-highlighter', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-body-highlighter',
    [
      () => jest.requireActual('react-native-body-highlighter'),
      () => ({
        ...jest.requireActual('react-native-body-highlighter'),
        __esModule: true,
        default: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/components/ActivityMapView', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/components/ActivityMapView',
    [
      () => jest.requireActual('@/features/maps/components/ActivityMapView'),
      () => {
        const { View: MockView } = require('react-native');
        return { ActivityMapView: () => <MockView /> };
      },
    ],
    1
  )
);

const mockDimensions = jest.fn();

const SCALES = [1, 1.3];

function atScale(fontScale: number) {
  mockDimensions.mockReturnValue({ width: 1200, height: 2400, scale: 3, fontScale });
}

async function heightOf(element: React.ReactElement, fontScale: number): Promise<number> {
  atScale(fontScale);
  const tree = await render(element);
  const height = treeHeight(tree.toJSON() as ReactTestRendererJSON | null, fontScale);
  tree.unmount();
  return height;
}

const days = Array.from({ length: 30 }, (_, i) => 40 + i);

const metrics = [
  { id: 'ftp' as const, label: 'FTP', value: 250, navigationTarget: '/fitness' as const },
  { id: 'weekHours' as const, label: 'Week', value: '4h', navigationTarget: '/insights' as const },
  {
    id: 'weight' as const,
    label: 'Weight',
    value: 70,
    unit: 'kg',
    navigationTarget: '/settings' as const,
  },
];

function summary(props: Partial<SummaryCardProps>) {
  return (
    <SummaryCard
      heroValue={46}
      heroLabel="Fitness"
      showSparkline
      fitnessData={days}
      fatigueData={days}
      formData={days.map((d) => d - 50)}
      hrvData={days}
      rhrData={days}
      supportingMetrics={metrics}
      {...props}
    />
  );
}

const route = {
  id: 'r_1',
  name: 'Lakeside lap',
  type: 'Ride',
  activityCount: 3,
  activityIds: [],
  signature: null,
  sportTypes: ['Ride'],
  distance: 12000,
} as RouteGroup;

const section = {
  id: 's_1',
  name: 'Quarry climb',
  sportType: 'Ride',
  sportTypes: ['Ride'],
  distanceMeters: 800,
  visitCount: 4,
  activityIds: [],
} as unknown as Section;

const activity = {
  id: 'sample-1',
  name: 'Evening spin',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 7200,
  elevationGain: 450,
  hasGps: true,
} as FeedCard;

function descendants(node: ReactTestInstance): ReactTestInstance[] {
  return node.children.flatMap((child) =>
    typeof child === 'string' ? [] : [child, ...descendants(child)]
  );
}

const ride = {
  id: 'r1',
  name: 'Orchard lap',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 5400,
  elevationGain: 400,
} as FeedCard;

const lifting = {
  id: 'w1',
  name: 'Barn lifts',
  sportType: 'WeightTraining',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 0,
  movingTime: 2400,
} as FeedCard;

function withProviders(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MapPreferencesProvider>{ui}</MapPreferencesProvider>
    </QueryClientProvider>
  );
}

const takesPress = (n: ReactTestInstance) =>
  typeof n.type !== 'string' && typeof n.props.onPress === 'function' && 'style' in n.props;

function pressableAt(node: ReactTestInstance): ReactTestInstance {
  let at: ReactTestInstance | null = node;
  while (at && !takesPress(at)) at = at.parent;
  if (!at) throw new Error('no Pressable above the node');
  return at;
}

function scrimsIn(root: ReactTestInstance): ReactTestInstance[] {
  return root
    .findAll(takesPress)
    .filter((p) => StyleSheet.flatten(resolved(p))?.position === 'absolute');
}

function transformsAbove(node: ReactTestInstance): unknown[] {
  const found: unknown[] = [];
  for (let at: ReactTestInstance | null = node; at; at = at.parent) {
    const style = typeof at.props.style === 'function' ? undefined : at.props.style;
    const flat = StyleSheet.flatten(style);
    if (flat?.transform) found.push(flat.transform);
    if (flat?.opacity !== undefined && flat.opacity < 1) found.push({ opacity: flat.opacity });
  }
  return found;
}

function resolved(p: ReactTestInstance) {
  const style = p.props.style;
  return typeof style === 'function' ? style({ pressed: false }) : style;
}

const activityOverMapText = {
  id: 'sample-1',
  name: 'Morning ride',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 7200,
  elevationGain: 450,
  hasGps: true,
} as FeedCard;

const styleOf = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

afterAll(settleVariants);

describe('skeletonPresets', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('veloqrs', 0);
    useVariant('@/i18n', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/features/routes/hooks/useEngine', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 0);
    useVariant('@/features/activity/components/ActivityMapPreview', 0);
    useVariant('@/features/strength', 0);
    useVariant('react-native/Libraries/Utilities/Platform', 0);
    useVariant('expo', 0);
    useVariant('expo-haptics', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 0);
    useVariant('react-native-body-highlighter', 0);
    useVariant('@/features/maps/components/ActivityMapView', 0);
  });

  /**
   * Scenario: a screen draws a skeleton preset while its read is pending, and the
   * component replaces it when the read lands, at the default text size and at
   * the dense cap.
   * Expected behaviour: each preset stands exactly as tall as the component it
   * stands in for, so the swap moves nothing, and each is one busy element whose
   * blocks are hidden from assistive technology.
   */

  describe.each(SCALES)('at text scale %s', (fontScale) => {
    it.each([
      ['fitness', 'fitness' as const],
      ['form', 'form' as const],
      ['hrv', 'hrv' as const],
    ])('the summary card skeleton for a %s hero stands as tall as the card', async (_n, hero) => {
      const card = await heightOf(summary({ heroMetric: hero }), fontScale);
      const skeleton = await heightOf(
        <SummaryCardSkeleton heroMetric={hero} showSparkline supportingCount={metrics.length} />,
        fontScale
      );
      expect(skeleton).toBe(card);
    });

    it('the summary card skeleton with no sparkline stands as tall as the card', async () => {
      const card = await heightOf(summary({ showSparkline: false }), fontScale);
      const skeleton = await heightOf(
        <SummaryCardSkeleton
          heroMetric="fitness"
          showSparkline={false}
          supportingCount={metrics.length}
        />,
        fontScale
      );
      expect(skeleton).toBe(card);
    });

    it('the row skeleton stands as tall as a route row and a section row', async () => {
      const skeleton = await heightOf(<RowSkeleton />, fontScale);
      expect(await heightOf(<RouteRow route={route} navigable />, fontScale)).toBe(skeleton);
      expect(await heightOf(<SectionRow section={section} />, fontScale)).toBe(skeleton);
    });

    it('the list skeleton stands as tall as its rows', async () => {
      const row = await heightOf(<RouteRow route={route} navigable />, fontScale);
      expect(await heightOf(<ListSkeleton rows={5} />, fontScale)).toBe(5 * row);
    });

    it('the activity card skeleton stands as tall as a card with a map', async () => {
      const card = await heightOf(<ActivityCard activity={activity} />, fontScale);
      expect(await heightOf(<ActivityCardSkeleton />, fontScale)).toBe(card);
    });
  });

  it.each([
    [
      'summary card',
      <SummaryCardSkeleton key="s" heroMetric="fitness" showSparkline supportingCount={3} />,
    ],
    ['list', <ListSkeleton key="l" rows={4} />],
    ['row', <RowSkeleton key="r" />],
    ['activity card', <ActivityCardSkeleton key="a" />],
    ['chart', <ChartSkeleton key="c" />],
  ])('the %s skeleton is one busy element with hidden blocks', async (_name, element) => {
    atScale(1);
    await render(element);

    const groups = screen.getAllByRole('progressbar');
    expect(groups).toHaveLength(1);
    const root = groups[0];
    expect(root.props.accessibilityLabel).toBe('common.loading');
    expect(root.props.accessibilityState).toEqual({ busy: true });
    const blocks = root.children.filter((child) => typeof child !== 'string');
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(block.props.accessibilityElementsHidden).toBe(true);
    }
    expect(
      descendants(root).filter(
        (node) => node.props.accessible === true || node.props.accessibilityRole !== undefined
      )
    ).toHaveLength(0);
  });
});

describe('androidPressRipples', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('veloqrs', 0);
    useVariant('@/i18n', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
    useVariant('@/features/activity/components/ActivityMapPreview', 1);
    useVariant('@/features/strength', 1);
    useVariant('react-native/Libraries/Utilities/Platform', 1);
    useVariant('expo', 1);
    useVariant('expo-haptics', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 1);
    useVariant('react-native-body-highlighter', 1);
    useVariant('@/features/maps/components/ActivityMapView', 0);
  });

  /**
   * Scenario: on Android a feed card is pressed, and a scrim behind a sheet or
   * the tour is tapped to dismiss it.
   *
   * Expected behaviour: the card's ripple is drawn over its opaque ground rather
   * than under it, and the card does not shrink or dim, so it presses like every
   * other surface. A dismissing scrim draws no ripple at all.
   */

  // expo-notifications throws on import on Android when it takes the runtime
  // for Expo Go, which is what Jest looks like to it.

  /** A composite that takes the press, as `Pressable` is above its host view. */

  /** The presses filling their parent, which is what a scrim is. */

  /** Every transform on the node or on anything that holds it. */

  describe('a feed card pressed on Android', () => {
    it('draws the ripple of a card with no map over its opaque ground', async () => {
      await withProviders(<ActivityCard activity={ride} />);
      const press = pressableAt(screen.getByTestId('activity-card-r1'));

      expect(press.props.android_ripple).toEqual(expect.objectContaining({ foreground: true }));
    });

    it('neither shrinks nor dims a card with no map while held', async () => {
      await withProviders(<ActivityCard activity={ride} />);
      const card = screen.getByTestId('activity-card-r1');

      await fireEvent(card, 'pressIn');

      expect(transformsAbove(screen.getByTestId('activity-card-r1-container'))).toEqual([]);
    });

    it('neither shrinks nor dims a card with a map while held', async () => {
      await withProviders(<ActivityCard activity={{ ...ride, hasGps: true } as FeedCard} />);

      await fireEvent(screen.getByTestId('activity-card-r1'), 'pressIn');

      expect(transformsAbove(screen.getByTestId('activity-card-r1-container'))).toEqual([]);
    });

    it('neither shrinks nor dims a strength card while held', async () => {
      await withProviders(
        <StrengthActivityCard
          activity={lifting}
          strengthData={{ muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 0 }}
        />
      );
      const card = screen.getByTestId('activity-card-w1');

      await fireEvent(card, 'pressIn');

      expect(transformsAbove(card)).toEqual([]);
    });
  });

  describe('a dismissing scrim on Android', () => {
    it('draws no ripple behind the tour', async () => {
      useWhatsNewStore.setState({ isLoaded: true, lastSeenVersion: null, tourState: null });
      useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
      useWhatsNewStore.getState().startTour('tutorial');
      const view = await withProviders(<WhatsNewModal />);
      const scrims = scrimsIn(view.UNSAFE_root);

      expect(scrims.length).toBeGreaterThan(0);
      for (const scrim of scrims) expect(scrim.props.android_ripple).toBeUndefined();
    });
  });
});

describe('overMapText', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('veloqrs', 1);
    useVariant('@/i18n', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 0);
    useVariant('@/features/activity/components/ActivityMapPreview', 0);
    useVariant('@/features/strength', 2);
    useVariant('react-native/Libraries/Utilities/Platform', 0);
    useVariant('expo', 0);
    useVariant('expo-haptics', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/components/whatsNew/WhatsNewSlide', 0);
    useVariant('react-native-body-highlighter', 0);
    useVariant('@/features/maps/components/ActivityMapView', 1);
    configure({ defaultIncludeHiddenElements: true });
  });

  // The card's drawn text is hidden from assistive technology, which reads the
  // card's own label instead, and these cases check what is drawn.

  // The card's menu reads the track for its 3D item, which no test here draws.

  it('uses one shadow geometry and full type roles for map text', async () => {
    const card = await render(<ActivityCard activity={activityOverMapText} />);
    const cardName = styleOf(card.getByText('Morning ride'));
    const cardStat = styleOf(
      card.getByTestId('activity-card-sample-1-distance', { includeHiddenElements: true })
    );
    expect(cardName.lineHeight).toBe(typography.cardTitle.lineHeight);

    const hero = await render(
      <>
        <HeroNameRow name="River path" nameTestID="hero-name" />
        <HeroStatsRow
          stats={[
            { text: '42 km', label: 'Distance: 42 km' },
            { text: '2h', label: 'Duration: 2h' },
          ]}
          statTestIDs={['hero-stat']}
        />
      </>
    );
    const heroName = styleOf(hero.getByTestId('hero-name'));
    const heroStat = styleOf(hero.getByTestId('hero-stat'));

    for (const style of [cardName, cardStat, heroName, heroStat]) {
      expect(style.textShadowOffset).toEqual({ width: 0, height: 1 });
      expect(style.textShadowRadius).toBe(3);
    }
    for (const style of [heroName, heroStat]) {
      expect(style.textShadowColor).toBe(opacity.overlay.full);
    }
    expect(heroName.lineHeight).toBe(typography.statsValue.lineHeight);
  });
});
