import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { render, fireEvent } from '@testing-library/react-native';
import { RouteRow } from '@/features/routes/components/RouteRow';
import type { RouteGroup, FrequentSection, Section } from '@/types';
import type { ReactTestInstance } from 'react-test-renderer';
import { StyleSheet, View } from 'react-native';
import { SectionRow } from '@/features/routes/components/SectionRow';
import { colors, darkColors } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { initialiseI18n } from '@/i18n';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: mockDark }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: true }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/features/routes/hooks/useEngine', () => ({}));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, opts?: { distance?: string }) =>
          opts?.distance === undefined ? key : `${opts.distance} away`,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, opts?: { count?: number }) =>
          opts?.count === undefined ? key : `${key}:${opts.count}`,
      }),
    }),
  ])
);

jest.mock('@expo/vector-icons', () => {
  const { View } = require('react-native');
  return { MaterialCommunityIcons: (props: object) => <View {...props} /> };
});

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [() => jest.requireActual('@/shared/app/navigation'), () => ({ navigateTo: jest.fn() })],
    1
  )
);

let mockDark = false;

function channels(hex: string): number[] {
  return [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
}

function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = channels(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const OPAQUE = /^#[0-9A-Fa-f]{6}$/;

function inkAndGround(node: ReactTestInstance): { ink: string; ground: string | undefined } {
  const ink = StyleSheet.flatten(node.props.style)?.color as string;
  let at: ReactTestInstance | null = node.parent;
  while (at) {
    const bg = StyleSheet.flatten(at.props.style)?.backgroundColor;
    if (typeof bg === 'string' && OPAQUE.test(bg)) return { ink, ground: bg };
    at = at.parent;
  }
  return { ink, ground: undefined };
}

const ROUTE = {
  id: 'r_1',
  name: 'Harbour loop',
  type: 'Ride',
  activityCount: 3,
  activityIds: [],
  signature: null,
  sportTypes: ['Ride'],
  distance: 12000,
} as RouteGroup;

const SECTION: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

const rows = {
  route: () => <RouteRow route={ROUTE} navigable distanceFromUser={3700} />,
  section: () => <SectionRow section={SECTION} distanceFromUser={3700} />,
};

const route = {
  id: 'r_5',
  name: 'Harbour loop',
  type: 'Ride',
  activityCount: 5,
  activityIds: [],
  signature: null,
  sportTypes: ['Ride'],
  distance: 1000,
} as RouteGroup;

const section = {
  id: 's_5',
  name: 'Hill climb',
  sportType: 'Ride',
  sportTypes: ['Ride'],
  distanceMeters: 800,
  visitCount: 5,
  activityIds: [],
} as unknown as Section;

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

const routeListEntriesShareCard = {
  id: 'r_1',
  name: 'Harbour loop',
  type: 'Ride',
  activityCount: 3,
  activityIds: [],
  signature: null,
  sportTypes: ['Ride'],
  distance: 1000,
} as RouteGroup;

const sectionListEntriesShareCard = {
  id: 's_1',
  name: 'Hill climb',
  sportType: 'Ride',
  sportTypes: ['Ride'],
  distanceMeters: 800,
  visitCount: 4,
  activityIds: [],
} as unknown as Section;

function expectFullBleedRow(
  node: { props: { style?: unknown } },
  parent: { props: { style?: unknown } }
) {
  const style = flat(node);
  expect(style.backgroundColor).toBeUndefined();
  expect(style.borderRadius).toBeUndefined();
  expect(style.shadowOpacity).toBeUndefined();
  expect(style.elevation).toBeUndefined();
  expect(style.marginHorizontal).toBeUndefined();
  expect(style.marginBottom).toBeUndefined();
  expect(flat(parent).marginBottom).toBeUndefined();
}

afterAll(settleVariants);

describe('RouteRow', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  describe('routeRowSportSet', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('react-i18next', 0);
    });

    it('shows every sport icon and no scalar sport pace on a mixed route', async () => {
      const route = {
        id: 'r_1',
        name: 'Loop',
        type: 'Ride',
        activityCount: 5,
        activityIds: [],
        signature: null,
        sportTypes: ['Ride', 'Walk'],
        bestPace: 3.5,
        distance: 1000,
      } as RouteGroup;
      const view = await render(<RouteRow route={route} navigable />);
      const iconNames = view
        .UNSAFE_getAllByType(MaterialCommunityIcons)
        .map((icon) => icon.props.name);

      expect(iconNames).toContain('bike');
      expect(iconNames).toContain('walk');
      expect(view.getByText('5')).toBeTruthy();
      expect(view.queryByText(/km\/h|min\/km/)).toBeNull();
    });

    describe('placeholder glyph', () => {
      const placeholderIcons = async (type: string, sportTypes: string[]) => {
        const route = {
          id: 'r_2',
          name: 'Trail',
          type,
          activityCount: 1,
          activityIds: [],
          signature: null,
          sportTypes,
          distance: 1000,
        } as RouteGroup;
        const view = await render(<RouteRow route={route} navigable />);
        return view.UNSAFE_getAllByType(MaterialCommunityIcons).map((icon) => icon.props);
      };

      vaultIt.each([
        ['Hike', 'hiking'],
        ['TrailRun', 'run-fast'],
        ['Rowing', 'rowing'],
      ])('draws the shared sport glyph for %s', async (type, glyph) => {
        const icons = await placeholderIcons(type, [type]);
        expect(icons.filter((icon) => icon.name === glyph)).toHaveLength(2);
      });

      vaultIt('draws the sport icons at the section row size', async () => {
        const icons = await placeholderIcons('Ride', ['Ride']);
        expect(icons.filter((icon) => icon.name === 'bike').map((icon) => icon.size)).toContain(12);
      });
    });
  });

  describe('proximityInk', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('react-i18next', 0);
    });

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    /**
     * Scenario: the distance from the athlete on a route or section row is the
     * value the Nearby sort orders by, and it was drawn in the disabled ink, which
     * measures about 2.5:1 on the row's ground in either theme.
     *
     * Expected behaviour: the distance carries a body ink that clears the 4.5:1
     * text bar on the ground it sits on, in both themes, and never the disabled one.
     */

    /** The ink a text node is drawn in and the nearest opaque ground behind it. */

    describe.each([
      ['light', false],
      ['dark', true],
    ])('the distance from the athlete in the %s theme', (_theme, dark) => {
      beforeEach(() => {
        mockDark = dark;
      });

      it.each(Object.keys(rows) as (keyof typeof rows)[])(
        'clears the text bar on the %s row',
        async (row) => {
          const screenGround = dark ? darkColors.surfacePage : colors.surfacePage;
          const view = await render(
            <View style={{ backgroundColor: screenGround }}>{rows[row]()}</View>
          );
          const { ink, ground } = inkAndGround(view.getByText('3.7 km away'));
          const disabled = dark ? darkColors.textDisabled : colors.textDisabled;
          const page = dark ? darkColors.surfacePage : colors.surfacePage;

          expect(ground).toBe(screenGround);
          expect(ink).not.toBe(disabled);
          expect(contrastRatio(ink, page)).toBeGreaterThanOrEqual(4.5);
        }
      );
    });
  });
});

