import React from 'react';
import { Platform, ScrollView, StyleSheet, useColorScheme } from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  configure,
  fireEvent,
  render,
  screen,
  within,
  userEvent,
  renderHook,
} from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { router } from 'expo-router';
import { FfiSourceKind, type FfiLayoutBlock } from 'veloqrs';
import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { CARD_HEIGHT, ZONE_STRIP_HEIGHT } from '@/features/activity/lib/cardLayout';
import { useOpaqueChromeStore } from '@/shared/app/ThemeProvider';
import { badgePaint } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { initialiseI18n, i18n } from '@/i18n';
import { layout, spacing } from '@/theme';
import type { FeedCard, WellnessData } from '@/types';
import * as haptics from '@/shared/ui/haptics';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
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

const windowOf = (size: Partial<WindowSize> & Pick<WindowSize, 'width'>) => {
  mockWindow.current = { height: 800, scale: 3, fontScale: 1, ...size };
};

const hiddenElementsIncluded = () => {
  beforeAll(() => configure({ defaultIncludeHiddenElements: true }));
  afterAll(() => configure({ defaultIncludeHiddenElements: false }));
};

const androidPlatform = () => {
  const platformOS = Platform.OS;
  beforeAll(() => {
    Platform.OS = 'android';
  });
  afterAll(() => {
    Platform.OS = platformOS;
  });
};

