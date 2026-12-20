import type { GroupWithPolyline, RoutesScreenData, SectionWithPolyline } from 'veloqrs';
import { mergeHasMore, pageData, routesPageQuery } from '@/features/routes/lib/routesPageQuery';

const PAGING = { groupOffset: 100, sectionOffset: 50, groupLimit: 50, sectionLimit: 50 };

const ENGINE_GROUP = { groupId: 'engine-group' } as unknown as GroupWithPolyline;
const ENGINE_SECTION = { id: 'engine-section' } as unknown as SectionWithPolyline;
const ACCUMULATED_GROUP = { groupId: 'accumulated-group' } as unknown as GroupWithPolyline;
const ACCUMULATED_SECTION = { id: 'accumulated-section' } as unknown as SectionWithPolyline;

const ENGINE = {
  activityCount: 1105,
  groupCount: 91,
  sectionCount: 63,
  filteredGroupCount: 80,
  filteredSectionCount: 41,
  oldestDate: 1704067200,
  newestDate: 1767225600,
  unacceptedAutoCount: 3,
  acceptedAutoCount: 4,
  customCount: 5,
  removedCount: 6,
  ledgerRetiredCount: 7,
  archivedRetiredCount: 8,
  availableSportTypes: ['Ride'],
  groups: [ENGINE_GROUP],
  sections: [ENGINE_SECTION],
  hasMoreGroups: true,
  hasMoreSections: true,
  groupsDirty: true,
  groupEmptyReason: 'nothing-yet',
  sectionEmptyReason: 'none-in-range',
} as unknown as RoutesScreenData;

const ACCUMULATED = {
  groups: [ACCUMULATED_GROUP],
  sections: [ACCUMULATED_SECTION],
  hasMoreGroups: false,
  hasMoreSections: false,
};

describe('routesPageQuery', () => {
  vaultIt('reads both lists at their offsets when both are paged', () => {
    expect(routesPageQuery('both', PAGING)).toEqual(PAGING);
  });

  vaultIt('reads no sections when paging groups', () => {
    expect(routesPageQuery('groups', PAGING)).toEqual({
      groupOffset: 100,
      groupLimit: 50,
      sectionOffset: 0,
      sectionLimit: 0,
    });
  });

  vaultIt('reads no groups when paging sections', () => {
    expect(routesPageQuery('sections', PAGING)).toEqual({
      groupOffset: 0,
      groupLimit: 0,
      sectionOffset: 50,
      sectionLimit: 50,
    });
  });
});

describe('pageData', () => {
  vaultIt('carries every engine field through and takes the accumulated lists', () => {
    expect(pageData(ENGINE, ACCUMULATED)).toEqual({
      ...ENGINE,
      ...ACCUMULATED,
      groupsDirty: true,
    });
  });

  vaultIt('reads groupsDirty as false when the engine leaves it out', () => {
    const engine = { ...ENGINE, groupsDirty: undefined } as unknown as RoutesScreenData;
    expect(pageData(engine, ACCUMULATED).groupsDirty).toBe(false);
  });

  vaultIt('takes the filter ranges from the head read on a later page', () => {
    const head = {
      ...ENGINE,
      routeLengthMinM: 1000,
      routeLengthMaxM: 9000,
      routeUsualTimeMinS: 300,
      routeUsualTimeMaxS: 900,
      routeSportFamilies: ['Ride'],
    } as unknown as RoutesScreenData;
    const later = {
      ...ENGINE,
      routeLengthMinM: undefined,
      routeLengthMaxM: undefined,
      routeUsualTimeMinS: undefined,
      routeUsualTimeMaxS: undefined,
      routeSportFamilies: [],
    } as unknown as RoutesScreenData;
    const page = pageData(later, ACCUMULATED, head);
    expect(page.routeLengthMinM).toBe(1000);
    expect(page.routeLengthMaxM).toBe(9000);
    expect(page.routeUsualTimeMinS).toBe(300);
    expect(page.routeUsualTimeMaxS).toBe(900);
    expect(page.routeSportFamilies).toEqual(['Ride']);
  });
});

describe('mergeHasMore', () => {
  // An empty page at offset zero of a list with any rows reads as having more.
  const zeroLimitAnswer = { hasMoreGroups: true, hasMoreSections: true };

  it('keeps a finished section list finished across a groups read', () => {
    expect(
      mergeHasMore(
        'groups',
        { ...zeroLimitAnswer, hasMoreGroups: false },
        { hasMoreGroups: true, hasMoreSections: false }
      )
    ).toEqual({ hasMoreGroups: false, hasMoreSections: false });
  });

  it('keeps a finished group list finished across a sections read', () => {
    expect(
      mergeHasMore(
        'sections',
        { ...zeroLimitAnswer, hasMoreSections: false },
        { hasMoreGroups: false, hasMoreSections: true }
      )
    ).toEqual({ hasMoreGroups: false, hasMoreSections: false });
  });

  it('keeps an unfinished list unfinished while the other is paged', () => {
    expect(
      mergeHasMore(
        'groups',
        { hasMoreGroups: true, hasMoreSections: false },
        { hasMoreGroups: true, hasMoreSections: true }
      )
    ).toEqual({ hasMoreGroups: true, hasMoreSections: true });
  });

  it('takes both answers from a read of both lists', () => {
    expect(
      mergeHasMore(
        'both',
        { hasMoreGroups: true, hasMoreSections: false },
        { hasMoreGroups: false, hasMoreSections: true }
      )
    ).toEqual({ hasMoreGroups: true, hasMoreSections: false });
  });
});
