import React from 'react';
import { fireEvent, render, screen, act, within } from '@testing-library/react-native';
import type {
  FfiCatalogueEmptyReason,
  GroupWithPolyline,
  SectionWithPolyline,
  PreviewCentre,
} from 'veloqrs';
import { RoutesList } from '@/features/routes/components/RoutesList';
import { SectionsList } from '@/features/routes/components/SectionsList';
import type { CutoverSummary } from '@/features/routes/hooks/useCutoverSummary';
import type { DetectionHold } from '@/features/routes/hooks/useDetectionHold';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';
import { NO_NARROWING, type SectionHideFlags } from '@/features/routes/lib/routesScreenQuery';
import type { NarrowingControl } from '@/features/routes/components/CatalogueListHeader';
import { IconButton, SelectButton, ToggleButton, selectLabel } from '@/shared/ui';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { StyleSheet } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { SectionsListFiltersBar } from '@/features/routes/components/SectionsListFiltersBar';
import { PreviewCentrePicker } from '@/features/routes/components/preview/PreviewCentrePicker';
import { fallbackLetter } from '@/features/routes/lib/labelPreviewCentres';
import { colors } from '@/theme';
import {
  fromRoute,
  opening,
  pageOpening,
  toRoute,
  type PageState,
  CHIPS,
  ROUTE_SORTS,
  SECTION_SORTS,
  MAX_PAGE,
  joined,
  moreAfter,
  passes,
  pressed,
  queryFor,
  readSort,
  sortedBy,
  toggled,
  withFamily,
  ROUTE_FAMILIES,
  type ListState,
  type SectionRow,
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

const { openHistoryRange } = jest.requireMock('@/shared/app/historyRange') as {
  openHistoryRange: jest.Mock;
};

const { navigateTo } = jest.requireMock('@/shared/app/navigation') as { navigateTo: jest.Mock };

function reason(tag: string, inner?: Record<string, unknown>): FfiCatalogueEmptyReason {
  return { tag, inner } as unknown as FfiCatalogueEmptyReason;
}

function held(tag: string, inner?: Record<string, unknown>): FfiCatalogueEmptyReason {
  return reason('Held', { hold: { tag, inner } });
}

function renderList(
  emptyReason: FfiCatalogueEmptyReason | null,
  extra: { searchQuery?: string; totalGroupCount?: number } = {}
) {
  return render(
    <RoutesList
      onRefresh={jest.fn()}
      batchGroups={[]}
      sortOption="activities"
      onSortChange={jest.fn()}
      searchQuery=""
      onSearchChange={jest.fn()}
      totalGroupCount={0}
      shownGroupCount={0}
      emptyReason={emptyReason}
      {...extra}
    />
  );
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
    const noneFound = {
      tag: 'NoneFound',
      inner: { minActivities: 2 },
    } as unknown as FfiCatalogueEmptyReason;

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

    vaultIt(
      'keeps the search box and says nothing matched when a search finds no routes',
      async () => {
        await renderList({ searchQuery: 'zzz', totalGroupCount: 42 });
        expect(screen.getByPlaceholderText('routes.searchRoutes')).toBeTruthy();
        expect(screen.getByTestId('empty-state-title').props.children).toMatch(
          /^routes\.noRoutesFor:.*common\.quoted.*zzz/
        );
        expect(screen.queryByText('routes.routesWithTwoPlus')).toBeNull();
        expect(screen.queryByText('routes.noRoutesYet')).toBeNull();
      }
    );

    it('names the sport that emptied the list and clears every filter in one tap', async () => {
      const onClearFilters = jest.fn();
      await renderList({ searchQuery: '', sportType: 'Swim', totalGroupCount: 42, onClearFilters });
      expect(screen.getByText(/^routes\.noRoutesFor:.*activityTypes\.Swim/)).toBeTruthy();

      await fireEvent.press(screen.getByTestId('routes-clear-filters'));
      expect(onClearFilters).toHaveBeenCalledTimes(1);
    });

    vaultIt('clears the search from the empty result', async () => {
      const onSearchChange = jest.fn();
      await render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={[]}
          sortOption="activities"
          onSortChange={jest.fn()}
          onSearchChange={onSearchChange}
          searchQuery="zzz"
          totalGroupCount={42}
          shownGroupCount={0}
        />
      );
      await fireEvent.press(screen.getByLabelText('common.clearSearch'));
      expect(onSearchChange).toHaveBeenCalledWith('');
    });

    vaultIt('reads No routes yet and shows no search box when the library has none', async () => {
      await renderList({ searchQuery: '', totalGroupCount: 0, emptyReason: noneFound });
      expect(screen.getByText('routes.noRoutesYet')).toBeTruthy();
      expect(screen.getByTestId('empty-state-title')).toBeTruthy();
      expect(screen.queryByPlaceholderText('routes.searchRoutes')).toBeNull();
      expect(screen.queryByTestId('routes-clear-filters')).toBeNull();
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

    vaultIt('holds the count, the sort and the sport on one row, and no bare icon', async () => {
      holdEverything();
      await sections({ unacceptedAutoCount: 1 });

      const row = screen.getByTestId('sections-controls');
      expect(within(row).getByTestId('sections-count')).toBeTruthy();
      expect(within(row).getByTestId('sections-sort')).toBeTruthy();
      expect(within(row).getByTestId('sections-sport')).toBeTruthy();
      expect(within(row).getByTestId('sections-overflow')).toBeTruthy();
      expect(within(row).queryByText('sections.acceptAllSections')).toBeNull();
      // Each icon in the row is a labelled control, none is bare.
      for (const button of within(row).UNSAFE_queryAllByType(IconButton)) {
        expect(button.props.accessibilityLabel).toBeTruthy();
      }
      expect(screen.queryByLabelText('settings.reanalyzeSections')).toBeNull();
    });

    vaultIt(
      'keeps a selected sport the options no longer carry, so it can be cleared',
      async () => {
        await sections({ sportType: 'Swim', sportOptions: ['Ride', 'Run'] });
        await openFilters('sections');
        const values = menuOf('sections-sport').props.options.map(
          (o: { value: string }) => o.value
        );
        expect(values).toContain('Swim');
      }
    );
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

    vaultIt('holds the count, the sort and the sport on one row', async () => {
      await routes('Ride');
      const row = screen.getByTestId('routes-controls');
      expect(within(row).getByTestId('routes-count')).toBeTruthy();
      expect(within(row).getByTestId('routes-filters')).toBeTruthy();
      expect(within(row).queryByTestId('routes-sort')).toBeNull();
      expect(within(row).queryByTestId('routes-sport')).toBeNull();
    });

    vaultIt(
      'keeps the menu for a set sport that is the only one, so it can be cleared',
      async () => {
        const onSportChange = await routes('Ride', ['Ride']);
        await openFilters('routes');
        const all = menuOf('routes-sport').props.options[0].value;
        await act(async () => menuOf('routes-sport').props.onChange(all));
        expect(onSportChange).toHaveBeenCalledWith(undefined);
      }
    );

    vaultIt('offers no sport menu to an athlete with one sport', async () => {
      await routes(undefined, ['Ride']);
      expect(screen.queryByTestId('routes-sport')).toBeNull();
    });
  });
});