const onOS = async (os: 'ios' | 'android', run: () => Promise<void>) => {
  const originalOS = Platform.OS;
  Platform.OS = os;
  try {
    await run();
  } finally {
    Platform.OS = originalOS;
  }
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

const sectionCounts = { sections: 1, prs: 1, faster: 0, slower: 0 };

const route = { routeName: 'Lake', isPr: true, trend: 1, prImprovementSeconds: 12 };

const actionNames = () =>
  (screen.getByRole('button').props.accessibilityActions ?? []).map(
    (action: { name: string }) => action.name
  );

const fire = (name: string) =>
  fireEvent(screen.getByRole('button'), 'accessibilityAction', {
    nativeEvent: { actionName: name },
  });

const platformOS = Platform.OS;

const feedRide = {
  id: 'r1',
  name: 'Harbour loop',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 5400,
  trainingLoad: 96,
  avgHr: 142,
  avgPower: 250,
  calories: 820,
  hasGps: false,
} as FeedCard;

const detailRide = activityRecord({
  id: 'r1',
  sportType: 'Ride',
  name: 'Harbour loop',
  startDateLocal: '2026-08-12T07:30:00',
  movingTime: 5400,
  avgHr: 142,
  avgPower: 250,
  trainingLoad: 96,
  calories: 820,
});

const wellness = { id: '2026-08-12' } as WellnessData;

/** The glyphs drawn inside the card's secondary stats row, which the card's header and sport mark sit outside. */
function secondaryRowGlyphs(): ReactTestInstance[] {
  const row = screen.getByTestId('activity-card-r1-secondary-stats', {
    includeHiddenElements: true,
  });
  return row.findAll(
    (candidate) =>
      typeof candidate.props.testID === 'string' && candidate.props.testID.startsWith('glyph:')
  );
}

function detailIcon(title: string): string | undefined {
  const { result } = renderHook(() =>
    useActivityStats({ activity: detailRide, wellness, isMetric: true, maxHR: 190 })
  );
  return result.current.stats.find((stat) => stat.title === title)?.icon;
}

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

    it('draws the zone strip one spacing step under the former height', () => {
      expect(ZONE_STRIP_HEIGHT).toBe(spacing.smPlus);
    });
  });

  vaultDescribe('the feed card bottom band', () => {
    hiddenElementsIncluded();

    const bottomPaddingBottom = () =>
      StyleSheet.flatten(screen.getByTestId('activity-card-bottom').props.style).paddingBottom ?? 0;

    describe('the feed card keeps its bottom band for the stats', () => {
      it('uses the same raised card with and without a map', async () => {
        const mapped = await renderCard();
        expect(mapped.UNSAFE_getByType(Card).props.variant).toBe('raised');
        await mapped.unmount();

        const compact = await renderCard(activity({ hasGps: false }));
        expect(compact.UNSAFE_getByType(Card).props.variant).toBe('raised');
      });

      it('shows the synced power used by the metrics row', async () => {
        await renderCard(activity({ avgPower: 205 }));

        expect(screen.getByText('205 W')).toBeTruthy();
      });

      it('draws no map credit of its own', async () => {
        await renderCard();

        expect(screen.queryByTestId('map-attribution')).toBeNull();
        expect(screen.queryByTestId('map-attribution-text')).toBeNull();
      });

      it('reserves no clearance under the stat rows', async () => {
        await renderCard();

        expect(bottomPaddingBottom()).toBe(0);
      });

      it('keeps every stat row over the full-height preview', async () => {
        await renderCard(activity({ avgPower: 205 }));

        const band = within(screen.getByTestId('activity-card-bottom'));
        expect(band.getByTestId('activity-card-a1-distance')).toBeTruthy();
        expect(band.getByText('205 W')).toBeTruthy();
      });
    });

    describe('the feed card keeps its stat row clear of the record button', () => {
      it('insets the secondary stat row on the right by the button footprint and its margin', async () => {
        await renderCard();
        const style = StyleSheet.flatten(
          screen.getByTestId('activity-card-a1-secondary-stats').props.style
        );
        expect(style.marginRight).toBe(layout.recordFabSize + spacing.md * 2);
      });
    });

    describe('the feed card draws no place line', () => {
      it('shows nothing for a locality an older stored body still carries', async () => {
        await renderCard(
          activity({ locality: 'Lausanne', country: 'Switzerland' } as Partial<FeedCard>)
        );

        expect(screen.queryByText('Lausanne')).toBeNull();
        expect(screen.queryByText(/Switzerland/)).toBeNull();
      });
    });

    describe('the feed card long-press', () => {
      it('fires no haptic of its own on android, leaving the open to the menu', () =>
        onOS('android', async () => {
          (Haptics.performAndroidHapticsAsync as jest.Mock).mockClear();
          await renderCard();

          await fireEvent(screen.getByTestId('activity-card-a1'), 'longPress');

          expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
        }));

      it('leaves the hold to the system menu on ios', () =>
        onOS('ios', async () => {
          (Haptics.impactAsync as jest.Mock).mockClear();
          await renderCard();

          await fireEvent(screen.getByTestId('activity-card-a1'), 'longPress');

          expect(Haptics.impactAsync).not.toHaveBeenCalled();
        }));
    });

    describe('the feed card press', () => {
      it.each(['ios', 'android'] as const)(
        'opens the activity and fires no haptic on %s',
        async (os) => {
          const originalOS = Platform.OS;
          Platform.OS = os;
          (Haptics.impactAsync as jest.Mock).mockClear();
          (Haptics.performAndroidHapticsAsync as jest.Mock).mockClear();
          (router.push as jest.Mock).mockClear();
          try {
            await renderCard();

            await fireEvent.press(screen.getByRole('button', { name: /Lausanne half marathon/ }));

            expect(router.push).toHaveBeenCalledWith('/activity/a1');
            expect(Haptics.impactAsync).not.toHaveBeenCalled();
            expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
          } finally {
            Platform.OS = originalOS;
          }
        }
      );
    });
  });

  vaultDescribe('the id of the feed card for an automation driver', () => {
    hiddenElementsIncluded();
    beforeEach(() => {
      mockMenu.wrap = true;
    });

    const plain = (overrides: Partial<FeedCard> = {}): FeedCard =>
      ({
        id: 'a1',
        name: 'Lausanne half marathon',
        sportType: 'Run',
        startDateLocal: '2026-08-12T07:30:00',
        distance: 21097,
        movingTime: 17209,
        elevationGain: 1047,
        hasGps: true,
        ...overrides,
      }) as FeedCard;

    describe.each([
      ['a map card', plain()],
      ['a compact card', plain({ hasGps: false })],
    ])('the id of %s', (_name, detail) => {
      it('is carried on ios by one inert view beside the menu', () =>
        onOS('ios', async () => {
          await render(<ActivityCard activity={detail} />);

          const marker = screen.getByTestId('activity-card-a1');
          expect(marker.props.pointerEvents).toBe('none');
          expect(marker.props.accessible).toBeFalsy();
          expect(marker.props.onPress).toBeUndefined();

          const menu = screen.getByTestId('menu-stub');
          let node = marker.parent;
          while (node) {
            expect(node).not.toBe(menu);
            node = node.parent;
          }
        }));

      it('is carried on android by the press target alone', () =>
        onOS('android', async () => {
          await render(<ActivityCard activity={detail} />);

          const carriers = screen.getAllByTestId('activity-card-a1');
          expect(carriers).toHaveLength(1);
          expect(carriers[0].props.pointerEvents).not.toBe('none');
        }));
    });
  });

  vaultDescribe('the feed card and the strength card at large text sizes', () => {
    hiddenElementsIncluded();
    androidPlatform();

    const LARGEST = 3.57;

    const ride = {
      id: 'r1',
      name: 'Harbour lighthouse loop past the breakwater and the old ferry pier',
      sportType: 'Ride',
      startDateLocal: '2026-08-12T07:30:00',
      distance: 84210,
      movingTime: 10840,
      elevationGain: 1290,
      trainingLoad: 120,
      avgHr: 141,
      avgPower: 212,
      calories: 1900,
      hasGps: true,
    } as FeedCard;

    const lift = {
      id: 's1',
      name: 'Lighthouse keeper circuit',
      sportType: 'WeightTraining',
      startDateLocal: '2026-08-12T07:30:00',
      movingTime: 3600,
      trainingLoad: 40,
      hasGps: false,
    } as FeedCard;

    const strengthData = { muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 2400 };

    function style(node: ReactTestInstance | null) {
      return StyleSheet.flatten(node?.props.style) ?? {};
    }

    function hostParent(node: ReactTestInstance): ReactTestInstance | null {
      let parent = node.parent;
      while (parent && typeof parent.type !== 'string') parent = parent.parent;
      return parent;
    }

    /** Every host view from `node` up to the root that pins its own height. */
    function fixedHeightAncestors(node: ReactTestInstance): ReactTestInstance[] {
      const fixed: ReactTestInstance[] = [];
      for (let at = hostParent(node); at; at = hostParent(at)) {
        if (typeof style(at).height === 'number') fixed.push(at);
      }
      return fixed;
    }

    function at(fontScale: number) {
      windowOf({ width: 390, height: 844, fontScale });
    }

    describe('the feed card past the dense cap', () => {
      beforeEach(() => at(LARGEST));

      it('lays the name and the stats out in flow, outside any fixed-height box', async () => {
        await render(<ActivityCard activity={ride} />);
        const header = screen.getByTestId('activity-card-r1-header');
        const bottom = screen.getByTestId('activity-card-bottom');

        expect(style(header).position).not.toBe('absolute');
        expect(style(bottom).position).not.toBe('absolute');
        expect(fixedHeightAncestors(header)).toEqual([]);
        expect(fixedHeightAncestors(bottom)).toEqual([]);
      });

      it('keeps the map at the card height between them', async () => {
        await render(<ActivityCard activity={ride} />);
        const map = hostParent(screen.getByTestId('preview-stub'));
        expect(style(map).height).toBe(CARD_HEIGHT);
        expect(fixedHeightAncestors(screen.getByTestId('activity-card-r1-header'))).not.toContain(
          map
        );
      });

      it('draws the name in the two-line name owner and the date in the fit owner', async () => {
        await render(<ActivityCard activity={ride} />);
        expect(screen.getByText(ride.name).props.numberOfLines).toBe(2);
        expect(screen.getByText(ride.name).props.ellipsizeMode).toBe('tail');
      });

      it('opens the activity from anywhere on the card', async () => {
        (router.push as jest.Mock).mockClear();
        await render(<ActivityCard activity={ride} />);
        await fireEvent.press(screen.getByTestId('activity-card-r1'));
        expect(router.push).toHaveBeenCalledWith('/activity/r1');
        expect(screen.getByTestId('activity-card-r1').props.accessibilityLabel).toContain(
          ride.name
        );
      });
    });

    describe('the feed card below the dense cap', () => {
      beforeEach(() => at(1));

      it('keeps the name and the stats over a full-height map', async () => {
        await render(<ActivityCard activity={ride} />);
        const header = screen.getByTestId('activity-card-r1-header');
        const bottom = screen.getByTestId('activity-card-bottom');

        expect(style(header).position).toBe('absolute');
        expect(style(bottom).position).toBe('absolute');
        expect(style(hostParent(bottom)).height).toBe(CARD_HEIGHT);
      });
    });

    describe('the strength card past the dense cap', () => {
      beforeEach(() => at(LARGEST));

      it('lays the name and the stats out in flow, outside any fixed-height box', async () => {
        await render(<StrengthActivityCard activity={lift} strengthData={strengthData} />);
        const header = screen.getByTestId('activity-card-s1-header');
        const bottom = screen.getByTestId('activity-card-s1-bottom');

        expect(style(header).position).not.toBe('absolute');
        expect(style(bottom).position).not.toBe('absolute');
        expect(fixedHeightAncestors(header)).toEqual([]);
        expect(fixedHeightAncestors(bottom)).toEqual([]);
      });

      it('opens the activity from anywhere on the card', async () => {
        (router.push as jest.Mock).mockClear();
        await render(<StrengthActivityCard activity={lift} strengthData={strengthData} />);
        await fireEvent.press(screen.getByTestId('activity-card-s1'));
        expect(router.push).toHaveBeenCalledWith('/activity/s1');
      });
    });

    describe('the stats row at the foot of the card', () => {
      const passesTouchesThrough = (node: ReactTestInstance) =>
        ['none', 'box-none'].includes(node.props.pointerEvents ?? style(node).pointerEvents);

      it.each([
        ['below the dense cap', 1],
        ['past the dense cap', LARGEST],
      ])('lets a press fall through to the card %s', async (_name, fontScale) => {
        at(fontScale);
        await render(<ActivityCard activity={ride} />);
        expect(passesTouchesThrough(screen.getByTestId('activity-card-bottom'))).toBe(true);
      });

      it.each([
        ['below the dense cap', 1],
        ['past the dense cap', LARGEST],
      ])('lets a press fall through on the strength card %s', async (_name, fontScale) => {
        at(fontScale);
        await render(<StrengthActivityCard activity={lift} strengthData={strengthData} />);
        expect(passesTouchesThrough(screen.getByTestId('activity-card-s1-bottom'))).toBe(true);
      });
    });

    describe('the strength card below the dense cap', () => {
      beforeEach(() => at(1));

      it('keeps the name and the stats over the fixed-height panel', async () => {
        await render(<StrengthActivityCard activity={lift} strengthData={strengthData} />);
        const header = screen.getByTestId('activity-card-s1-header');
        const bottom = screen.getByTestId('activity-card-s1-bottom');

        expect(style(header).position).toBe('absolute');
        expect(style(bottom).position).toBe('absolute');
        expect(style(hostParent(bottom)).height).toBe(240);
      });
    });
  });

  vaultDescribe('the feed card badges', () => {
    hiddenElementsIncluded();

    const lakeside = {
      id: 'a1',
      name: 'Lakeside loop',
      sportType: 'Run',
      startDateLocal: '2026-08-12T07:30:00',
      distance: 21097,
      movingTime: 17209,
      elevationGain: 1047,
      hasGps: true,
    } as FeedCard;

    const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);

    const SHAPE = ['borderRadius', 'paddingHorizontal', 'minHeight', 'borderWidth'] as const;

    const sections = { sections: 3, prs: 1, faster: 1, slower: 1 };

    const drawRecord = (prImprovementSeconds: number) =>
      render(
        <ActivityCard
          activity={lakeside}
          routeHighlight={{ routeName: 'Loop', isPr: true, trend: 1, prImprovementSeconds }}
          sectionCounts={sections}
        />
      );

    const drawSlower = (timeDeltaSeconds: number) =>
      render(
        <ActivityCard
          activity={lakeside}
          routeHighlight={{ routeName: 'Loop', isPr: false, trend: -1, timeDeltaSeconds }}
          sectionCounts={sections}
        />
      );

    const chipText = () =>
      screen
        .getByTestId('activity-card-a1-route-badge')
        .findAll((n) => typeof n.type === 'string' && typeof n.props.children === 'string')
        .map((n) => n.props.children as string)
        .join('');

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeEach(() => {
      windowOf({ width: 360, fontScale: 1 });
    });

    afterEach(() => {
      (useColorScheme as jest.Mock).mockReset();
    });

    describe.each(['light', 'dark'])('feed card badges in %s', (scheme) => {
      const isDark = scheme === 'dark';
      beforeEach(() => {
        (useColorScheme as jest.Mock).mockReturnValue(scheme);
      });

      it('draws the route record chip and the section record pill as one record badge', async () => {
        await drawRecord(5);
        const route = flat('activity-card-a1-route-badge');
        const pill = flat('activity-card-a1-pr-pill');
        for (const key of SHAPE) expect(route[key]).toEqual(pill[key]);
        expect(route.backgroundColor).toBe(badgePaint('record', isDark).fill);
        expect(pill.backgroundColor).toBe(badgePaint('record', isDark).fill);
        expect(route.elevation).toBeUndefined();
        expect(route.shadowRadius).toBeUndefined();
      });

      it('draws only the record count as the section badge when a section set a record', async () => {
        await drawSlower(12);
        expect(screen.getByTestId('activity-card-a1-pr-pill')).toBeTruthy();
        expect(screen.queryByTestId('activity-card-a1-improving-pill')).toBeNull();
        expect(screen.queryByTestId('activity-card-a1-declining-pill')).toBeNull();
      });

      it('draws the faster count as the positive section badge when no section set a record', () => {
        render(
          <ActivityCard
            activity={lakeside}
            sectionCounts={{ sections: 3, prs: 0, faster: 2, slower: 1 }}
          />
        );
        const improving = flat('activity-card-a1-improving-pill');
        expect(improving.backgroundColor).toBe(badgePaint('positive', isDark).fill);
        expect(screen.getByTestId('activity-card-a1-improving-pill')).toBeTruthy();
        expect(screen.queryByTestId('activity-card-a1-pr-pill')).toBeNull();
        expect(screen.queryByTestId('activity-card-a1-declining-pill')).toBeNull();
      });

      it('keeps the slower chip opaque over the map whatever the transparency setting', async () => {
        await drawSlower(12);
        const translucentSetting = flat('activity-card-a1-route-badge').backgroundColor;
        await screen.unmount();

        useOpaqueChromeStore.setState({ preferOpaqueChrome: true });
        try {
          await drawSlower(12);
          const opaqueSetting = flat('activity-card-a1-route-badge').backgroundColor;
          expect(translucentSetting).toMatch(/^#[0-9A-Fa-f]{6}$/);
          expect(opaqueSetting).toBe(translucentSetting);
        } finally {
          useOpaqueChromeStore.setState({ preferOpaqueChrome: false });
        }
      });

      it('gives the route label and a pill count one label type', async () => {
        await drawSlower(12);
        const label = StyleSheet.flatten(
          within(screen.getByTestId('activity-card-a1-route-badge')).getByText(/\d/).props.style
        );
        const count = StyleSheet.flatten(
          within(screen.getByTestId('activity-card-a1-pr-pill')).getByText('1').props.style
        );
        for (const key of ['fontSize', 'fontWeight', 'lineHeight'] as const)
          expect(label[key]).toEqual(count[key]);
      });
    });

    describe('the route chip text', () => {
      beforeEach(() => {
        (useColorScheme as jest.Mock).mockReturnValue('light');
      });

      it('reads PR for a record and says the gain only in its label', async () => {
        await drawRecord(42);
        expect(chipText()).toBe('PR');
        expect(screen.queryByText(/42/)).toBeNull();
        expect(screen.queryByTestId('activity-card-a1-route-improvement')).toBeNull();
        expect(
          screen.getByTestId('activity-card-a1-route-chip').props.accessibilityLabel
        ).toContain('Personal record by');
      });

      it('reads the signed gap for a slower ride, without the record words', async () => {
        await drawSlower(65);
        expect(chipText()).toBe('+1:05');
        expect(screen.queryByText('PR+1:05')).toBeNull();
        expect(
          screen.getByTestId('activity-card-a1-route-chip').props.accessibilityLabel
        ).toContain('off PR');
      });

      it('draws a gap over an hour whole, never cut to fit the title', async () => {
        await drawSlower(3723);
        const text = within(screen.getByTestId('activity-card-a1-route-badge')).getByText(
          '+1:02:03'
        );
        expect(text.props.numberOfLines).toBeUndefined();
        expect(text.props.ellipsizeMode).toBeUndefined();
        expect(flat('activity-card-a1-route-chip').flexShrink).toBe(0);
        expect(
          screen.getByTestId('activity-card-a1-route-chip').props.accessibilityLabel
        ).toContain('1 hour 2 minutes 3 seconds off PR');
      });

      it('sits in the title row below the dense cap and under it past the cap', async () => {
        await drawSlower(3723);
        expect(
          within(screen.getByTestId('activity-card-a1-title-row')).queryByTestId(
            'activity-card-a1-route-chip'
          )
        ).not.toBeNull();
        await screen.unmount();

        windowOf({ width: 360, fontScale: 1.4 });
        await drawSlower(3723);
        expect(screen.getByTestId('activity-card-a1-route-chip')).toBeTruthy();
        expect(
          within(screen.getByTestId('activity-card-a1-title-row')).queryByTestId(
            'activity-card-a1-route-chip'
          )
        ).toBeNull();
      });
    });
  });

  vaultDescribe('the feed card secondary row', () => {
    hiddenElementsIncluded();

    const ride = {
      id: 'a1',
      name: 'Lakeside loop',
      sportType: 'Ride',
      startDateLocal: '2026-08-12T07:30:00',
      distance: 21097,
      movingTime: 17209,
      elevationGain: 1047,
      avgPower: 240,
      avgHr: 148,
      trainingLoad: 85,
      calories: 1200,
      hasGps: true,
      hasWeather: true,
      averageWeatherTemp: 21,
    } as FeedCard;

    const DRAWN = ['load', 'heart-rate', 'power'];
    const NOT_DRAWN = ['calories', 'temperature'];

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe.each([1, 1.3])('secondary stat values at font scale %s', (scale) => {
      it.each(DRAWN)('draws the %s value whole on one fitted line', (name) => {
        windowOf({ width: 320, fontScale: scale });
        render(<ActivityCard activity={ride} />);
        const value = screen.getByTestId(`activity-card-a1-${name}`);
        expect(value.props.numberOfLines).toBe(1);
        expect(value.props.adjustsFontSizeToFit).toBe(true);
      });
    });

    describe('secondary stat values past the dense cap', () => {
      it.each(DRAWN)('wraps the row and never shrinks the %s value', (name) => {
        windowOf({ width: 320, fontScale: 2 });
        render(<ActivityCard activity={ride} />);
        const value = screen.getByTestId(`activity-card-a1-${name}`);
        expect(value.props.numberOfLines).toBeUndefined();
        expect(value.props.adjustsFontSizeToFit).toBeFalsy();
        const press = screen.getByTestId('activity-card-a1-secondary-stats')
          .children[0] as unknown as {
          props: { style: unknown };
        };
        expect(StyleSheet.flatten(press.props.style as never).flexWrap).toBe('wrap');
      });
    });

    describe('the feed card secondary row text', () => {
      beforeEach(() => windowOf({ width: 320, fontScale: 1 }));

      it('writes each stat as text with its unit, joined by middots', () => {
        render(<ActivityCard activity={ride} />);
        const row = within(screen.getByTestId('activity-card-a1-secondary-stats'));
        expect(row.getByText('148 bpm')).toBeTruthy();
        expect(row.getByText('240 W')).toBeTruthy();
        expect(row.getByText('85 load')).toBeTruthy();
        expect(row.getAllByText('·')).toHaveLength(2);
      });
    });

    describe('the feed card secondary row', () => {
      beforeEach(() => windowOf({ width: 320, fontScale: 1 }));

      it('does not scroll sideways', () => {
        render(<ActivityCard activity={ride} />);
        expect(screen.UNSAFE_queryAllByType(ScrollView)).toHaveLength(0);
      });

      it.each(NOT_DRAWN)('does not draw the %s value', (name) => {
        render(<ActivityCard activity={ride} />);
        expect(screen.queryByTestId(`activity-card-a1-${name}`)).toBeNull();
      });
    });
  });

  vaultDescribe('the cards speak each stat with its unit once', () => {
    androidPlatform();

    const ride = {
      id: 'r1',
      name: 'Harbour loop',
      sportType: 'Ride',
      startDateLocal: '2026-08-12T07:30:00',
      distance: 42000,
      movingTime: 5400,
      avgHr: 142,
      avgPower: 250,
      calories: 820,
      hasGps: false,
    } as FeedCard;

    const lift = {
      ...ride,
      id: 's1',
      name: 'Pull day',
      sportType: 'WeightTraining',
      distance: 0,
    } as FeedCard;

    const strengthData = { muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 2400 };

    const occurrences = (text: string, part: string) => text.split(part).length - 1;

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe.each([
      ['the feed card', 'activity-card-r1', () => render(<ActivityCard activity={ride} />)],
      [
        'the strength card',
        'activity-card-s1',
        () => render(<StrengthActivityCard activity={lift} strengthData={strengthData} />),
      ],
    ])('%s', (_name, cardId, renderSpoken) => {
      const cardLabel = () => String(screen.getByTestId(cardId).props.accessibilityLabel);

      it('speaks the heart rate with one unit', async () => {
        await renderSpoken();
        expect(cardLabel()).toContain('Heart rate: 142 bpm');
        expect(occurrences(cardLabel(), 'bpm')).toBe(1);
      });

      it('speaks the power with one unit', async () => {
        await renderSpoken();
        expect(cardLabel()).toContain('Power: 250 W');
        expect(cardLabel().match(/\bW\b/g)).toHaveLength(1);
      });
    });

    describe('the strength card energy', () => {
      it('speaks the calories with one unit, in kcal', async () => {
        render(<StrengthActivityCard activity={lift} strengthData={strengthData} />);
        const label = String(screen.getByTestId('activity-card-s1').props.accessibilityLabel);
        expect(label).toContain('Calories: 820 kcal');
        expect(occurrences(label, 'kcal')).toBe(1);
        expect(screen.getByText('820 kcal', { includeHiddenElements: true })).toBeTruthy();
      });
    });

    describe('the feed card energy', () => {
      it('neither speaks nor draws the calories', async () => {
        render(<ActivityCard activity={ride} />);
        const label = String(screen.getByTestId('activity-card-r1').props.accessibilityLabel);
        expect(label).not.toContain('kcal');
        expect(screen.queryByText('820 kcal', { includeHiddenElements: true })).toBeNull();
      });
    });
  });

  vaultDescribe('the feed card stat layout', () => {
    hiddenElementsIncluded();

    const base = {
      id: 'a1',
      name: 'Harbour circuit',
      sportType: 'Ride',
      startDateLocal: '2026-08-12T07:30:00',
      distance: 21097,
      movingTime: 3600,
      elevationGain: 340,
      hasGps: true,
    } as FeedCard;

    const block = (id: string, shown: boolean, anchor = false): FfiLayoutBlock => ({
      id,
      shown,
      anchor,
      sportFamilies: [],
    });

    const STAT = /^activity-card-a1-(distance|duration|elevation)$/;

    function drawnStats(): string[] {
      return screen
        .UNSAFE_queryAllByProps({})
        .map((node) => node.props.testID)
        .filter((id): id is string => typeof id === 'string' && STAT.test(id))
        .filter((id, i, all) => all.indexOf(id) === i)
        .map((id) => id.replace('activity-card-a1-', ''));
    }

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeEach(() => windowOf({ width: 320, fontScale: 1 }));

    describe.each([
      ['over a map', true],
      ['without a map', false],
    ])('a feed card %s', (_label, hasGps) => {
      const mapped = { ...base, hasGps } as FeedCard;

      it('draws the shown stats in the order the read returns', () => {
        render(
          <ActivityCard
            activity={mapped}
            statLayout={[
              block('duration', true, true),
              block('elevation', true),
              block('distance', false),
            ]}
          />
        );
        expect(drawnStats()).toEqual(['duration', 'elevation']);
      });

      it('draws distance, time and climb when the read has not answered', () => {
        render(<ActivityCard activity={mapped} />);
        expect(drawnStats()).toEqual(['distance', 'duration', 'elevation']);
      });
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

  vaultDescribe('a strength card in the feed', () => {
    const lift = {
      id: 's1',
      name: 'Push day',
      sportType: 'WeightTraining',
      startDateLocal: '2026-08-12T07:30:00',
      movingTime: 3600,
      hasGps: false,
    } as FeedCard;

    const strengthData = { muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 2400 };

    beforeEach(() => mockGetEngine.mockClear());

    it('paints the summary it is handed', async () => {
      await render(<ActivityCard activity={lift} strengthData={strengthData} />);
      expect(screen.getByTestId('strength-card').props.children).toBe(9);
    });

    it('reads nothing from the engine', async () => {
      await render(<ActivityCard activity={lift} strengthData={strengthData} />);
      expect(mockGetEngine).not.toHaveBeenCalled();
    });

    it('draws an ordinary card while the feed has no summary for it', async () => {
      await render(<ActivityCard activity={lift} />);
      expect(screen.queryByTestId('strength-card')).toBeNull();
      expect(screen.getByTestId('activity-card-s1')).toBeTruthy();
    });
  });
});

vaultDescribe('ActivityCardKeysOnlyI18n', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-haptics', 1);
    useVariant('@/features/activity/components/ActivityCardContextMenu', 1);
    useVariant('@/features/strength', 1);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
    useVariant('@/features/activity/components/ActivityMapPreview', 1);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/ui/haptics', 1);
    useVariant('react-i18next', 1);
    useVariant('react-native-iap', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // Mock split: react-i18next returns keys, navigation and haptics are mocked, and the context menu renders visibly
  /**
   * Scenario: a screen reader user moves through the feed. Each card drew four
   * stops that all read the name, the section chip sat inside another press and
   * was never focused on iOS, and the menu a hold opens was announced nowhere.
   * Expected behaviour: a card is one button whose actions open its route, its
   * sections and its menu, the same as the chips and the hold.
   */

  beforeEach(() => mockNavigateTo.mockClear());

  describe('the map card for a screen reader', () => {
    it('is one button carrying the route, section and menu actions', () => {
      render(<ActivityCard activity={ride} routeHighlight={route} sectionCounts={sectionCounts} />);

      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(actionNames()).toEqual(['openRoute', 'openSections', 'longpress']);
    });

    it('opens the menu from the hold action', () => {
      render(<ActivityCard activity={ride} sectionCounts={sectionCounts} />);

      expect(screen.queryByTestId('card-menu')).toBeNull();
      fire('longpress');
      expect(screen.getByTestId('card-menu')).toBeTruthy();
    });

    it('opens the sections tab from the sections action', () => {
      render(<ActivityCard activity={ride} sectionCounts={sectionCounts} />);

      fire('openSections');
      expect(mockNavigateTo).toHaveBeenCalledWith('/activity/a1?tab=sections');
    });

    it('offers no route action without a route chip', () => {
      render(<ActivityCard activity={ride} />);

      expect(actionNames()).toEqual(['longpress']);
    });

    it('reads the name once, with the stats the card draws', () => {
      render(<ActivityCard activity={ride} />);

      const label: string = screen.getByRole('button').props.accessibilityLabel;
      expect(label.split('Lakeside loop')).toHaveLength(2);
      expect(label).toContain('42');
      expect(label).toContain('142');
    });
  });

  describe('the compact card for a screen reader', () => {
    const indoor = { ...ride, hasGps: false } as FeedCard;

    it('is one button that opens its menu from the hold action', () => {
      render(<ActivityCard activity={indoor} />);

      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(actionNames()).toEqual(['longpress']);
      fire('longpress');
      expect(screen.getByTestId('card-menu')).toBeTruthy();
    });
  });

  // A thumb often settles on a card for a moment before it scrolls the feed.

  describe.each([
    ['map', ride],
    ['compact', { ...ride, hasGps: false } as FeedCard],
  ])('a finger resting on a %s card on Android', (_kind, activity) => {
    // On iOS the system menu owns the hold and its timing.
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'android');
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('opens no menu when it rests for 300 ms', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      render(<ActivityCard activity={activity} />);

      await user.longPress(screen.getByRole('button'), { duration: 300 });
      expect(screen.queryByTestId('card-menu')).toBeNull();
    });

    it('opens the menu when it holds for 600 ms', async () => {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      render(<ActivityCard activity={activity} />);

      await user.longPress(screen.getByRole('button'), { duration: 600 });
      expect(screen.getByTestId('card-menu')).toBeTruthy();
    });
  });

  describe.each(['ios', 'android'] as const)('a card opening its menu on %s', (os) => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', os);
      jest.mocked(haptics.light).mockClear();
      jest.mocked(haptics.medium).mockClear();
    });
    afterEach(() => jest.restoreAllMocks());

    it('fires no haptic of its own, leaving the open to the menu', () => {
      render(<ActivityCard activity={ride} />);

      fire('longpress');
      expect(screen.getByTestId('card-menu')).toBeTruthy();
      expect(haptics.medium).not.toHaveBeenCalled();
      expect(haptics.light).not.toHaveBeenCalled();
    });
  });
});