vaultDescribe('countBadgeCue', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 2);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: a route with 5 activities and a section with 5 traversals drew the same bare `5`.
   *
   * Expected behaviour: each badge carries its own glyph and an accessibility label naming what it
   * counts, with the number in the label.
   */

  describe('count badge cue', () => {
    it('labels the route badge as activities and draws the route glyph', async () => {
      const { getByTestId } = await render(<RouteRow route={route} navigable />);
      const count = getByTestId('route-row-r_5-count');
      expect(count.props.accessibilityLabel).toBe('routes.activitiesCount:5');
      expect(count.findByType(MaterialCommunityIcons).props.name).toBe('map-marker-multiple');
    });

    it('labels the section badge as traversals and draws the section glyph', async () => {
      const { getByTestId } = await render(<SectionRow section={section} />);
      const count = getByTestId('section-row-s_5-count');
      expect(count.props.accessibilityLabel).toBe('sections.traversalsCount:5');
      expect(count.findByType(MaterialCommunityIcons).props.name).toBe('repeat');
    });

    it('uses the singular for one', async () => {
      const { getByTestId } = await render(
        <RouteRow route={{ ...route, activityCount: 1 }} navigable />
      );
      expect(getByTestId('route-row-r_5-count').props.accessibilityLabel).toBe(
        'routes.activitiesCount:1'
      );
    });
  });
});

