import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SectionRow } from '@/features/routes/components/SectionRow';
import { Card } from '@/shared/ui/Card';
import { convertSectionWithPolylineToApp } from '@/shared/ffi/sectionConversions';
import type { FrequentSection, RouteGroup } from '@/types';
import { Circle, LinearGradient, Polyline, Rect } from 'react-native-svg';
import { TrackPreview, fitTrackToBox } from '@/shared/ui/TrackPreview';
import { colourTokens } from '@/theme/colourTokens.generated';
import { mapPalette } from '@/theme/palette';
import type { ReactTestInstance } from 'react-test-renderer';
import { StyleSheet, View } from 'react-native';
import { darkColors } from '@/theme/colors';
import { badgePaint } from '@/shared/ui/Badge';
import { RouteRow } from '@/features/routes/components/RouteRow';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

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
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/theme/colors', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/theme/colors', [
    () => jest.requireActual('@/theme/colors'),
    () => {
      const actual = jest.requireActual('@/theme/colors');
      return { ...actual, darkColors: { ...actual.darkColors, fatigue: '#112233' } };
    },
  ])
);

jest.mock('@/features/routes/hooks/useEngine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/hooks/useEngine', [
    () => jest.requireActual('@/features/routes/hooks/useEngine'),
    () => ({}),
  ])
);

const BASE: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

let mockDark = false;

const SECTION: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [
    { lat: 46.5, lng: 6.6 },
    { lat: 46.51, lng: 6.62 },
    { lat: 46.52, lng: 6.61 },
  ],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

const POINTS = [
  { x: 0, y: 0 },
  { x: 0.5, y: 0.2 },
  { x: 1, y: 1 },
];

const trackPreviewType = (TrackPreview as unknown as { type: React.ComponentType }).type;