vaultDescribe('activityMetricIcons', () => {
  beforeAll(() => {
    useVariant('react-native/Libraries/Utilities/useWindowDimensions', 1);
    useVariant('react-native/Libraries/Utilities/useColorScheme', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-haptics', 2);
    useVariant('@/features/activity/components/ActivityCardContextMenu', 2);
    useVariant('@/features/strength', 2);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
    useVariant('@/features/activity/components/ActivityMapPreview', 1);
    useVariant('@/shared/app/useAthlete', 2);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/ui/haptics', 0);
    useVariant('react-i18next', 0);
    useVariant('react-native-iap', 1);
  });

  /**
   * Scenario: a ride with training load 96, average heart rate 142, average power
   * 250 W and 820 kcal, shown on the feed card and in the detail tiles.
   *
   * Expected behaviour: the feed card writes its secondary stats as text with no
   * glyph beside them, and the detail tile for each metric keeps its glyph.
   */

  beforeAll(async () => {
    Platform.OS = 'android';
    await initialiseI18n('en-GB');
  });

  afterAll(() => {
    Platform.OS = platformOS;
  });

  /** The glyph drawn beside a secondary stat on the feed card: the nearest ancestor holding one. */

  describe('the feed card and the detail tiles', () => {
    it.each([
      ['training load', 'activity-card-r1-load', () => i18n.t('metrics.trainingLoad')],
      ['heart rate', 'activity-card-r1-heart-rate', () => i18n.t('activity.heartRate')],
      ['power', 'activity-card-r1-power', () => i18n.t('activity.power')],
    ])(
      'draw %s as text on the feed card and keep its glyph on the detail tile',
      (_name, testId, title) => {
        render(<ActivityCard activity={feedRide} />);
        expect(screen.getByTestId(testId, { includeHiddenElements: true })).toBeTruthy();
        expect(secondaryRowGlyphs()).toHaveLength(0);
        expect(detailIcon(title())).toBeDefined();
      }
    );
  });
});
