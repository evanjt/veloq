import { paintPreview } from '@/features/routes/lib/groupingParams';
import { scopeGroupingDiff } from '@/features/routes/lib/groupingAreaScope';
import { groupingAreaBounds } from '@/features/routes/lib/groupingAreaCamera';
import { PREVIEW_BIN_DEG } from '@/features/routes/lib/previewMapCamera';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () => require('@/__tests__/__shared__/veloqrsStub'),
    ],
    1
  )
);

const bounds = (lat: number, lng: number) => ({
  minLat: lat - 0.01,
  maxLat: lat + 0.01,
  minLng: lng - 0.01,
  maxLng: lng + 0.01,
});

const areas = [
  { binKey: 'a', lat: 46.5, lng: 6.6 },
  { binKey: 'b', lat: 47.4, lng: 8.5 },
];

const routes = [
  { groupId: 'g1', representativeId: 'a1', bounds: bounds(46.5, 6.6) },
  { groupId: 'g2', representativeId: 'a2', bounds: bounds(46.51, 6.61) },
  { groupId: 'g3', representativeId: 'a3', bounds: bounds(47.4, 8.5) },
  { groupId: 'g4', representativeId: 'a4', bounds: bounds(47.41, 8.51) },
];

const CENTRE = { binKey: '1043:165', lat: 46.948, lng: 7.447 };

const AREA = {
  sw: [165 * PREVIEW_BIN_DEG, 1043 * PREVIEW_BIN_DEG],
  ne: [166 * PREVIEW_BIN_DEG, 1044 * PREVIEW_BIN_DEG],
};

const LOOP_THROUGH_AREA = {
  groupId: 'loop',
  bounds: { minLat: 46.9, maxLat: 47.02, minLng: 7.38, maxLng: 7.52 },
};

const RIDE_INTO_AREA = {
  groupId: 'commute',
  bounds: { minLat: 46.94, maxLat: 46.96, minLng: 7.44, maxLng: 7.6 },
};

const OTHER_CONTINENT = {
  groupId: 'holiday',
  bounds: { minLat: -33.95, maxLat: -33.85, minLng: 151.15, maxLng: 151.25 },
};

afterAll(settleVariants);

