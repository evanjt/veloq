import { FlatList, StyleSheet } from 'react-native';
import { fireEvent, render, screen, act } from '@testing-library/react-native';
import type { FfiCatalogueEmptyReason, GroupWithPolyline, SectionWithPolyline } from 'veloqrs';
import { RoutesList } from '@/features/routes/components/RoutesList';
import { TAB_BAR_SAFE_PADDING } from '@/shared/ui/tabBarClearance';
import { SectionsList } from '@/features/routes/components/SectionsList';
import type { CutoverSummary } from '@/features/routes/hooks/useCutoverSummary';
import type { DetectionHold } from '@/features/routes/hooks/useDetectionHold';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';
import { NO_NARROWING, type SectionHideFlags } from '@/features/routes/lib/routesScreenQuery';
import type { NarrowingControl } from '@/features/routes/components/CatalogueListHeader';
import { SelectButton } from '@/shared/ui';
import {
  fromRoute,
  opening,
  pageOpening,
  toRoute,
  type PageState,
  MAX_PAGE,
  joined,
  moreAfter,
  queryFor,
  sortedBy,
  withFamily,
  ROUTE_FAMILIES,
  type ListState,
} from '../../../web/connect/routesList';
import { parse, write } from '../../../web/connect/router';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/features/routes/hooks/useWellnessLinksShown', () => ({
  useWellnessLinksShown: () => false,
}));

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysWithValues(),
    () => require('../__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
      useMetricSystem: () => true,
      useAppSettings: () => ({ settings: {} }),
    }),
    () => ({
      useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/shared/app/useCacheDays', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useCacheDays', [
    () => ({ useCacheDays: () => 30 }),
    () => jest.requireActual('@/shared/app/useCacheDays'),
  ])
);

jest.mock('@/features/routes/components/DataRangeFooter', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/components/DataRangeFooter', [
    () => ({
      DataRangeFooter: () => null,
    }),
    () => jest.requireActual('@/features/routes/components/DataRangeFooter'),
  ])
);