vaultDescribe('RoutesListEmptyReason', () => {
  beforeAll(() => {
    useVariant('react-i18next', 2);
    useVariant('@/shared/app', 2);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/features/routes/components/DataRangeFooter', 0);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    useVariant('@/features/routes/hooks/useCutoverSummary', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/app/historyRange', 1);
    useVariant('@/features/routes/components/RouteRow', 0);
    useVariant('@/features/routes/lib/batchGroupToRouteGroup', 0);
    useVariant('expo-linear-gradient', 0);
  });

  // Mock split: react-i18next is the real instance and navigation is mocked
  /**
   * Scenario: the Routes sub-tab over a library with no route in it, for each
   * reason the engine gives: no activity with GPS, a detect not yet run, one
   * running, one held, and one that found no repeat.
   *
   * Expected behaviour: the list says that reason, with the number it rests on,
   * and offers the one action that can change it. A list with no reason and no
   * rows is a search or filter that matched nothing.
   */

  describe('RoutesList empty reason', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeEach(async () => {
      await changeLanguage('en-GB');
      navigateTo.mockClear();
      openHistoryRange.mockClear();
    });

    it('says a library of indoor sessions has no GPS, and offers a wider range', async () => {
      await renderList(reason('NoGpsActivities'));

      expect(screen.getByText('No activities with GPS')).toBeTruthy();
      expect(
        screen.getByText(/only sessions without one, such as trainer, pool or strength/)
      ).toBeTruthy();
      expect(screen.queryByText('No routes yet')).toBeNull();
      await fireEvent.press(screen.getByText('Expand range'));
      expect(openHistoryRange).toHaveBeenCalledTimes(1);
      expect(navigateTo).not.toHaveBeenCalled();
    });

    it('counts the activities a detect has still to see', async () => {
      await renderList(reason('NotYetRun', { awaiting: 3 }));

      expect(screen.getByText('Waiting for analysis')).toBeTruthy();
      expect(screen.getByText(/^3 activities with GPS are waiting for analysis/)).toBeTruthy();
    });

    it('says one waiting activity singly', async () => {
      await renderList(reason('NotYetRun', { awaiting: 1 }));

      expect(screen.getByText(/^1 activity with GPS is waiting for analysis/)).toBeTruthy();
    });

    it('names the running phase and how far it has got', async () => {
      await renderList(reason('Running', { phase: 'analyzing', percent: 42 }));

      expect(screen.getByText('Analysis running')).toBeTruthy();
      expect(screen.getByText(/^Analysing activities: 42% done\./)).toBeTruthy();
    });

    it('opens the settings that resume a paused elevation download holding the detect', async () => {
      await renderList(held('ElevationPaused'));

      expect(screen.getByText('Analysis on hold')).toBeTruthy();
      expect(
        screen.getByText('Detection is held until you resume the elevation download in Settings')
      ).toBeTruthy();
      await fireEvent.press(screen.getByText('Open settings'));
      expect(navigateTo).toHaveBeenCalledWith('/detection-settings');
    });

    it('sizes an elevation queue that waits on the network, with no action', async () => {
      await renderList(held('ElevationWaiting', { remaining: 12 }));

      expect(screen.getByText(/waits on elevation for 12 activity tracks/)).toBeTruthy();
      expect(screen.queryByText('Open settings')).toBeNull();
      expect(screen.queryByText('Expand range')).toBeNull();
    });

    it('names the migration when the cutover holds the detect', async () => {
      await renderList(held('Cutover'));

      expect(screen.getByText('Detection paused while your sections migrate')).toBeTruthy();
    });

    it('states the repeat threshold when the detect found no route', async () => {
      await renderList(reason('NoneFound', { minActivities: 2 }));

      expect(screen.getByText('No routes yet')).toBeTruthy();
      expect(
        screen.getByText(/^A route needs at least 2 activities on a similar path\./)
      ).toBeTruthy();
      expect(screen.queryByPlaceholderText('Search routes...')).toBeNull();
    });

    it('keeps the reason ahead of a search when the catalogue holds no route', async () => {
      await renderList(reason('NoneFound', { minActivities: 2 }), { searchQuery: 'loop' });

      expect(screen.getByText('No routes yet')).toBeTruthy();
      expect(screen.queryByText('No matching routes found')).toBeNull();
    });

    it('reads a search that matched nothing as its filter when the engine names no reason', async () => {
      await renderList(null, { searchQuery: 'loop', totalGroupCount: 4 });

      expect(screen.getByTestId('empty-state-title').props.children).toBe('No routes for “loop”');
      expect(screen.queryByText('No routes yet')).toBeNull();
    });
  });
});

