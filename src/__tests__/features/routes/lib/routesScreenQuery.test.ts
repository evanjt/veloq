/**
 * Scenario: the routes screen holds a sort chip, a search box and four hide
 * toggles, and the engine pages the catalogue.
 *
 * Expected behaviour: every one of those reaches the engine as part of the
 * query, so the order, the search and the filters run over the library rather
 * than over the fifty rows already loaded.
 */
import { FfiGroupSort, FfiSectionSort } from 'veloqrs';
import {
  groupSortFor,
  sectionSortFor,
  sectionFiltersFor,
  sectionCountsOf,
  changedFromDefault,
  hidesBeyondDefault,
  rowProximity,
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
      distance: FfiSectionSort.Distance,
      name: FfiSectionSort.Name,
    };

    for (const [option, sort] of Object.entries(expected)) {
      expect(sectionSortFor(option as SectionsSortOption)).toBe(sort);
    }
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
    });
  });

  it('asks for the wellness narrowing and the row marks only while the card shows', () => {
    const narrowed = { ...DEFAULT_SECTION_HIDE_FLAGS, wellnessLinks: true };

    expect(sectionFiltersFor(narrowed, true)).toMatchObject({
      onlyWellnessLinks: true,
      markWellnessLinks: true,
    });
    expect(sectionFiltersFor(DEFAULT_SECTION_HIDE_FLAGS, true)).toMatchObject({
      onlyWellnessLinks: false,
      markWellnessLinks: true,
    });
    // A switch left on from before the card was hidden narrows nothing.
    expect(sectionFiltersFor(narrowed, false)).toMatchObject({
      onlyWellnessLinks: false,
      markWellnessLinks: false,
    });
    expect(sectionFiltersFor(narrowed)).toMatchObject({ onlyWellnessLinks: false });
  });

  it('counts the wellness narrowing among the filters the athlete set', () => {
    expect(changedFromDefault({ ...DEFAULT_SECTION_HIDE_FLAGS, wellnessLinks: true })).toBe(1);
    expect(hidesBeyondDefault({ ...DEFAULT_SECTION_HIDE_FLAGS, wellnessLinks: true })).toBe(true);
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
});