describe('groupingAreaScope', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the grouping preview regroups the whole library, but the map shows
   * one riding area. A route pair that merges in another area moves the library
   * count and must not read as a silent map.
   *
   * Expected behaviour: the summary is scoped to the selected area, a change that
   * lands only in other areas is named by area, and a merge inside the area flags
   * both routes.
   */

  describe('scopeGroupingDiff', () => {
    it('reports no change in the area when the merge is in another area, and names that area', () => {
      const diff = paintPreview(routes, [
        { key: 'p1', activityIds: ['a1'] },
        { key: 'p2', activityIds: ['a2'] },
        { key: 'p3', activityIds: ['a3', 'a4'] },
      ]);

      const scoped = scopeGroupingDiff(routes, diff, areas, 'a');

      expect(scoped.inArea).toEqual({
        routeCount: 2,
        mergedCount: 0,
        droppedCount: 0,
        splitCount: 0,
      });
      expect(scoped.elsewhere).toEqual([
        { binKey: 'b', mergedCount: 2, droppedCount: 0, splitCount: 0 },
      ]);
      expect(scoped.changedRouteIds.size).toBe(0);
    });

    it('flags both routes of a merge inside the area', () => {
      const diff = paintPreview(routes, [
        { key: 'p1', activityIds: ['a1', 'a2'] },
        { key: 'p3', activityIds: ['a3'] },
        { key: 'p4', activityIds: ['a4'] },
      ]);

      const scoped = scopeGroupingDiff(routes, diff, areas, 'a');

      expect(scoped.inArea.mergedCount).toBe(2);
      expect([...scoped.changedRouteIds].sort()).toEqual(['g1', 'g2']);
      expect(scoped.elsewhere).toEqual([]);
    });

    it('counts a dropped route against its own area', () => {
      const diff = paintPreview(routes, [
        { key: 'p1', activityIds: ['a1', 'a2'] },
        { key: 'p3', activityIds: ['a3'] },
      ]);

      const scoped = scopeGroupingDiff(routes, diff, areas, 'b');

      expect(scoped.inArea).toEqual({
        routeCount: 2,
        mergedCount: 0,
        droppedCount: 1,
        splitCount: 0,
      });
      expect(scoped.elsewhere).toEqual([
        { binKey: 'a', mergedCount: 2, droppedCount: 0, splitCount: 0 },
      ]);
    });

    it('puts every route in the scope when the library has no areas', () => {
      const diff = paintPreview(routes, [{ key: 'p1', activityIds: ['a1', 'a2'] }]);

      const scoped = scopeGroupingDiff(routes, diff, [], null);

      expect(scoped.inArea.routeCount).toBe(4);
      expect(scoped.elsewhere).toEqual([]);
    });

    it('leaves a route with no track box out of every area but keeps it in the library', () => {
      const boxless = [...routes, { groupId: 'g5', representativeId: 'a5' }];
      const diff = paintPreview(boxless, [{ key: 'p1', activityIds: ['a5'] }]);

      const scoped = scopeGroupingDiff(boxless, diff, areas, 'a');

      expect(scoped.inArea.routeCount).toBe(2);
      expect(scoped.elsewhere.map((e) => e.binKey)).toEqual(['b']);
    });

    it('counts a route whose rides land in two preview groups as split, in its own area', () => {
      const diff = paintPreview(
        routes,
        [
          { key: 'p1', activityIds: ['a1'] },
          { key: 'p1b', activityIds: ['a1b'] },
          { key: 'p2', activityIds: ['a2'] },
          { key: 'p3', activityIds: ['a3'] },
          { key: 'p4', activityIds: ['a4'] },
        ],
        [
          { groupId: 'g1', previewGroups: 2 },
          { groupId: 'g2', previewGroups: 1 },
          { groupId: 'g3', previewGroups: 0 },
          { groupId: 'g4', previewGroups: 2 },
        ]
      );

      const scoped = scopeGroupingDiff(routes, diff, areas, 'a');

      expect(scoped.inArea).toEqual({
        routeCount: 2,
        mergedCount: 0,
        droppedCount: 0,
        splitCount: 1,
      });
      expect([...scoped.changedRouteIds]).toEqual(['g1']);
      expect(scoped.elsewhere).toEqual([
        { binKey: 'b', mergedCount: 0, droppedCount: 0, splitCount: 1 },
      ]);
    });

    vaultIt('counts no split when the engine reported no spreads', () => {
      const diff = paintPreview(routes, [{ key: 'p1', activityIds: ['a1'] }]);
      expect(diff.splitCount).toBe(0);
    });
  });
});

describe('groupingAreaCamera', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the athlete's most-ridden routes are spread over several regions,
   * so framing every route drawn opens the grouping preview on a view of the
   * whole world, where no line can be read.
   *
   * Expected behaviour: the camera frames the routes that pass through the
   * selected area and nothing further, falls back to the area itself when no
   * route reaches it, and has nothing to frame without an area.
   */

  // floor(46.948 / 0.045) = 1043, floor(7.447 / 0.045) = 165.

  it('frames the routes that pass through the area', () => {
    const bounds = groupingAreaBounds(CENTRE, [LOOP_THROUGH_AREA, RIDE_INTO_AREA]);

    expect(bounds).toEqual({ sw: [7.38, 46.9], ne: [7.6, 47.02] });
  });

  it('leaves out a route that never reaches the area', () => {
    const bounds = groupingAreaBounds(CENTRE, [LOOP_THROUGH_AREA, OTHER_CONTINENT]);

    expect(bounds).toEqual({ sw: [7.38, 46.9], ne: [7.52, 47.02] });
  });

  it('frames the area itself when no route reaches it', () => {
    expect(groupingAreaBounds(CENTRE, [OTHER_CONTINENT])).toEqual(AREA);
    expect(groupingAreaBounds(CENTRE, [])).toEqual(AREA);
  });

  it('skips a route with no track', () => {
    const bounds = groupingAreaBounds(CENTRE, [{ bounds: undefined }]);

    expect(bounds).toEqual(AREA);
  });

  it('has nothing to frame without an area', () => {
    expect(groupingAreaBounds(null, [LOOP_THROUGH_AREA])).toBeNull();
  });
});