vaultDescribe('RoutesListKeysOnly', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 2);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/features/routes/components/DataRangeFooter', 0);
    useVariant('@/features/routes/hooks/useEngine', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    useVariant('@/features/routes/hooks/useCutoverSummary', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/historyRange', 0);
    useVariant('@/features/routes/components/RouteRow', 1);
    useVariant('@/features/routes/lib/batchGroupToRouteGroup', 1);
    useVariant('expo-linear-gradient', 1);
  });

  // Mock split: react-i18next returns keys only and RouteRow is mocked

  describe('route list controls', () => {
    /**
     * Scenario: the routes list carries a sort with four orders, the sections
     * list's filter panel a row of on/off filters, and the detection preview a row of ranked
     * areas. Each drew its own chip with its own radius, tint and press.
     *
     * Expected behaviour: a sort is the shared menu control reading its current
     * order, an on/off filter and an area are the shared selector chip, and the
     * chosen chip carries the selected state and the selected fill.
     */
    const fill = (node: { props: { style?: unknown } }) =>
      (StyleSheet.flatten(node.props.style as never) as { backgroundColor?: string })
        .backgroundColor;

    /** The press target a `ToggleButton` renders, found by its role and label. */
    const chip = (label: string) => screen.getByRole('button', { name: label });

    function renderFilters(onFilterPress = jest.fn()) {
      return render(
        <PaperProvider>
          <SectionsListFiltersBar
            customCount={2}
            hiddenFilters={{
              custom: false,
              auto: false,
              disabled: true,
              unaccepted: false,
              wellnessLinks: false,
              recentRecords: false,
            }}
            recentRecordDays={14}
            onFilterPress={onFilterPress}
            trueDisabledCount={1}
            unacceptedAutoCount={1}
            acceptedAutoCount={1}
          />
        </PaperProvider>
      );
    }

    describe('the sections filter bar', () => {
      it('draws each on/off filter as the shared selector chip with its state', async () => {
        const tree = await renderFilters();

        expect(tree.UNSAFE_getAllByType(ToggleButton)).toHaveLength(3);
        const custom = chip('routes.customCount');
        expect(custom.props.accessibilityState).toMatchObject({ selected: true });
        expect(fill(custom)).toBe(colors.controlOn);
        const removed = chip('sections.removedCount');
        expect(removed.props.accessibilityState).toMatchObject({ selected: false });
        expect(fill(removed)).not.toBe(colors.controlOn);
      });

      it('reports which filter was pressed', async () => {
        const onFilterPress = jest.fn();
        await renderFilters(onFilterPress);

        await fireEvent.press(chip('sections.acceptedOnly'));
        expect(onFilterPress).toHaveBeenCalledWith('unaccepted');
      });

      it('offers the recent record filter naming its window', async () => {
        const onFilterPress = jest.fn();
        await renderFilters(onFilterPress);

        await fireEvent.press(chip('sections.recentRecords'));
        expect(onFilterPress).toHaveBeenCalledWith('recentRecords');
      });
    });

    describe('the routes list sort', () => {
      it('is one menu control naming the current order', async () => {
        const groups = [
          { groupId: 'loop-a' },
          { groupId: 'loop-b' },
        ] as unknown as GroupWithPolyline[];
        const tree = await render(
          <PaperProvider>
            <RoutesList
              onRefresh={jest.fn()}
              batchGroups={groups}
              sortOption="distance"
              onSortChange={jest.fn()}
              searchQuery=""
              onSearchChange={jest.fn()}
              totalGroupCount={2}
              shownGroupCount={2}
            />
          </PaperProvider>
        );

        const sorts = tree.UNSAFE_getAllByType(SelectButton);
        expect(sorts).toHaveLength(1);
        expect(sorts[0]!.props.options.map((o: { value: string }) => o.value)).toEqual([
          'nearby',
          'activities',
          'distance',
          'name',
        ]);
        expect(
          screen.getByLabelText(selectLabel('routes.sortBy', 'routes.sortDistance'))
        ).toBeTruthy();
      });
    });

    describe('the preview centre picker', () => {
      const centres: PreviewCentre[] = [
        {
          binKey: 'b0',
          lat: 1,
          lng: 2,
          visitTotal: 14,
          sectionCount: 3,
          routeCount: 0,
          name: null,
          source: 'sections',
        },
        {
          binKey: 'b1',
          lat: 3,
          lng: 4,
          visitTotal: 9,
          sectionCount: 2,
          routeCount: 0,
          name: null,
          source: 'sections',
        },
      ];
      const labels = centres.map((c, i) => ({
        binKey: c.binKey,
        fallbackLetter: fallbackLetter(i),
      }));

      it('draws each area as the shared selector chip, the chosen one filled', async () => {
        const onSelect = jest.fn();
        const tree = await render(
          <PreviewCentrePicker
            centres={centres}
            labels={labels}
            selectedBinKey="b1"
            onSelect={onSelect}
          />
        );

        const areas = tree.UNSAFE_getAllByType(ToggleButton);
        expect(areas.map((a) => a.props.selected)).toEqual([false, true]);
        expect(areas.map((a) => a.props.count)).toEqual([3, 2]);
        const chosen = screen.getByTestId('preview-centre-b1');
        expect(chosen.props.accessibilityState).toMatchObject({ selected: true });
        expect(fill(chosen)).toBe(colors.controlOn);

        await fireEvent.press(screen.getByTestId('preview-centre-b0'));
        expect(onSelect).toHaveBeenCalledWith(centres[0]);
      });
    });
  });

  describe('the foot of the Routes list', () => {
    /**
     * Scenario: the Routes sub-tab with routes in it, and with none.
     *
     * Expected behaviour: a list of routes ends without an explanation card. An
     * empty library shows its own empty state.
     */
    const group = { groupId: 'loop-a' } as unknown as GroupWithPolyline;
    const noneFound = {
      tag: 'NoneFound',
      inner: { minActivities: 2 },
    } as unknown as FfiCatalogueEmptyReason;

    function renderList(batchGroups: GroupWithPolyline[]) {
      return render(
        <RoutesList
          onRefresh={jest.fn()}
          batchGroups={batchGroups}
          sortOption="activities"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchChange={jest.fn()}
          totalGroupCount={batchGroups.length}
          shownGroupCount={batchGroups.length}
          emptyReason={batchGroups.length === 0 ? noneFound : null}
        />
      );
    }

    vaultIt('carries no explanation card, the header button holds it', async () => {
      await renderList([group]);

      expect(screen.queryByTestId('routes-explanation')).toBeNull();
    });

    it('leaves an empty library to its empty state', async () => {
      await renderList([]);

      expect(screen.queryByTestId('routes-explanation')).toBeNull();
      expect(screen.getByText('routes.noRoutesYet')).toBeTruthy();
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

    vaultIt('names no comparison for a single pass, and writes no ids for it', () => {
      const hash = write(toRoute(onSection(['p2'])));
      expect(hash).not.toContain('ids=');
      expect(fromRoute(parse(hash))?.sections.ids).toEqual([]);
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

    vaultIt('ignores a family the page does not offer', () => {
      const route = toRoute(pageOpening());
      expect(fromRoute({ ...route, query: [['sport', 'curling']] })?.routes.family).toBeNull();
    });

    it('turns the chip off when pressed again and swaps it when another is pressed', () => {
      const on = withFamily(opening('routes'), 'ride');
      expect(on.family).toBe('ride');
      expect(withFamily(on, 'run').family).toBe('run');
      expect(withFamily(on, 'ride').family).toBeNull();
    });
  });

  describe('the engine query', () => {
    vaultIt('asks each sections order by its name and leaves routes at the default', () => {
      const asked = SECTION_SORTS.map((sort) => queryFor(withList('sections', { sort })));
      expect(asked.map((query) => query.sectionSort)).toEqual([
        'visits',
        'signature',
        'distance',
        'name',
        'nearby',
        'best',
        'last',
      ]);
      expect(new Set(asked.map((query) => query.groupSort))).toEqual(new Set(['activities']));
    });

    vaultIt('asks each routes order by its name and leaves sections at the default', () => {
      const asked = ROUTE_SORTS.map((sort) => queryFor(withList('routes', { sort })));
      expect(asked.map((query) => query.groupSort)).toEqual([
        'activities',
        'distance',
        'name',
        'nearby',
      ]);
      expect(new Set(asked.map((query) => query.sectionSort))).toEqual(new Set(['visits']));
    });

    vaultIt('puts the search on the list it is typed in', () => {
      expect(queryFor(withList('routes', { search: 'loop' }))).toMatchObject({
        groupSearch: 'loop',
        sectionSearch: '',
      });
      expect(queryFor(withList('sections', { search: 'col' }))).toMatchObject({
        groupSearch: '',
        sectionSearch: 'col',
      });
    });

    vaultIt('asks both lists at once with each its own state', () => {
      const page: PageState = {
        ...pageOpening(),
        routes: { ...opening('routes'), sort: 'name', search: 'loop' },
        sections: { ...opening('sections'), sort: 'distance', search: 'col' },
      };
      expect(queryFor(page)).toMatchObject({
        groupSort: 'name',
        groupSearch: 'loop',
        sectionSort: 'distance',
        sectionSearch: 'col',
      });
    });

    vaultIt(
      'hides the removed sections until the status choice shows them, as the phone does',
      () => {
        expect(queryFor(pageOpening()).sectionFilters).toEqual({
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
        const all = CHIPS.reduce(toggled, opening('sections'));
        expect(
          queryFor(withList('sections', { chips: all.chips, status: 'removed' })).sectionFilters
        ).toEqual({
          hideCustom: false,
          hideAuto: true,
          hideDisabled: false,
          hideUnaccepted: false,
          onlyUnaccepted: true,
          recentRecordDays: 0,
          recentRecordMinOutings: 0,
          onlyWellnessLinks: false,
          markWellnessLinks: false,
          trendFilter: 0,
        });
      }
    );

    vaultIt('never widens the list when a chip is added', () => {
      for (const status of ['active', 'removed'] as const) {
        const before = queryFor(withList('sections', { status })).sectionFilters;
        for (const chip of CHIPS) {
          const after = queryFor(
            withList('sections', { status, chips: toggled(opening('sections'), chip).chips })
          ).sectionFilters;
          for (const flag of [
            'hideCustom',
            'hideAuto',
            'hideDisabled',
            'hideUnaccepted',
          ] as const) {
            if (before[flag]) expect(after[flag]).toBe(true);
          }
        }
      }
    });

    vaultIt('offers no chip that shows removed sections', () => {
      expect(CHIPS as readonly string[]).not.toContain('removed');
    });

    vaultIt('sends no place, so the engine reads its default', () => {
      expect(queryFor(pageOpening())).not.toHaveProperty('userLat');
    });
  });

  describe('the address', () => {
    const states: PageState[] = [
      pageOpening(),
      { ...pageOpening(), focus: 'sections' },
      withList('routes', { sort: 'name', search: 'loop & climb' }),
      withList('sections', {
        sort: 'signature',
        search: 'col',
        chips: ['custom', 'accepted'],
      }),
      {
        ...pageOpening(),
        focus: 'sections',
        sections: { ...opening('sections', 's/1'), status: 'removed' },
      },
      {
        ...pageOpening(),
        focus: 'sections',
        sections: { ...opening('sections', 's1'), ids: ['p1', 'x,y'] },
      },
      { ...pageOpening(), routes: opening('routes', 'g 7') },
      {
        routes: { ...opening('routes', 'g1'), sort: 'distance' },
        sections: { ...opening('sections', 's2'), search: 'col' },
        focus: 'sections',
        order: null,
      },
      { ...pageOpening(), order: 'time:asc' },
    ];

    vaultIt.each(states.map((state) => [JSON.stringify(state), state] as const))(
      'round-trips %s through the hash',
      (_name, state) => {
        expect(fromRoute(parse(write(toRoute(state))))).toEqual(state);
      }
    );

    vaultIt('leaves a value at its default out of the address', () => {
      expect(write(toRoute({ ...pageOpening(), focus: 'sections' }))).toBe('#/sections');
      expect(write(toRoute({ ...pageOpening(), routes: opening('routes', 'g1') }))).toBe(
        '#/route/g1'
      );
    });

    vaultIt('falls back on an order the list does not have', () => {
      expect(fromRoute(parse('#/routes?rsort=signature&chips=custom'))?.routes).toEqual(
        opening('routes')
      );
      expect(fromRoute(parse('#/sections?ssort=activities'))?.sections.sort).toBe('visits');
    });

    vaultIt('names no page for another screen', () => {
      expect(fromRoute(parse('#/feed'))).toBeNull();
    });

    vaultIt('turns a chip off by pressing it again', () => {
      const on = toggled(opening('sections'), 'custom');
      expect(on.chips).toEqual(['custom']);
      expect(toggled(on, 'custom').chips).toEqual([]);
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

    vaultIt('writes the opening order in neither direction', () => {
      const reversed = withList('routes', sortedBy(opening('routes'), 'activities'));
      expect(reversed.routes.descending).toBe(false);
      expect(write(toRoute(reversed))).toBe('#/routes?rsort=activities%3Aasc');
      expect(write(toRoute(pageOpening()))).toBe('#/routes');
    });

    vaultIt(
      'reads a bare column as its first direction and refuses a direction it does not know',
      () => {
        expect(readSort('routes', 'name')).toEqual({ column: 'name', descending: false });
        expect(readSort('sections', 'signature')).toEqual({
          column: 'signature',
          descending: true,
        });
        expect(readSort('routes', 'name:sideways')).toEqual({
          column: 'activities',
          descending: true,
        });
        expect(readSort('routes', 'visits:asc')).toEqual({
          column: 'activities',
          descending: true,
        });
        expect(readSort('routes', null)).toEqual({ column: 'activities', descending: true });
      }
    );
  });

  describe('the pass table', () => {
    const row = (activityId: string, startTime: number, movingTime: number): SectionRow => ({
      activityId,
      name: activityId,
      sportType: 'Ride',
      startTime,
      distance: 400,
      movingTime,
      averageSpeed: 400 / movingTime,
    });
    const rows = [row('a', 300, 70), row('b', 100, 60), row('c', 200, 65)];
    const ids = (order: Parameters<typeof passes>[1]) =>
      passes(rows, order).map((p) => p.activityId);

    vaultIt('orders by date, time and gap, either way', () => {
      expect(ids({ column: 'date', descending: true })).toEqual(['a', 'c', 'b']);
      expect(ids({ column: 'date', descending: false })).toEqual(['b', 'c', 'a']);
      expect(ids({ column: 'time', descending: false })).toEqual(['b', 'c', 'a']);
      expect(ids({ column: 'delta', descending: true })).toEqual(['a', 'c', 'b']);
    });

    it('marks the fastest pass and measures the others against it', () => {
      const table = passes(rows, { column: 'time', descending: false });
      expect(table.map((p) => [p.activityId, p.delta, p.pr])).toEqual([
        ['b', 0, true],
        ['c', 5, false],
        ['a', 10, false],
      ]);
    });

    vaultIt('marks every pass tied for fastest and handles no passes', () => {
      const tied = passes([row('x', 1, 50), row('y', 2, 50)], {
        column: 'date',
        descending: false,
      });
      expect(tied.every((p) => p.pr && p.delta === 0)).toBe(true);
      expect(passes([], { column: 'time', descending: false })).toEqual([]);
    });

    vaultIt(
      'opens date newest first and time fastest first, then reverses on a second press',
      () => {
        const date = pressed({ column: 'time', descending: false }, 'date');
        expect(date).toEqual({ column: 'date', descending: true });
        expect(pressed(date, 'date')).toEqual({ column: 'date', descending: false });
        expect(pressed(date, 'time')).toEqual({ column: 'time', descending: false });
      }
    );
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