jest.mock('@/features/routes/hooks/useEngine', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/hooks/useEngine', [
    () => ({}),
    () => jest.requireActual('@/features/routes/hooks/useEngine'),
  ])
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () => require('../__shared__/veloqrsStub').withOverrides(),
    () => require('../__shared__/veloqrsStub'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionRescan', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionRescan',
    [
      () => jest.requireActual('@/features/routes/hooks/useSectionRescan'),
      () => ({
        useSectionRescan: () => ({ rescan: mockRescan, isScanning: false, refusal: null }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useDetectionHold', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useDetectionHold',
    [
      () => jest.requireActual('@/features/routes/hooks/useDetectionHold'),
      () => ({
        ...jest.requireActual('@/features/routes/hooks/useDetectionHold'),
        useDetectionHold: () => mockHold,
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useElevationBackfill', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useElevationBackfill',
    [
      () => jest.requireActual('@/features/routes/hooks/useElevationBackfill'),
      () => ({
        useElevationBackfill: () => mockElevation,
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useCutoverSummary', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useCutoverSummary',
    [
      () => jest.requireActual('@/features/routes/hooks/useCutoverSummary'),
      () => ({
        useCutoverSummary: () => mockCutover,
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
        useSectionCommands: () => ({ removeSection: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: () => ({ enableSection: jest.fn(), subscribe: () => () => {} }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/useSyncStatus',
    [
      () => jest.requireActual('@/shared/native/useSyncStatus'),
      () => ({ useSyncState: () => null }),
    ],
    1
  )
);

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [() => jest.requireActual('@/shared/app/navigation'), () => ({ navigateTo: jest.fn() })],
    1
  )
);

jest.mock('@/shared/app/historyRange', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/historyRange',
    [
      () => jest.requireActual('@/shared/app/historyRange'),
      () => ({ openHistoryRange: jest.fn(), useHistoryRangeOffered: () => true }),
    ],
    1
  )
);

jest.mock('@/features/routes/components/RouteRow', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/components/RouteRow',
    [
      () => jest.requireActual('@/features/routes/components/RouteRow'),
      () => ({ RouteRow: () => null }),
    ],
    1
  )
);

jest.mock('@/features/routes/lib/batchGroupToRouteGroup', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/lib/batchGroupToRouteGroup',
    [
      () => jest.requireActual('@/features/routes/lib/batchGroupToRouteGroup'),
      () => ({
        batchGroupToRouteGroup: (group: { groupId: string }) => ({ id: group.groupId }),
      }),
    ],
    1
  )
);

jest.mock('expo-linear-gradient', () =>
  require('../__shared__/moduleVariants').variants(
    'expo-linear-gradient',
    [
      () => jest.requireActual('expo-linear-gradient'),
      () => {
        const { View } = require('react-native');
        return { ...jest.requireActual('expo-linear-gradient'), LinearGradient: View };
      },
    ],
    1
  )
);

const mockRescan = jest.fn();

let mockHold: DetectionHold = null;

let mockElevation: ElevationBackfillState | undefined;

let mockCutover: Partial<CutoverSummary> = { phase: 'idle' };

const menuOf = (testID: string) => {
  const menu = screen.UNSAFE_getAllByType(SelectButton).find((b) => b.props.testID === testID);
  if (!menu) throw new Error(`no ${testID} menu`);
  return menu;
};

const openFilters = (kind: 'routes' | 'sections') =>
  act(async () => fireEvent.press(screen.getByTestId(`${kind}-filters`)));

const noChips = () => expect(screen.queryAllByTestId(/^sport-filter-chip-/)).toHaveLength(0);

function narrowControl(value: NarrowingControl['value']) {
  const onChange = jest.fn();
  const control: NarrowingControl = {
    value,
    onChange,
    hasPosition: true,
    onNeedPosition: jest.fn(),
    bounds: {},
  };
  return { control, onChange };
}

async function routes(
  sportType: string | undefined,
  sportOptions: string[] = ['Ride', 'Run'],
  narrow?: NarrowingControl
) {
  const onSportChange = jest.fn();
  const group = (id: string) => ({
    groupId: id,
    name: id,
    sportType: 'Ride',
    activityCount: 3,
    encodedPolyline: '',
  });
  await render(
    <RoutesList
      onRefresh={jest.fn()}
      batchGroups={[group('a'), group('b')] as never}
      sortOption="activities"
      onSortChange={jest.fn()}
      searchQuery=""
      onSearchChange={jest.fn()}
      totalGroupCount={4}
      shownGroupCount={2}
      sportOptions={sportOptions}
      sportType={sportType}
      onSportChange={onSportChange}
      narrow={narrow}
    />
  );
  return onSportChange;
}

const section = (id: string) =>
  ({
    id,
    name: id,
    sectionType: 'auto',
    sportTypes: ['Ride'],
    encodedPolyline: '',
    distanceMeters: 1000,
    visitCount: 1,
    isUserDefined: true,
    disabled: false,
  }) as unknown as SectionWithPolyline;

interface SectionsOver {
  sportType?: string;
  sportOptions?: string[];
  hiddenFilters?: SectionHideFlags;
  removedSectionCount?: number;
  customSectionCount?: number;
  unacceptedAutoCount?: number;
  narrow?: NarrowingControl;
}

async function sections(over: SectionsOver = {}) {
  const onSportChange = jest.fn();
  const onHiddenFiltersChange = jest.fn();
  await render(
    <SectionsList
      batchSections={[section('a'), section('b')]}
      totalSectionCount={2}
      sortOption="name"
      onSortChange={jest.fn()}
      searchQuery=""
      onSearchChange={jest.fn()}
      hiddenFilters={
        over.hiddenFilters ?? {
          custom: false,
          auto: false,
          disabled: true,
          unaccepted: false,
          wellnessLinks: false,
          recentRecords: false,
        }
      }
      onHiddenFiltersChange={onHiddenFiltersChange}
      unacceptedAutoCount={over.unacceptedAutoCount ?? 0}
      acceptedAutoCount={1}
      customSectionCount={over.customSectionCount ?? 0}
      removedSectionCount={over.removedSectionCount ?? 0}
      sportOptions={over.sportOptions ?? ['Ride', 'Run', 'Hike']}
      sportType={over.sportType}
      onSportChange={onSportChange}
      narrow={over.narrow}
    />
  );
  return { onSportChange, onHiddenFiltersChange };
}

function holdEverything() {
  mockCutover = { phase: 'failed' };
  mockHold = 'elevation-running';
  mockElevation = {
    phase: 'fetching',
    completed: 3,
    total: 40,
    failed: 0,
    remaining: 37,
    isRunning: true,
    isPaused: false,
  };
}

const onSection = (ids: string[]): PageState => ({
  ...pageOpening(),
  focus: 'sections',
  sections: { ...opening('sections', 's1'), ids },
});

const withList = (kind: 'routes' | 'sections', over: Partial<ListState>): PageState => {
  const page = pageOpening();
  return { ...page, [kind]: { ...page[kind], ...over } };
};

afterAll(settleVariants);

describe('RoutesList', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/features/routes/components/DataRangeFooter', 0);
    useVariant('@/features/routes/hooks/useEngine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    useVariant('@/features/routes/hooks/useCutoverSummary', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/historyRange', 0);
    useVariant('@/features/routes/components/RouteRow', 0);
    useVariant('@/features/routes/lib/batchGroupToRouteGroup', 0);
    useVariant('expo-linear-gradient', 0);
  });

  describe('RoutesList with an empty page', () => {
    function renderList(props: {
      searchQuery: string;
      totalGroupCount: number;
      emptyReason?: FfiCatalogueEmptyReason;
      sportType?: string;
      onClearFilters?: () => void;
    }) {
      return render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={[]}
          sortOption="activities"
          onSortChange={jest.fn()}
          onSearchChange={jest.fn()}
          onSportChange={jest.fn()}
          onClearFilters={jest.fn()}
          shownGroupCount={0}
          {...props}
        />
      );
    }

    it('says the library is empty, with Record, when nothing is stored', async () => {
      await renderList({
        searchQuery: '',
        totalGroupCount: 0,
        emptyReason: { tag: 'LibraryEmpty' } as FfiCatalogueEmptyReason,
      });
      expect(screen.getByText('feed.emptyLibrary.emptyTitle')).toBeTruthy();
      expect(screen.getByText('feed.emptyLibrary.record')).toBeTruthy();
      expect(screen.queryByText('routes.emptyNoGps')).toBeNull();
    });

    it('names the sport that emptied the list and clears every filter in one tap', async () => {
      const onClearFilters = jest.fn();
      await renderList({ searchQuery: '', sportType: 'Swim', totalGroupCount: 42, onClearFilters });
      expect(screen.getByText(/^routes\.noRoutesFor:.*activityTypes\.Swim/)).toBeTruthy();

      await fireEvent.press(screen.getByTestId('routes-clear-filters'));
      expect(onClearFilters).toHaveBeenCalledTimes(1);
    });

    it('names the engine refusal and retries in place when the page read failed', async () => {
      const onRetry = jest.fn();
      await render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={[]}
          sortOption="activities"
          onSortChange={jest.fn()}
          onSearchChange={jest.fn()}
          searchQuery=""
          totalGroupCount={0}
          shownGroupCount={0}
          loadError={{ tag: 'Busy', message: 'a job is running' }}
          onRetry={onRetry}
        />
      );
      expect(screen.getByText('engine.failure.busy')).toBeTruthy();
      expect(screen.queryByText('emptyState.error.description')).toBeNull();
      await fireEvent.press(screen.getByText('common.retry'));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });

  describe('RoutesList nearby distance', () => {
    /**
     * Scenario: the engine orders the Routes list by distance from the athlete and
     * returns that distance on each row.
     *
     * Expected behaviour: a row prints the engine's figure, and a row the engine
     * measured nothing for prints no distance. The list measures nothing itself.
     */
    function group(id: string, nearbyDistanceMeters: number | undefined): GroupWithPolyline {
      return {
        groupId: id,
        representativeId: `${id}-rep`,
        activityCount: 3,
        customName: `Quarry ${id}`,
        bounds: { minLat: 10, maxLat: 12, minLng: 10, maxLng: 12 },
        distanceMeters: 8000,
        encodedPolyline: new Uint8Array(),
        sportTypes: ['Ride'],
        bestTime: undefined,
        nearbyDistanceMeters,
      } as unknown as GroupWithPolyline;
    }

    it('prints the distance the engine returned with the row', async () => {
      await render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={[group('a', 4200), group('b', undefined)]}
          sortOption="nearby"
          onSortChange={jest.fn()}
          onSearchChange={jest.fn()}
          onSportChange={jest.fn()}
          onClearFilters={jest.fn()}
          searchQuery=""
          totalGroupCount={2}
          shownGroupCount={2}
        />
      );
      const label = (id: string) =>
        screen.getByTestId(`route-row-${id}-touch`).props.accessibilityLabel as string;
      expect(label('a')).toContain('4.2');
      expect(label('b')).not.toContain('4.2');
    });

    it('prints a route usual time with no narrowing set, and none for a route without one', async () => {
      const withTime = { ...group('a', undefined), usualTimeS: 2736 };
      await render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={[withTime, group('b', undefined)]}
          sortOption="activities"
          onSortChange={jest.fn()}
          onSearchChange={jest.fn()}
          onSportChange={jest.fn()}
          onClearFilters={jest.fn()}
          searchQuery=""
          totalGroupCount={2}
          shownGroupCount={2}
        />
      );
      const label = (id: string) =>
        screen.getByTestId(`route-row-${id}-touch`).props.accessibilityLabel as string;
      expect(label('a')).toContain('narrow.usualTimeRow');
      expect(label('b')).not.toContain('narrow.usualTimeRow');
    });
  });

  describe('RoutesList end padding', () => {
    /**
     * Scenario: the Routes list ends under the tab bar, which floats over its foot.
     *
     * Expected behaviour: on a tab route the content's bottom padding clears the bar, for a page
     * of routes and for an empty one, so the last row is not part covered.
     */
    let segments: jest.SpyInstance;

    beforeEach(() => {
      segments = jest
        .spyOn(jest.requireMock('expo-router'), 'useSegments')
        .mockReturnValue(['(tabs)', 'insights']);
    });

    afterEach(() => {
      segments.mockRestore();
    });

    const route = {
      groupId: 'a',
      representativeId: 'a-rep',
      activityCount: 3,
      customName: 'Quarry a',
      bounds: { minLat: 10, maxLat: 12, minLng: 10, maxLng: 12 },
      distanceMeters: 8000,
      encodedPolyline: new Uint8Array(),
      sportTypes: ['Ride'],
      bestTime: undefined,
    } as unknown as GroupWithPolyline;

    const cases: [string, GroupWithPolyline[]][] = [
      ['a page of routes', [route]],
      ['an empty page', []],
    ];

    it.each(cases)('ends the content above the tab bar over %s', (_name, batchGroups) => {
      const tree = render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={batchGroups}
          sortOption="activities"
          onSortChange={jest.fn()}
          onSearchChange={jest.fn()}
          onSportChange={jest.fn()}
          onClearFilters={jest.fn()}
          searchQuery=""
          totalGroupCount={batchGroups.length}
          shownGroupCount={batchGroups.length}
        />
      );

      const { paddingBottom } = StyleSheet.flatten(
        tree.UNSAFE_getByType(FlatList).props.contentContainerStyle
      );
      expect(paddingBottom).toBeGreaterThanOrEqual(TAB_BAR_SAFE_PADDING);
    });
  });
});

describe('catalogueListHeader', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/features/routes/components/DataRangeFooter', 0);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 1);
    useVariant('@/features/routes/hooks/useDetectionHold', 1);
    useVariant('@/features/routes/hooks/useElevationBackfill', 1);
    useVariant('@/features/routes/hooks/useCutoverSummary', 1);
    useVariant('@/features/routes/hooks/useCustomSections', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/historyRange', 0);
    useVariant('@/features/routes/components/RouteRow', 0);
    useVariant('@/features/routes/lib/batchGroupToRouteGroup', 0);
    useVariant('expo-linear-gradient', 0);
  });

  /**
   * Scenario: an athlete with several sports opens the routes or the sections
   * list while the section rebuild has failed, detection is held on the
   * elevation download and elevation is still owed.
   *
   * Expected behaviour: both lists share one header, a search and then one row
   * holding the count, the sport menu and the sort, so the first row of the list
   * sits near the top of the screen. The sections list folds its statuses into
   * one notice whose tap reveals the rest, keeps its kind filters behind one
   * button that counts the filters set, and draws no bare rescan glyph.
   */

  beforeEach(() => {
    mockHold = null;
    mockElevation = undefined;
    mockCutover = { phase: 'idle' };
    mockRescan.mockClear();
  });

  describe('the sections list header', () => {
    it('folds every status into one notice and keeps the filters behind one control', async () => {
      holdEverything();
      await sections({ removedSectionCount: 2, customSectionCount: 1, unacceptedAutoCount: 1 });

      expect(screen.getAllByTestId('sections-status')).toHaveLength(1);
      // The failed rebuild leads, and the hold and the download wait behind the tap.
      expect(screen.getByText('settings.cutoverFailed')).toBeTruthy();
      expect(screen.queryByText('sections.detectionPausedElevation')).toBeNull();
      expect(screen.queryByText('settings.elevationBackfillProgress')).toBeNull();

      expect(screen.getAllByTestId('sections-filters')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'sections.removedCount' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'routes.customCount' })).toBeNull();
      noChips();
    });

    it('shows the statuses behind the notice when it is tapped', async () => {
      holdEverything();
      await sections();

      await fireEvent.press(screen.getByTestId('sections-status'));

      expect(screen.getByText('settings.cutoverFailed')).toBeTruthy();
      expect(screen.getByText('sections.detectionPausedElevation')).toBeTruthy();
      expect(screen.getByText('settings.elevationBackfillProgress')).toBeTruthy();
    });

    it('draws no notice while nothing holds', async () => {
      await sections();
      expect(screen.queryByTestId('sections-status')).toBeNull();
    });

    it('opens the kind filters from the one control, which counts the filters set', async () => {
      const { onHiddenFiltersChange } = await sections({
        removedSectionCount: 2,
        customSectionCount: 1,
        hiddenFilters: {
          custom: true,
          auto: false,
          disabled: false,
          unaccepted: false,
          wellnessLinks: false,
          recentRecords: false,
        },
      });

      expect(screen.getByTestId('sections-filters')).toHaveTextContent('routes.filtersCount');
      await fireEvent.press(screen.getByTestId('sections-filters'));
      await fireEvent.press(screen.getByRole('button', { name: 'sections.removedCount' }));
      expect(onHiddenFiltersChange).toHaveBeenCalledWith({
        custom: true,
        auto: false,
        disabled: true,
        unaccepted: false,
        wellnessLinks: false,
        recentRecords: false,
      });
    });

    it('removes only the chip pressed, and clears every control from one button', async () => {
      const { control, onChange } = narrowControl({
        ...NO_NARROWING,
        withinKm: 5,
        trend: 1,
        lastDoneDays: 30,
      });
      await sections({ narrow: control });

      await fireEvent.press(screen.getByTestId('sections-clear-trend'));
      expect(onChange).toHaveBeenLastCalledWith({ ...control.value, trend: 0 });

      await fireEvent.press(screen.getByTestId('sections-clear-lastDone'));
      const { lastDoneDays: _off, ...withoutLastDone } = control.value;
      expect(onChange).toHaveBeenLastCalledWith(withoutLastDone);

      await fireEvent.press(screen.getByTestId('sections-clear-all'));
      expect(onChange).toHaveBeenLastCalledWith(NO_NARROWING);
    });

    it('narrows to the sport chosen from the menu, and widens again from All', async () => {
      const { onSportChange } = await sections();
      noChips();

      await openFilters('sections');
      await act(async () => menuOf('sections-sport').props.onChange('Run'));
      expect(onSportChange).toHaveBeenLastCalledWith('Run');
      await act(async () =>
        menuOf('sections-sport').props.onChange(menuOf('sections-sport').props.options[0].value)
      );
      expect(onSportChange).toHaveBeenLastCalledWith(undefined);
    });
  });

  describe('the routes list header', () => {
    it('removes only the chip pressed, and clears every control from one button', async () => {
      const { control, onChange } = narrowControl({
        ...NO_NARROWING,
        withinKm: 10,
        lengthM: { min: 10_000, max: 25_000 },
        months: [12, 1, 2],
      });
      const onSportChange = await routes('Ride', ['Ride', 'Run'], control);

      await fireEvent.press(screen.getByTestId('routes-clear-months'));
      expect(onChange).toHaveBeenLastCalledWith({ ...control.value, months: [] });
      expect(onSportChange).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByTestId('routes-clear-within'));
      const { withinKm: _off, ...withoutWithin } = control.value;
      expect(onChange).toHaveBeenLastCalledWith(withoutWithin);

      await fireEvent.press(screen.getByTestId('routes-clear-all'));
      expect(onChange).toHaveBeenLastCalledWith(NO_NARROWING);
      expect(onSportChange).toHaveBeenCalledWith(undefined);
    });

    it('draws no chip for a control that is off', async () => {
      const { control } = narrowControl(NO_NARROWING);
      await routes(undefined, ['Ride', 'Run'], control);
      expect(screen.queryByTestId('routes-clear-within')).toBeNull();
      expect(screen.queryByTestId('routes-clear-all')).toBeNull();
    });

    it('asks for the position, and sets nothing, when Within is pressed without one', async () => {
      const { control, onChange } = narrowControl(NO_NARROWING);
      control.hasPosition = false;
      await routes(undefined, ['Ride', 'Run'], control);
      await openFilters('routes');

      await fireEvent.press(screen.getByTestId('narrow-within-25'));

      expect(control.onNeedPosition).toHaveBeenCalledWith(25);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('narrows to the sport chosen from the menu', async () => {
      const onSportChange = await routes(undefined);
      noChips();
      await openFilters('routes');
      await act(async () => menuOf('routes-sport').props.onChange('Run'));
      expect(onSportChange).toHaveBeenCalledWith('Run');
    });
  });
});

describe('connectPageCompareOverlay', () => {
  beforeAll(() => {
    useVariant('react-i18next', 2);
    useVariant('@/shared/app', 3);
    useVariant('@/shared/app/useCacheDays', 1);
    useVariant('@/features/routes/components/DataRangeFooter', 1);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    useVariant('@/features/routes/hooks/useCutoverSummary', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/historyRange', 0);
    useVariant('@/features/routes/components/RouteRow', 0);
    useVariant('@/features/routes/lib/batchGroupToRouteGroup', 0);
    useVariant('expo-linear-gradient', 0);
  });

  /**
   * Scenario: the passes a section page compares are carried in the address and
   * compared.
   *
   * Expected behaviour: the selection round-trips through the hash as the `ids`
   * query, and a selection of one names no comparison.
   */

  describe('the section selection in the address', () => {
    it('round-trips the compared ids through the hash', () => {
      const hash = write(toRoute(onSection(['p2', 'x,y', 'p9'])));
      expect(hash).toContain('ids=');
      expect(fromRoute(parse(hash))?.sections.ids).toEqual(['p2', 'x,y', 'p9']);
    });
  });
});

describe('connectPageRoutesList', () => {
  beforeAll(() => {
    useVariant('react-i18next', 2);
    useVariant('@/shared/app', 3);
    useVariant('@/shared/app/useCacheDays', 1);
    useVariant('@/features/routes/components/DataRangeFooter', 1);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('veloqrs', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    useVariant('@/features/routes/hooks/useCutoverSummary', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/historyRange', 0);
    useVariant('@/features/routes/components/RouteRow', 0);
    useVariant('@/features/routes/lib/batchGroupToRouteGroup', 0);
    useVariant('expo-linear-gradient', 0);
  });

  /**
   * Scenario: the routes and sections pages keep their sort, search, chips and
   * selected row in the address, and ask the engine for the list they name.
   *
   * Expected behaviour: each sort and chip becomes the engine query the phone's
   * own list sends; the address round-trips every state and drops what is at its
   * default; the pass table orders by date, time and gap to the fastest pass and
   * marks that pass.
   */

  describe('the routes sport chips', () => {
    it('asks the engine for a member of the family the chip names, and for none with no chip', () => {
      expect(queryFor(pageOpening()).groupSportType).toBeNull();
      const asked = ROUTE_FAMILIES.map(
        (family) => queryFor(withList('routes', { family })).groupSportType
      );
      expect(asked).toEqual(['Ride', 'Run', 'Swim', 'Walk']);
      expect(queryFor(withList('routes', { family: 'ride' })).sectionSportType).toBeNull();
    });

    it('keeps the chip in the address and reads it back', () => {
      const page = withList('routes', { family: 'run' });
      const route = toRoute(page);
      expect(route.query).toContainEqual(['sport', 'run']);
      expect(fromRoute(route)?.routes.family).toBe('run');
      expect(toRoute(pageOpening()).query.some(([key]) => key === 'sport')).toBe(false);
    });

    it('turns the chip off when pressed again and swaps it when another is pressed', () => {
      const on = withFamily(opening('routes'), 'ride');
      expect(on.family).toBe('ride');
      expect(withFamily(on, 'run').family).toBe('run');
      expect(withFamily(on, 'ride').family).toBeNull();
    });
  });

  describe('the direction of a list', () => {
    it('opens each list in its own first direction', () => {
      expect(opening('routes')).toMatchObject({ sort: 'activities', descending: true });
      expect(opening('sections')).toMatchObject({ sort: 'visits', descending: true });
      expect(queryFor(pageOpening())).toMatchObject({
        groupDescending: true,
        sectionDescending: true,
      });
    });

    it('sorts a measure high to low first and a name low to high first', () => {
      const distance = sortedBy(opening('routes'), 'distance');
      expect(distance).toMatchObject({ sort: 'distance', descending: true });
      expect(sortedBy(opening('routes'), 'name')).toMatchObject({
        sort: 'name',
        descending: false,
      });
    });

    it('reverses on a second press of the same column and asks the engine for it', () => {
      const first = withList('routes', sortedBy(opening('routes'), 'distance'));
      expect(write(toRoute(first))).toBe('#/routes?rsort=distance%3Adesc');
      const second = withList('routes', sortedBy(first.routes, 'distance'));
      expect(write(toRoute(second))).toBe('#/routes?rsort=distance%3Aasc');
      expect(queryFor(second)).toMatchObject({ groupSort: 'distance', groupDescending: false });
      expect(fromRoute(parse(write(toRoute(second))))?.routes).toMatchObject({
        sort: 'distance',
        descending: false,
      });
    });
  });

  describe('the whole-collection browse', () => {
    it('asks each page at the engine cap with the offset advancing by it', () => {
      const page = pageOpening();
      expect(queryFor(page)).toMatchObject({
        groupLimit: MAX_PAGE,
        sectionLimit: MAX_PAGE,
        groupOffset: 0,
        sectionOffset: 0,
      });
      expect(queryFor(page, 2)).toMatchObject({
        groupOffset: 2 * MAX_PAGE,
        sectionOffset: 2 * MAX_PAGE,
      });
    });

    it('joins pages into one answer: rows in order, the last page deciding whether more is left', () => {
      const answer = (sections: string[], hasMoreSections: boolean) =>
        ({
          activityCount: 9,
          groups: [],
          sections: sections.map((id) => ({ id })),
          hasMoreGroups: false,
          hasMoreSections,
          filteredSectionCount: 5,
        }) as never;
      const whole = joined([answer(['a', 'b'], true), answer(['c'], false)]);
      expect(whole.sections.map((row: { id: string }) => row.id)).toEqual(['a', 'b', 'c']);
      expect(whole.hasMoreSections).toBe(false);
      expect(whole.filteredSectionCount).toBe(5);
    });

    it('wants another page only while the list in view has more and the last page held rows', () => {
      const page = (rows: number, more: boolean) =>
        ({
          groups: [],
          sections: Array(rows).fill({}),
          hasMoreGroups: false,
          hasMoreSections: more,
        }) as never;
      expect(moreAfter(page(100, true), 'sections')).toBe(true);
      expect(moreAfter(page(100, false), 'sections')).toBe(false);
      expect(moreAfter(page(0, true), 'sections')).toBe(false);
      expect(moreAfter(page(100, true), 'routes')).toBe(false);
    });
  });
});