vaultDescribe('listEntriesShareCard', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 2);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: the routes and sections tabs drew each entry on its own tile.
   *
   * Expected behaviour: both entries are full-bleed rows with no card ground, pressed
   * with a label, and no spacing sits on the wrapper; a divider separates the rows.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('list entries drawn full-bleed', () => {
    it('draws a route entry full-bleed', async () => {
      const view = await render(<RouteRow route={routeListEntriesShareCard} navigable />);
      const touch = view.getByTestId('route-row-r_1-touch');
      expect(touch.props.accessibilityRole).toBe('button');
      expect(touch.props.accessibilityLabel).toBe('Harbour loop, 1.0 km, 3 activities');
      expectFullBleedRow(touch, view.getByTestId('route-row-r_1'));
    });

    it('draws a section entry full-bleed and presses through it', async () => {
      const onPress = jest.fn();
      const view = await render(
        <SectionRow section={sectionListEntriesShareCard} onPress={onPress} />
      );
      const touch = view.getByTestId('section-row-s_1');
      expect(touch.props.accessibilityRole).toBe('button');
      expect(touch.props.accessibilityLabel).toBe('Hill climb, 800 m, 4 traversals');
      expectFullBleedRow(touch, view.UNSAFE_getAllByType(View)[0]);
      await fireEvent.press(touch);
      expect(onPress).toHaveBeenCalledWith('s_1');
    });
  });

  describe('a list entry speaks what it draws', () => {
    it('reads a route with its distance, proximity, match and activity count', () => {
      const view = render(
        <RouteRow
          route={{ ...routeListEntriesShareCard, averageMatchQuality: 86.6 }}
          distanceFromUser={250}
          navigable
        />
      );
      expect(view.getByTestId('route-row-r_1-touch').props.accessibilityLabel).toBe(
        'Harbour loop, 1.0 km, 250 m away, 87% match, 3 activities'
      );
    });

    it('leaves out a distance the route row hides', () => {
      const view = render(
        <RouteRow route={{ ...routeListEntriesShareCard, distance: 0 }} navigable />
      );
      expect(view.getByTestId('route-row-r_1-touch').props.accessibilityLabel).toBe(
        'Harbour loop, 3 activities'
      );
    });

    it('reads a section with its gain, proximity, tags, record, trend and traversals', () => {
      const view = render(
        <SectionRow
          section={{
            ...sectionListEntriesShareCard,
            sectionType: 'custom',
            elevationGainM: 42,
            latestIsRecord: true,
            trend: 0.4,
          }}
          isDisabled
          distanceFromUser={1500}
        />
      );
      expect(view.getByTestId('section-row-s_1').props.accessibilityLabel).toBe(
        'Hill climb, 800 m, Elevation gain 42 m, 1.5 km away, Custom, Disabled, ' +
          'Your best time here was your last one, Trending faster, 4 traversals'
      );
    });

    it('names a descent by the height it drops, not as a gain', () => {
      const view = render(
        <SectionRow section={{ ...sectionListEntriesShareCard, elevationLossM: 60 }} />
      );
      expect(view.getByTestId('section-row-s_1').props.accessibilityLabel).toBe(
        'Hill climb, 800 m, Elevation loss 60 m, 4 traversals'
      );
    });

    it('reads a slowing section as declining and a flat one with no trend word', () => {
      const slowing = render(
        <SectionRow section={{ ...sectionListEntriesShareCard, trend: -0.2 }} />
      );
      expect(slowing.getByTestId('section-row-s_1').props.accessibilityLabel).toBe(
        'Hill climb, 800 m, Trending slower, 4 traversals'
      );
      const flatTrend = render(
        <SectionRow section={{ ...sectionListEntriesShareCard, trend: 0 }} />
      );
      expect(flatTrend.getByTestId('section-row-s_1').props.accessibilityLabel).toBe(
        'Hill climb, 800 m, 4 traversals'
      );
    });

    it('never names an unnamed section by its id', () => {
      const view = render(
        <SectionRow section={{ ...sectionListEntriesShareCard, name: undefined }} />
      );
      const button = view.getByRole('button');
      expect(button.props.accessibilityLabel).not.toBe('s_1');
      expect(button.props.accessibilityLabel).not.toContain('s_1');
      expect(button.props.accessibilityLabel).toBe('800 m, 4 traversals');
    });
  });
});
