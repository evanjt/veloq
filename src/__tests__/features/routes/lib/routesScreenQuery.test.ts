/**
 * Scenario: the routes screen holds a sort chip, a search box and four hide
 * toggles, and the engine pages the catalogue.
 *
 * Expected behaviour: every one of those reaches the engine as part of the
 * query, so the order, the search and the filters run over the library rather
 * than over the fifty rows already loaded.
 */
import { FfiGroupSort, FfiSectionKind, FfiSectionSort } from 'veloqrs';
import {
  groupSortFor,
  sectionSortFor,
  sectionFiltersFor,
  sectionCountsOf,
  changedFromDefault,
  hidesBeyondDefault,
  rowProximity,
  NO_NARROWING,
  routeFiltersFor,
  narrowingChips,
  removeNarrowing,
  narrowingSortAfterWithin,
  narrowingBands,
  DEFAULT_SECTION_HIDE_FLAGS,
  type RoutesSortOption,
  type SectionsSortOption,
} from '@/features/routes/lib/routesScreenQuery';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

describe('routesScreenQuery', () => {
  vaultIt('maps every routes order the screen offers', () => {
    const expected: Record<RoutesSortOption, FfiGroupSort> = {
      nearby: FfiGroupSort.Nearby,
      activities: FfiGroupSort.Activities,
      distance: FfiGroupSort.Distance,
      name: FfiGroupSort.Name,
    };

    for (const [option, sort] of Object.entries(expected)) {
      expect(groupSortFor(option as RoutesSortOption)).toBe(sort);
    }
  });

  vaultIt('maps every sections order the screen offers', () => {
    const expected: Record<SectionsSortOption, FfiSectionSort> = {
      nearby: FfiSectionSort.Nearby,
      signature: FfiSectionSort.Signature,
      visits: FfiSectionSort.Visits,
      recent: FfiSectionSort.Last,
      gain: FfiSectionSort.Gain,
      grade: FfiSectionSort.Grade,
      distance: FfiSectionSort.Distance,
      name: FfiSectionSort.Name,
    };

    for (const [option, sort] of Object.entries(expected)) {
      expect(sectionSortFor(option as SectionsSortOption)).toBe(sort);
    }
  });

  it('sends the gain and grade orders to the engine as their own orders', () => {
    expect(sectionSortFor('gain')).toBe(FfiSectionSort.Gain);
    expect(sectionSortFor('grade')).toBe(FfiSectionSort.Grade);
  });

  it('sends the kind to the engine and clears only itself', () => {
    const narrowing = { ...NO_NARROWING, kind: 'climb' as const, lengthM: { min: 1000 } };
    expect(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, false, undefined, narrowing).kind).toBe(
      FfiSectionKind.Climb
    );
    expect(
      sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, false, undefined, {
        ...NO_NARROWING,
        kind: 'descent',
      }).kind
    ).toBe(FfiSectionKind.Descent);
    expect(Object.keys(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS))).not.toContain('kind');
    expect(narrowingChips(narrowing, 'sections')).toContain('kind');
    const cleared = removeNarrowing(narrowing, 'kind');
    expect(cleared.kind).toBeUndefined();
    expect(cleared.lengthM).toEqual({ min: 1000 });
  });

  it('sends Recently ridden to the engine as the most recent attempt first', () => {
    expect(sectionSortFor('recent')).toBe(FfiSectionSort.Last);
  });

  it('carries all four hide flags, not just the ones the default sets', () => {
    expect(
      sectionFiltersFor({
        custom: true,
        auto: false,
        disabled: true,
        unaccepted: true,
        wellnessLinks: false,
        recentRecords: false,
      })
    ).toEqual({
      hideCustom: true,
      hideAuto: false,
      hideDisabled: true,
      hideUnaccepted: true,
      onlyUnaccepted: false,
      recentRecordDays: 0,
      recentRecordMinOutings: 0,
      onlyWellnessLinks: false,
      markWellnessLinks: false,
      trendFilter: 0,
    });
  });

  it('asks for the wellness narrowing and the row marks only while the card shows', () => {
    const narrowed = { ...DEFAULT_SECTION_HIDE_FLAGS, wellnessLinks: true };

    expect(sectionFiltersFor(narrowed, true)).toMatchObject({
      onlyWellnessLinks: true,
      markWellnessLinks: true,
      trendFilter: 0,
    });
    expect(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, true)).toMatchObject({
      onlyWellnessLinks: false,
      markWellnessLinks: true,
      trendFilter: 0,
    });
    // A switch left on from before the card was hidden narrows nothing.
    expect(sectionFiltersFor(narrowed, false)).toMatchObject({
      onlyWellnessLinks: false,
      markWellnessLinks: false,
      trendFilter: 0,
    });
    expect(sectionFiltersFor(narrowed)).toMatchObject({ onlyWellnessLinks: false });
  });

  it('counts the wellness narrowing among the filters the athlete set', () => {
    expect(changedFromDefault({ ...DEFAULT_SECTION_HIDE_FLAGS, wellnessLinks: true })).toBe(1);
    expect(hidesBeyondDefault({ ...DEFAULT_SECTION_HIDE_FLAGS, wellnessLinks: true })).toBe(true);
  });

  it('sends the insights window and least outings while the recent record filter is on, and zero once cleared', () => {
    const window = { days: 14, minOutings: 3 };
    const on = { ...DEFAULT_SECTION_HIDE_FLAGS, recentRecords: true };

    expect(sectionFiltersFor(on, false, window)).toMatchObject({
      recentRecordDays: 14,
      recentRecordMinOutings: 3,
    });
    expect(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, false, window)).toMatchObject({
      recentRecordDays: 0,
      recentRecordMinOutings: 0,
    });
    // No window to send leaves the list unnarrowed rather than sending a zero-day window.
    expect(sectionFiltersFor(on)).toMatchObject({
      recentRecordDays: 0,
      recentRecordMinOutings: 0,
    });
  });

  it('counts the recent record filter among the filters the athlete set', () => {
    expect(changedFromDefault({ ...DEFAULT_SECTION_HIDE_FLAGS, recentRecords: true })).toBe(1);
    expect(hidesBeyondDefault({ ...DEFAULT_SECTION_HIDE_FLAGS, recentRecords: true })).toBe(true);
  });

  it('hides retired sections by default and nothing else', () => {
    expect(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS)).toEqual({
      hideCustom: false,
      hideAuto: false,
      hideDisabled: true,
      hideUnaccepted: false,
      onlyUnaccepted: false,
      recentRecordDays: 0,
      recentRecordMinOutings: 0,
      onlyWellnessLinks: false,
      markWellnessLinks: false,
      trendFilter: 0,
    });
  });

  describe('sectionCountsOf', () => {
    it('reads every count from the engine page, so a sport filter narrows the header and the Custom chip', () => {
      expect(
        sectionCountsOf({ sectionCount: 40, filteredSectionCount: 12, customCount: 2 })
      ).toEqual({ total: 40, shown: 12, custom: 2 });
    });

    it('shows the whole catalogue when the page has no filtered count', () => {
      expect(sectionCountsOf({ sectionCount: 40, customCount: 5 })).toEqual({
        total: 40,
        shown: 40,
        custom: 5,
      });
    });

    it('is zero before the first page has been read', () => {
      expect(sectionCountsOf(undefined)).toEqual({ total: 0, shown: 0, custom: 0 });
    });
  });

  describe('rowProximity', () => {
    vaultIt('shows no distance under any order but nearby', () => {
      expect(rowProximity('visits', 8900)).toBeNull();
      expect(rowProximity('name', 8900)).toBeNull();
    });

    it('carries the distance under nearby', () => {
      expect(rowProximity('nearby', 8900)).toBe(8900);
    });

    vaultIt('shows nothing for a distance the engine did not give', () => {
      expect(rowProximity('nearby', Number.NaN)).toBeNull();
      expect(rowProximity('nearby', undefined)).toBeNull();
    });
  });

  describe('narrowing', () => {
    const NEAR_AND_SLOW = {
      ...NO_NARROWING,
      withinKm: 10,
      trend: -1 as const,
      lengthM: { min: 2000, max: 8000 },
      lastDoneDays: 30,
    };

    it('sends every section control as its engine field, together with the kind flags', () => {
      expect(
        sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, false, undefined, NEAR_AND_SLOW)
      ).toMatchObject({
        hideDisabled: true,
        trendFilter: -1,
        maxAwayM: 10_000,
        minLengthM: 2000,
        maxLengthM: 8000,
        maxDaysSinceLast: 30,
      });
    });

    it('sends nothing for a control left off, so the query matches the unnarrowed one', () => {
      const sent = sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, false, undefined, NO_NARROWING);
      expect(sent).toEqual(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS));
      expect(Object.keys(sent)).not.toContain('maxAwayM');
    });

    it('sends every route control as its engine field in one query', () => {
      expect(
        routeFiltersFor({
          ...NO_NARROWING,
          withinKm: 25,
          lengthM: { min: 10_000 },
          usualTimeS: { min: 1800, max: 3600 },
          months: [12, 1, 2],
        })
      ).toEqual({
        maxAwayM: 25_000,
        minLengthM: 10_000,
        minUsualTimeS: 1800,
        maxUsualTimeS: 3600,
        months: [12, 1, 2],
        sportFamilies: [],
      });
    });

    it('sends routes no filters while nothing is set', () => {
      expect(routeFiltersFor(NO_NARROWING)).toEqual({ months: [], sportFamilies: [] });
    });

    it('lists one chip for each control that is set, and none for the others', () => {
      expect(narrowingChips(NO_NARROWING, 'sections')).toEqual([]);
      expect(narrowingChips(NEAR_AND_SLOW, 'sections')).toEqual([
        'within',
        'trend',
        'length',
        'lastDone',
      ]);
      // A control the list does not offer never draws a chip, even if state holds it.
      expect(narrowingChips(NEAR_AND_SLOW, 'routes')).toEqual(['within', 'length']);
    });

    it('removes only the chip named, leaving every other control set', () => {
      const without = removeNarrowing(NEAR_AND_SLOW, 'trend');
      expect(without.trend).toBe(0);
      expect(without.withinKm).toBe(10);
      expect(without.lengthM).toEqual({ min: 2000, max: 8000 });
      expect(without.lastDoneDays).toBe(30);
      expect(removeNarrowing(NEAR_AND_SLOW, 'length').lengthM).toEqual({});
      expect(removeNarrowing({ ...NO_NARROWING, months: [3, 4] }, 'months').months).toEqual([]);
    });

    it('moves the order to Nearby when Within is set, until the athlete picks another', () => {
      expect(narrowingSortAfterWithin('visits', false)).toBe('nearby');
      expect(narrowingSortAfterWithin('visits', true)).toBe('visits');
      expect(narrowingSortAfterWithin('nearby', false)).toBe('nearby');
    });

    it('sends the climb and the average grade of sections as their engine fields', () => {
      const sent = sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, false, undefined, {
        ...NO_NARROWING,
        climbM: { min: 50, max: 200 },
        gradePercent: { min: -8, max: -3 },
      });
      expect(sent).toMatchObject({
        minClimbM: 50,
        maxClimbM: 200,
        minGradePercent: -8,
        maxGradePercent: -3,
      });
      expect(Object.keys(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS))).not.toContain(
        'minGradePercent'
      );
    });

    it('sends the climb and the climb per kilometre of routes as their engine fields', () => {
      expect(
        routeFiltersFor({
          ...NO_NARROWING,
          climbM: { max: 100 },
          climbPerKm: { min: 20, max: 40 },
        })
      ).toEqual({
        maxClimbM: 100,
        minClimbPerKm: 20,
        maxClimbPerKm: 40,
        months: [],
        sportFamilies: [],
      });
    });

    it('draws one Climb chip, for whichever measure of it the list offers', () => {
      expect(narrowingChips({ ...NO_NARROWING, gradePercent: { min: 5 } }, 'sections')).toEqual([
        'climb',
      ]);
      expect(narrowingChips({ ...NO_NARROWING, climbPerKm: { min: 5 } }, 'routes')).toEqual([
        'climb',
      ]);
      // A measure the list does not offer never draws a chip.
      expect(narrowingChips({ ...NO_NARROWING, gradePercent: { min: 5 } }, 'routes')).toEqual([]);
      expect(narrowingChips({ ...NO_NARROWING, climbPerKm: { min: 5 } }, 'sections')).toEqual([]);
    });

    it('clears every measure of the Climb chip and nothing else', () => {
      const set = {
        ...NO_NARROWING,
        withinKm: 5,
        climbM: { min: 10 },
        gradePercent: { max: 2 },
        climbPerKm: { min: 3 },
      };
      const cleared = removeNarrowing(set, 'climb');
      expect(cleared).toMatchObject({ withinKm: 5, climbM: {}, gradePercent: {}, climbPerKm: {} });
    });

    it('offers contiguous round bands over the library bounds, open at both ends', () => {
      expect(narrowingBands(1200, 9800)).toEqual([
        { max: 2000 },
        { min: 2000, max: 4000 },
        { min: 4000, max: 6000 },
        { min: 6000, max: 8000 },
        { min: 8000 },
      ]);
    });

    it('offers no bands when the bounds are missing or equal', () => {
      expect(narrowingBands(undefined, 5000)).toEqual([]);
      expect(narrowingBands(4000, 4000)).toEqual([]);
    });
  });
});
