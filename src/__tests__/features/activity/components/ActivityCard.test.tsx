import React from 'react';
import { StyleSheet } from 'react-native';
import { configure, render, screen } from '@testing-library/react-native';
import { FfiSourceKind } from 'veloqrs';
import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { ZONE_STRIP_HEIGHT } from '@/features/activity/lib/cardLayout';
import { initialiseI18n } from '@/i18n';
import { spacing } from '@/theme';
import type { FeedCard } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useWindowDimensions',
    [
      () => {
        const actual = jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions');
        return {
          ...actual,
          __esModule: true,
          default: () => mockWindow.current ?? actual.default(),
        };
      },
      () => jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
    ]
  )
);

jest.mock('react-native/Libraries/Utilities/useColorScheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/useColorScheme',
    [
      () => {
        const actual = jest.requireActual('react-native/Libraries/Utilities/useColorScheme');
        return { ...actual, __esModule: true, default: jest.fn(actual.default) };
      },
      () => jest.requireActual('react-native/Libraries/Utilities/useColorScheme'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      ...jest.requireActual('@/shared/native/engine'),
      isEngineReady: () => true,
      getEngine: () => mockGetEngine(),
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
      performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
    }),
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(),
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

jest.mock('@/features/activity/components/ActivityCardContextMenu', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/components/ActivityCardContextMenu',
    [
      () => {
        const { View } = require('react-native');
        return {
          ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) =>
            mockMenu.wrap ? <View testID="menu-stub">{children}</View> : children,
        };
      },
      () => {
        const { Text } = require('react-native');
        return {
          ActivityCardContextMenu: ({
            visible,
            children,
          }: {
            visible: boolean;
            children: React.ReactNode;
          }) => (
            <>
              {children}
              {visible ? <Text testID="card-menu">menu</Text> : null}
            </>
          ),
        };
      },
      () => ({
        ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
      }),
    ]
  )
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'satellite',
    getTerrain3DMode: () => 'smart',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => false,
  }),
}));

jest.mock('@/features/strength', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/strength', [
    () => {
      const { Text } = require('react-native');
      return {
        StrengthActivityCard: ({ strengthData }: { strengthData: { setCount: number } }) => (
          <Text testID="strength-card">{strengthData.setCount}</Text>
        ),
      };
    },
    () => ({ StrengthActivityCard: () => null }),
    () => jest.requireActual('@/features/strength'),
  ])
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
        const { View } = require('react-native');
        return { ActivityMapPreview: () => <View testID="preview-stub" /> };
      },
      () => ({
        ActivityMapPreview: () => null,
      }),
    ]
  )
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => ({
      useAthlete: () => ({ data: undefined }),
    }),
    () => jest.requireActual('@/shared/app/useAthlete'),
    () => ({ useAthlete: () => ({ data: undefined }) }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({
        ...jest.requireActual('@/shared/app/navigation'),
        navigateTo: (path: string) => mockNavigateTo(path),
      }),
    ],
    1
  )
);

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui/haptics',
    [
      () => jest.requireActual('@/shared/ui/haptics'),
      () => ({
        ...jest.requireActual('@/shared/ui/haptics'),
        light: jest.fn(),
        medium: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-iap',
    [
      () => ({ useIAP: () => ({}), ErrorCode: {} }),
      () => ({
        useIAP: () => ({}),
        ErrorCode: {},
      }),
    ],
    1
  )
);

jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    MaterialCommunityIcons: ({ name }: { name: string }) =>
      React.createElement(Text, { testID: `glyph:${name}` }),
  };
});

type WindowSize = { width: number; height: number; scale: number; fontScale: number };

const mockWindow: { current: WindowSize | null } = { current: null };

const mockMenu = { wrap: false };

const mockGetEngine = jest.fn(() => null);

const hiddenElementsIncluded = () => {
  beforeAll(() => configure({ defaultIncludeHiddenElements: true }));
  afterAll(() => configure({ defaultIncludeHiddenElements: false }));
};

const activity = (overrides: Partial<FeedCard> = {}): FeedCard =>
  ({
    id: 'a1',
    name: 'Lausanne half marathon',
    sportType: 'Run',
    startDateLocal: '2026-08-12T07:30:00',
    distance: 21097,
    movingTime: 17209,
    elevationGain: 1047,
    trainingLoad: 50,
    avgHr: 157,
    avgPower: 342,
    calories: 382,
    hasGps: true,
    ...overrides,
  }) as FeedCard;

const renderCard = (detail: FeedCard = activity()) => render(<ActivityCard activity={detail} />);

const mockNavigateTo = jest.fn();

const ride = {
  id: 'a1',
  name: 'Lakeside loop',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 5400,
  elevationGain: 400,
  avgHr: 142,
  hasGps: true,
} as FeedCard;

afterAll(settleVariants);