const CUSTOM: FrequentSection = {
  id: 's1',
  sectionType: 'custom',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

async function tagGround(): Promise<unknown> {
  await render(<SectionRow section={CUSTOM} />);
  const label = screen.getByText('routes.custom');
  let node: ReactTestInstance | null = label.parent;
  while (node) {
    const bg = StyleSheet.flatten(node.props.style)?.backgroundColor;
    if (bg) return bg;
    node = node.parent;
  }
  return undefined;
}

let mockIsDark = false;

const SECTIONPreviewPlaceholderParity: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

const ROUTE = {
  id: 'r_1',
  name: 'Loop',
  type: 'Ride',
  activityCount: 5,
  activityIds: [],
  signature: null,
  sportTypes: ['Ride'],
  distance: 1000,
} as RouteGroup;

const placeholderFill = (view: Awaited<ReturnType<typeof render>>) =>
  view
    .UNSAFE_getAllByType(View)
    .map((v) => StyleSheet.flatten(v.props.style) ?? {})
    .filter((s) => s.justifyContent === 'center' && s.alignItems === 'center' && s.backgroundColor)
    .map((s) => s.backgroundColor);

const MIXED = {
  id: 's1',
  sectionType: 'auto',
  name: 'Hill',
  sportType: 'Run',
  sportTypes: ['Ride', 'Run'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1', 'a2'],
  visitCount: 50,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

function iconNames(view: Awaited<ReturnType<typeof render>>): string[] {
  return view.UNSAFE_getAllByType(MaterialCommunityIcons).map((icon) => icon.props.name as string);
}

function count(names: string[], name: string): number {
  return names.filter((n) => n === name).length;
}

afterAll(settleVariants);

describe('sectionRowRecordMark', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/theme/colors', 0);
    useVariant('@/features/routes/hooks/useEngine', 0);
  });

  // The binding registers a TurboModule at import time, so the stub is the module.

  /**
   * Scenario: the feed card marks the activity that set a section record and the
   * activity plot marks the encounter. The sections list row marked nothing, so
   * an athlete who saw the trophy on the feed and opened the Routes tab to find
   * the section could not tell which row it was.
   * Expected behaviour: a section whose latest outing is its record carries a
   * mark on the row, one that has not does not, and the mark says so in words for
   * a screen reader rather than only in a trophy.
   */

  describe('the sections list row marks a section whose latest outing is its record', () => {
    vaultIt('draws the mark when the engine flags it', async () => {
      await render(<SectionRow section={{ ...BASE, latestIsRecord: true }} />);

      expect(screen.getByTestId('section-row-record-s1')).toBeTruthy();
      // A full-bleed list row: no card of its own, so no card shadow under the mark.
      expect(screen.UNSAFE_queryAllByType(Card)).toHaveLength(0);
    });

    vaultIt('draws nothing when it does not', async () => {
      await render(<SectionRow section={{ ...BASE, latestIsRecord: false }} />);

      expect(screen.queryByTestId('section-row-record-s1')).toBeNull();
    });

    vaultIt('draws nothing when the engine said nothing, which is every older read', async () => {
      await render(<SectionRow section={BASE} />);

      expect(screen.queryByTestId('section-row-record-s1')).toBeNull();
    });

    vaultIt('names the mark for a screen reader, since a trophy alone says nothing', async () => {
      await render(<SectionRow section={{ ...BASE, latestIsRecord: true }} />);

      expect(screen.getByTestId('section-row-record-s1').props.accessibilityLabel).toBe(
        'sections.latestIsRecord'
      );
    });
  });

  describe('the sections list row marks a section whose wellness card found a link', () => {
    vaultIt('draws the mark for a found link and names it for a screen reader', async () => {
      await render(<SectionRow section={{ ...BASE, wellnessLink: 'found' }} />);

      expect(screen.getByTestId('section-row-wellness-link-s1').props.accessibilityLabel).toBe(
        'sections.wellnessLinkFound'
      );
    });

    vaultIt('draws nothing for enough attempts with no link, or for no mark', async () => {
      await render(<SectionRow section={{ ...BASE, wellnessLink: 'enough' }} />);
      expect(screen.queryByTestId('section-row-wellness-link-s1')).toBeNull();

      await render(<SectionRow section={BASE} />);
      expect(screen.queryByTestId('section-row-wellness-link-s1')).toBeNull();
    });
  });

  describe('the flag survives the path from the engine record to the row', () => {
    // Every step between the read and the row spreads rather than rebuilds, so
    // the flag rides along. A step that starts constructing a fresh object drops
    // it silently, and the row would simply stop marking anything.
    const record = {
      id: 's1',
      name: 'Col',
      visitCount: 3,
      distanceMeters: 1200,
      activityCount: 3,
      confidence: 0.9,
      scale: null,
      bounds: null,
      encodedPolyline: new Uint8Array([]),
      sportTypes: ['Ride'],
      isUserDefined: false,
      disabled: false,
      supersededBy: null,
      elevationGainM: null,
      elevationLossM: null,
      avgGradePercent: null,
      maxGradePercent: null,
      klass: null,
      isLift: false,
      rankScore: null,
      sportRankScore: null,
      latestIsRecord: true,
      trend: 1,
    } as unknown as Parameters<typeof convertSectionWithPolylineToApp>[0];

    it('survives the conversion out of the engine record', () => {
      expect(convertSectionWithPolylineToApp(record).latestIsRecord).toBe(true);
      expect(convertSectionWithPolylineToApp(record).trend).toBe(1);
    });
  });

  describe('the developer row style for a section with no typed name', () => {
    const area = {
      sectionId: 's1',
      areaRank: 0,
      areaName: 'Harrow Vale',
      areaTraversals: 40,
      areaSections: 5,
      inFirstBand: false,
      hasTypedName: false,
    };
    const handle = { ...BASE, name: 'Section 33', klass: 'descent', distanceMeters: 1400 };

    vaultIt('reads kind and length as the title and the handle as the tag under cues', async () => {
      await render(<SectionRow section={handle} rowStyle="cues" area={area} />);

      expect(screen.getByText(/descent$/)).toBeTruthy();
      expect(screen.getByTestId('section-row-s1-tag').props.children).toBe('Section 33');
      expect(screen.getByTestId('section-row-s1').props.accessibilityLabel).toContain('Section 33');
    });

    vaultIt('keeps the handle as the title and adds the area under context', async () => {
      await render(
        <SectionRow
          section={{ ...handle, lastAttempt: 1_700_000_000 }}
          rowStyle="context"
          area={area}
        />
      );

      expect(screen.getByText('Section 33')).toBeTruthy();
      expect(screen.getByTestId('section-row-s1-context').props.children).toContain('Harrow Vale');
      expect(screen.queryByTestId('section-row-s1-tag')).toBeNull();
    });

    vaultIt('keeps a typed name as the title under every style', async () => {
      for (const rowStyle of ['today', 'context', 'cues', 'grouped'] as const) {
        await render(
          <SectionRow
            section={{ ...handle, name: 'Hill Road' }}
            rowStyle={rowStyle}
            area={{ ...area, hasTypedName: true }}
          />
        );
        expect(screen.getByText('Hill Road')).toBeTruthy();
        expect(screen.queryByTestId('section-row-s1-tag')).toBeNull();
      }
    });

    vaultIt("draws today's row when the engine has not read the area", async () => {
      await render(<SectionRow section={handle} rowStyle="cues" />);

      expect(screen.getByText('Section 33')).toBeTruthy();
      expect(screen.queryByTestId('section-row-s1-tag')).toBeNull();
    });
  });

  describe('the sections list row shows the engine trend verdict', () => {
    vaultIt.each([
      [1, 'sections.trendingFaster'],
      [-1, 'sections.trendingSlower'],
    ])('marks direction %i with an accessible label', async (trend, label) => {
      await render(<SectionRow section={{ ...BASE, trend }} />);

      expect(screen.getByTestId('section-row-trend-s1').props.accessibilityLabel).toBe(label);
    });

    vaultIt.each([0, null, undefined])('has no mark for verdict %s', async (trend) => {
      await render(<SectionRow section={{ ...BASE, trend }} />);

      expect(screen.queryByTestId('section-row-trend-s1')).toBeNull();
    });
  });
});

vaultDescribe('SectionRow', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/theme/colors', 0);
    useVariant('@/features/routes/hooks/useEngine', 0);
  });

  describe('trackThumbnailGround', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('@/theme/colors', 0);
      useVariant('@/features/routes/hooks/useEngine', 0);
    });

    /**
     * Scenario: the route, section and insight thumbnails each drew their own
     * green gradient bed with grid lines and a drop shadow, in a colour the caller
     * chose, so the section row carried a second copy of the drawing and a route
     * row could colour its line by sport.
     *
     * Expected behaviour: every thumbnail is the one track preview, on the base
     * map's flat land with no gradient or grid, the line in the base map's route
     * colour over its casing, a start disc and an ink finish square.
     */

    describe.each([
      ['light', false],
      ['dark', true],
    ] as const)('the track thumbnail in the %s theme', (theme, dark) => {
      const base = mapPalette(theme);
      const alias = colourTokens[theme];

      beforeEach(() => {
        mockDark = dark;
      });

      it('reads the theme aliases for land, route and casing', () => {
        expect(base.land).toBe(alias['map-land']);
        expect(base.route).toBe(alias['map-route']);
        expect(base.casing).toBe(alias['map-route-casing']);
      });

      it('lays the line on flat land, with no gradient and no grid', async () => {
        const view = await render(<TrackPreview points={POINTS} isDark={dark} />);

        expect(view.UNSAFE_queryAllByType(LinearGradient)).toHaveLength(0);
        const ground = view.UNSAFE_getAllByType(Rect)[0]!;
        expect(ground.props.fill).toBe(base.land);
        // The casing and the line, and nothing drawn across the box.
        const lines = view.UNSAFE_getAllByType(Polyline);
        expect(lines.map((l) => l.props.stroke)).toEqual([base.casing, base.route]);
        expect(lines[1]!.props.strokeWidth).toBe(2.5);
        expect(lines[0]!.props.strokeWidth).toBeGreaterThan(2.5);
      });

      it('marks the start with a start disc and the finish with an ink square, 6px across', async () => {
        const view = await render(<TrackPreview points={POINTS} isDark={dark} />);
        const [start, , finish] = fitTrackToBox(POINTS, 48, 36, 4);

        const disc = view
          .UNSAFE_getAllByType(Circle)
          .find((c) => c.props.cx === start!.x && c.props.cy === start!.y)!;
        expect(disc.props.fill).toBe(base.start);
        expect(disc.props.r * 2).toBe(6);

        const square = view
          .UNSAFE_getAllByType(Rect)
          .find((r) => r.props.x + r.props.width / 2 === finish!.x)!;
        expect(square.props.fill).toBe(base.ink);
        expect(square.props.width).toBe(6);
      });

      it('draws the section row through the one track preview', async () => {
        const view = await render(<SectionRow section={SECTION} />);

        expect(view.UNSAFE_queryAllByType(trackPreviewType)).toHaveLength(1);
        expect(view.UNSAFE_queryAllByType(LinearGradient)).toHaveLength(0);
        const lines = view.UNSAFE_getAllByType(Polyline);
        expect(lines.map((l) => l.props.stroke)).toEqual([base.casing, base.route]);
      });
    });
  });

  describe('customTagGround', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 2);
      useVariant('@/theme/colors', 1);
      useVariant('@/features/routes/hooks/useEngine', 0);
    });

    /**
     * Scenario: the dark Custom tag took its ground from the fitness chart's fatigue series, so
     * retuning that series recoloured the tag while its text stayed put.
     * Expected behaviour: the tag ground is the same in dark theme whatever the fatigue series is.
     */

    describe('the dark Custom tag ground', () => {
      it('does not follow the dark fatigue series', async () => {
        expect(darkColors.fatigue).toBe('#112233');
        const ground = await tagGround();
        expect(ground).toBe(badgePaint('neutral', true).fill);
        expect(ground).not.toBe(darkColors.fatigue);
      });
    });
  });

  describe('previewPlaceholderParity', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 3);
      useVariant('@/theme/colors', 0);
      useVariant('@/features/routes/hooks/useEngine', 1);
    });

    /**
     * Scenario: a route and a section with no polyline to draw sit on adjacent tabs.
     * Expected behaviour: their empty previews are filled with the same colour in
     * both themes.
     */

    // The placeholder is the only view that centres its content and is filled.

    describe.each([
      ['light', false],
      ['dark', true],
    ])('the empty preview in the %s theme', (_name, isDark) => {
      it('is the same fill on the section row as on the route row', async () => {
        mockIsDark = isDark;
        const section = placeholderFill(
          await render(<SectionRow section={SECTIONPreviewPlaceholderParity} />)
        );
        const route = placeholderFill(await render(<RouteRow route={ROUTE} navigable />));

        expect(route.length).toBeGreaterThan(0);
        expect(section).toEqual(expect.arrayContaining([route[route.length - 1]]));
      });
    });
  });

  describe('sectionSportSet', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('@/theme/colors', 0);
      useVariant('@/features/routes/hooks/useEngine', 0);
    });

    /**
     * Scenario: a climb run thirty times and ridden twenty. The ground has no
     * sport of its own, so the busier sport is not the section's.
     * Expected behaviour: the sections row and the regional map popup each draw
     * every sport that took the section, and neither names one sport as the
     * section's.
     */

    // `sportType` is the label the engine used to send beside the set, the busier
    // sport. A reader still keyed on it draws the run twice and the ride not at all.

    it('the sections row draws each sport once and gives no sport to the empty preview', async () => {
      const names = iconNames(await render(<SectionRow section={MIXED} />));

      expect(count(names, 'bike')).toBe(1);
      expect(count(names, 'run')).toBe(1);
    });

    it('the map popup draws every sport and names none of them', async () => {
      const view = await render(<SectionPopup section={MIXED} bottom={0} onClose={jest.fn()} />);

      expect(iconNames(view)).toContain('bike');
      expect(view.queryByText('Run')).toBeNull();
      expect(view.queryByText('Ride')).toBeNull();
    });
  });
});