describe('ActivityCard', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 0);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-haptics', 0);
    useVariant('@/features/activity/components/ActivityCardContextMenu', 0);
    useVariant('@/features/strength', 0);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 0);
    useVariant('@/features/activity/components/ActivityMapPreview', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('react-i18next', 0);
    useVariant('react-native-iap', 0);
  });

  /**
   * Scenario: the feed card draws the stats, the route and section badges, the
   * strength summary and the card's own press target over a map preview, at any
   * system text size and on both platforms.
   * Expected behaviour: the map keeps the card's height, the stats sit in the
   * card's flow past the dense cap, every badge is one shape, each stat is spoken
   * once with its unit, and the card's id is carried by one view per platform.
   */

  afterEach(() => {
    mockWindow.current = null;
    mockMenu.wrap = false;
  });

  describe('the feed card leaves the map its height', () => {
    hiddenElementsIncluded();

    it('draws the secondary stats row at its content height, lifted by hit slop', async () => {
      await renderCard();

      const row = screen.getByTestId('activity-card-a1-secondary-stats');
      const press = row.children[0] as unknown as { props: { style: unknown; hitSlop: unknown } };
      const style = StyleSheet.flatten(press.props.style as never) ?? {};
      expect(style.minHeight).toBeUndefined();
      expect(style.height).toBeUndefined();
      expect(press.props.hitSlop).toBeTruthy();
    });

    it('starts a run second row with its pace, ahead of load, heart rate and power', () => {
      const { unmount } = renderCard(
        activity({ averagePaceMetricText: '5:22', averagePaceImperialText: '8:38' })
      );

      expect(screen.getByTestId('activity-card-a1-pace').props.children).toBe('8:38 /mi');
      const drawn = screen.getAllByTestId(/^activity-card-a1-(pace|load|heart-rate|power)$/);
      expect(drawn.map((node) => node.props.testID)).toEqual([
        'activity-card-a1-pace',
        'activity-card-a1-load',
        'activity-card-a1-heart-rate',
        'activity-card-a1-power',
      ]);
      unmount();

      renderCard(activity({ sportType: 'Ride' }));
      expect(screen.queryByTestId('activity-card-a1-pace')).toBeNull();
    });

    it('draws the zone strip one spacing step under the former height', () => {
      expect(ZONE_STRIP_HEIGHT).toBe(spacing.smPlus);
    });
  });

  describe('the source a card names', () => {
    const lift = {
      ...ride,
      id: 's1',
      sportType: 'WeightTraining',
      hasGps: false,
    } as FeedCard;
    const strengthData = { muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 2400 };

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    const spokenCard = (name: RegExp) =>
      screen.queryAllByLabelText(name, { includeHiddenElements: true });

    it.each([
      [FfiSourceKind.HealthConnect, 'Health Connect', true],
      [FfiSourceKind.AppleHealth, 'Apple Health', false],
    ])('shows and speaks source %s', async (source, name, hasGps) => {
      await render(<ActivityCard activity={{ ...ride, hasGps, source }} />);
      expect(screen.getByText(new RegExp(name), { includeHiddenElements: true })).toBeTruthy();
      expect(spokenCard(new RegExp(name))).not.toHaveLength(0);
    });

    it('names the source on a strength card', async () => {
      await render(
        <StrengthActivityCard
          activity={{ ...lift, source: FfiSourceKind.AppleHealth }}
          strengthData={strengthData}
        />
      );
      expect(screen.getByText(/Apple Health/, { includeHiddenElements: true })).toBeTruthy();
      expect(spokenCard(/Apple Health/)).not.toHaveLength(0);
    });

    it('names nothing for a ride held by intervals.icu', async () => {
      await render(<ActivityCard activity={{ ...ride, source: FfiSourceKind.Intervals }} />);
      expect(screen.queryByText(/intervals/i, { includeHiddenElements: true })).toBeNull();
      expect(spokenCard(/intervals/i)).toHaveLength(0);
    });
  });
  describe('a recent record shines on the card', () => {
    hiddenElementsIncluded();

    const route = (isRecentPr: boolean) => ({
      routeName: 'Lakeside',
      isPr: true,
      isRecentPr,
      trend: 1,
    });
    const counts = (hasRecentPr: boolean) => ({
      sections: 2,
      prs: 1,
      faster: 0,
      slower: 0,
      hasRecentPr,
    });

    it('shines the route badge for a recent record and speaks it as new', async () => {
      await render(<ActivityCard activity={ride} routeHighlight={route(true)} />);
      expect(screen.getByTestId('activity-card-a1-route-badge-shine-sweep')).toBeTruthy();
      expect(screen.getByTestId('activity-card-a1-route-badge').props.accessibilityLabel).toBe(
        'New record'
      );
    });

    it('draws the plain badge for an older record', async () => {
      await render(<ActivityCard activity={ride} routeHighlight={route(false)} />);
      expect(screen.queryByTestId('activity-card-a1-route-badge-shine-sweep')).toBeNull();
    });

    it('shines the section pill when a record it counts is recent', async () => {
      await render(<ActivityCard activity={ride} sectionCounts={counts(true)} />);
      expect(screen.getByTestId('activity-card-a1-pr-pill-shine-sweep')).toBeTruthy();
    });

    it('leaves no sweep when the card is rerendered with an older record', async () => {
      const view = await render(<ActivityCard activity={ride} routeHighlight={route(true)} />);
      await view.rerender(
        <ActivityCard activity={{ ...ride, id: 'a2' } as FeedCard} routeHighlight={route(false)} />
      );
      expect(screen.queryByTestId(/-route-badge-shine-sweep$/)).toBeNull();
    });
  });
});
