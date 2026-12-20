import React, { useState } from 'react';
import * as RN from 'react-native';
import {
  Alert,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  type ViewStyle,
} from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { router } from 'expo-router';
import { PaperProvider } from 'react-native-paper';
import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import { SectionsList, SectionListItem } from '@/features/routes/components/SectionsList';
import {
  DEFAULT_SECTION_HIDE_FLAGS,
  type SectionHideFlags,
} from '@/features/routes/lib/routesScreenQuery';
import type { CutoverSummary } from '@/features/routes/hooks/useCutoverSummary';
import type { FfiCatalogueEmptyReason, SectionWithPolyline } from 'veloqrs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { darkColors, swipeAction } from '@/theme';
import type { FrequentSection } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { CatalogueListHeader } from '@/features/routes/components/CatalogueListHeader';
import { SectionsListHeader } from '@/features/routes/components/SectionsListHeader';
import type { DetectionHold } from '@/features/routes/hooks/useDetectionHold';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';

jest.mock('@/shared/app/historyRange', () => ({
  openHistoryRange: jest.fn(),
  useHistoryRangeOffered: () => true,
}));

let mockDark = false;
const mockWellnessLinksShown = jest.fn(() => false);
jest.mock('@/features/routes/hooks/useSectionAreas', () => ({
  useSectionRowStyle: () => 'today',
  useSectionAreas: () => new Map(),
}));

jest.mock('@/features/routes/hooks/useWellnessLinksShown', () => ({
  useWellnessLinksShown: () => mockWellnessLinksShown(),
}));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({
        isDark: false,
        colors: { text: '#000000', textSecondary: '#666666', textOnDark: '#ffffff' },
      }),
      useMetricSystem: () => true,
      useAppSettings: () => ({ settings: {} }),
    }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: mockDark, colors: require('@/theme').colors }),
    }),
  ])
);

jest.mock('@/shared/app/useCacheDays', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useCacheDays', [
    () => ({ useCacheDays: () => 30 }),
    () => jest.requireActual('@/shared/app/useCacheDays'),
  ])
);

jest.mock('@/features/routes/hooks/useSectionRescan', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionRescan',
    [
      () => ({
        useSectionRescan: () => ({ rescan: jest.fn(), isScanning: false, refusal: null }),
      }),
      () => jest.requireActual('@/features/routes/hooks/useSectionRescan'),
    ]
  )
);

jest.mock('@/features/routes/hooks/useDetectionHold', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useDetectionHold',
    [
      () => ({
        useDetectionHold: () => null,
      }),
      () => jest.requireActual('@/features/routes/hooks/useDetectionHold'),
    ]
  )
);

jest.mock('@/features/routes/hooks/useElevationBackfill', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useElevationBackfill',
    [
      () => ({
        useElevationBackfill: () => undefined,
      }),
      () => jest.requireActual('@/features/routes/hooks/useElevationBackfill'),
    ]
  )
);

jest.mock('@/features/routes/hooks/useCustomSections', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useCustomSections',
    [
      () => ({
        useSectionCommands: () => ({ removeSection: mockRemoveSection }),
      }),
      () => ({
        useSectionCommands: () =>
          mockCommands ??
          jest.requireActual('@/features/routes/hooks/useCustomSections').useSectionCommands(),
      }),
      () => jest.requireActual('@/features/routes/hooks/useCustomSections'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineSectionsListEngineSections,
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/features/routes/hooks/useCutoverSummary', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useCutoverSummary',
    [
      () => ({
        useCutoverSummary: () =>
          mockCutover ??
          jest.requireActual('@/features/routes/hooks/useCutoverSummary').useCutoverSummary(),
      }),
      () => jest.requireActual('@/features/routes/hooks/useCutoverSummary'),
    ]
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

const mockRemoveSection = jest.fn();

let mockEngine: Record<string, unknown> = {};

let mockCutover: CutoverSummary | undefined;

const record = (
  id: string,
  name: string,
  overrides: { sport?: string; sectionType?: 'auto' | 'custom'; visitCount?: number } = {}
): SectionWithPolyline =>
  ({
    id,
    name,
    sectionType: overrides.sectionType ?? 'auto',
    sportTypes: [overrides.sport ?? 'Ride'],
    encodedPolyline: '',
    distanceMeters: 1000,
    visitCount: overrides.visitCount ?? 3,
    isUserDefined: false,
    disabled: false,
  }) as unknown as SectionWithPolyline;

const PLAIN_FILTERS = {
  custom: false,
  auto: false,
  disabled: true,
  unaccepted: false,
  wellnessLinks: false,
  recentRecords: false,
};

const HIDE_ALL_FILTERS = {
  custom: true,
  auto: true,
  disabled: true,
  unaccepted: true,
  wellnessLinks: false,
  recentRecords: false,
};

let mockCommands: { removeSection: jest.Mock } | undefined;

let mockEngineSectionsListEngineSections: unknown = {};

const recordSectionsListEngineSections = (
  id: string,
  name: string,
  overrides: { sectionType?: 'auto' | 'custom'; visitCount?: number; userDefined?: boolean } = {}
): SectionWithPolyline =>
  ({
    id,
    name,
    sectionType: overrides.sectionType ?? 'auto',
    sportTypes: ['Ride'],
    encodedPolyline: '',
    distanceMeters: 1000,
    visitCount: overrides.visitCount ?? 3,
    isUserDefined: overrides.userDefined ?? true,
    disabled: false,
  }) as unknown as SectionWithPolyline;

const section = (id: string, sectionType: 'custom' | 'auto'): FrequentSection => ({
  id,
  name: `Section ${id}`,
  sectionType,
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
});

function draw(item: FrequentSection, isDisabled: boolean) {
  const onDelete = jest.fn();
  const onToggleHide = jest.fn();
  render(
    <SectionListItem
      index={0}
      item={item}
      isDark={false}
      isDisabled={isDisabled}
      onPress={jest.fn()}
      onSwipeableOpen={jest.fn()}
      onDelete={onDelete}
      onToggleHide={onToggleHide}
      swipeableRefs={{ current: new Map() }}
      t={(key: string) => key}
    />
  );
  const row = screen.getByRole('button');
  const fire = (name: string) =>
    fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: name } });
  return { row, fire, onDelete, onToggleHide };
}

async function swipedAction(item: FrequentSection, isDisabled: boolean) {
  draw(item, isDisabled);
  const reveal = screen.UNSAFE_getByType(Swipeable).props.renderRightActions;
  const swipe = await render(reveal(null, { value: -80 }));
  const text = swipe.getByText(/^common\./);
  let fill: unknown;
  for (let node = text.parent; node && fill === undefined; node = node.parent) {
    fill = StyleSheet.flatten(node.props.style)?.backgroundColor;
  }
  return {
    label: text.props.children,
    ink: StyleSheet.flatten(text.props.style).color,
    glyph: swipe.UNSAFE_queryAllByType(MaterialCommunityIcons)[0]?.props.name,
    fill,
  };
}

/** Opens the header's overflow menu, which draws once its popup has opened. */
async function openOverflow(testID: string) {
  fireEvent.press(screen.getByTestId(testID));
  await screen.findByRole('menuitem');
}

const BASE = {
  searchQuery: '',
  onSearchChange: jest.fn(),
  displaySectionCount: 12,
  unacceptedAutoCount: 0,
  acceptedAutoCount: 0,
  acceptAllResult: null,
  onAcceptAll: jest.fn(),
  sportOptions: [],
  sportType: undefined,
  sort: null,
  customCount: 0,
  removedCount: 0,
  hiddenFilters: {
    custom: false,
    auto: false,
    disabled: true,
    unaccepted: false,
    wellnessLinks: false,
    recentRecords: false,
  },
  onFilterPress: jest.fn(),
};

function backfill(over: Partial<ElevationBackfillState> = {}): ElevationBackfillState {
  return {
    phase: 'idle',
    completed: 0,
    total: 0,
    failed: 0,
    remaining: null,
    isRunning: false,
    isPaused: false,
    ...over,
  };
}

function renderHeader(detectionHold: DetectionHold, elevation?: ElevationBackfillState) {
  return render(
    <SectionsListHeader {...BASE} detectionHold={detectionHold} elevationBackfill={elevation} />
  );
}

const BASESectionsElevationProgress = {
  searchQuery: '',
  onSearchChange: jest.fn(),
  displaySectionCount: 12,
  unacceptedAutoCount: 0,
  acceptedAutoCount: 0,
  acceptAllResult: null,
  onAcceptAll: jest.fn(),
  sportOptions: [],
  sportType: undefined,
  sort: null,
  customCount: 0,
  removedCount: 0,
  hiddenFilters: {
    custom: false,
    auto: false,
    disabled: true,
    unaccepted: false,
    wellnessLinks: false,
    recentRecords: false,
  },
  onFilterPress: jest.fn(),
  detectionHold: null,
};

function renderHeaderSectionsElevationProgress(elevation: ElevationBackfillState) {
  return render(
    <SectionsListHeader {...BASESectionsElevationProgress} elevationBackfill={elevation} />
  );
}

afterAll(settleVariants);

describe('SectionsList', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/features/routes/hooks/useSectionRescan', 0);
    useVariant('@/features/routes/hooks/useDetectionHold', 0);
    useVariant('@/features/routes/hooks/useElevationBackfill', 0);
    useVariant('@/features/routes/hooks/useCustomSections', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes/hooks/useCutoverSummary', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('SectionsList', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('@/shared/app/useCacheDays', 0);
      useVariant('@/features/routes/hooks/useSectionRescan', 0);
      useVariant('@/features/routes/hooks/useDetectionHold', 0);
      useVariant('@/features/routes/hooks/useElevationBackfill', 0);
      useVariant('@/features/routes/hooks/useCustomSections', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/routes/hooks/useCutoverSummary', 0);
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
    });

    afterEach(() => {
      if (jest.isMockFunction(Alert.alert)) jest.mocked(Alert.alert).mockRestore();
    });

    beforeEach(() => {
      mockEngine = {};
      mockCutover = undefined;
      mockRemoveSection.mockReset();
    });

    describe('a sections list its filters have emptied', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
      });

      const CATALOGUE = [
        record('auto_quay', 'Quay sprint', { sport: 'Ride' }),
        record('auto_mill', 'Mill climb', { sport: 'Run' }),
      ];

      /** The routes screen's part: it holds the query and the engine answers it. */
      function Screen({
        initialSearch = '',
        initialSport,
      }: {
        initialSearch?: string;
        initialSport?: string;
      }) {
        const [search, setSearch] = useState(initialSearch);
        const [sport, setSport] = useState<string | undefined>(initialSport);
        const [hidden, setHidden] = useState<SectionHideFlags>(DEFAULT_SECTION_HIDE_FLAGS);
        const rows = CATALOGUE.filter(
          (s) =>
            (s.name ?? '').toLowerCase().includes(search.toLowerCase()) &&
            (sport === undefined || s.sportTypes.includes(sport))
        );
        return (
          <SectionsList
            batchSections={rows}
            totalSectionCount={CATALOGUE.length}
            shownSectionCount={rows.length}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery={search}
            onSearchChange={setSearch}
            sportOptions={['Ride', 'Run']}
            sportType={sport}
            onSportChange={setSport}
            hiddenFilters={hidden}
            onHiddenFiltersChange={setHidden}
            onClearFilters={() => {
              setSearch('');
              setSport(undefined);
              setHidden(DEFAULT_SECTION_HIDE_FLAGS);
            }}
            unacceptedAutoCount={0}
            acceptedAutoCount={2}
            customSectionCount={0}
            removedSectionCount={0}
          />
        );
      }

      it('names the search and clears it in one tap, bringing the rows back', async () => {
        await render(<Screen initialSearch="weir" />);

        expect(screen.getByText('No sections for “weir”')).toBeTruthy();
        expect(screen.queryByText('Try adjusting the sport type filter')).toBeNull();
        expect(screen.queryByText('No frequent sections yet')).toBeNull();

        await fireEvent.press(screen.getByTestId('sections-clear-filters'));

        expect(screen.getByText('Quay sprint')).toBeTruthy();
        expect(screen.getByText('Mill climb')).toBeTruthy();
      });

      it('names the search and the sport together when both narrow it', async () => {
        await render(<Screen initialSearch="quay" initialSport="Run" />);

        expect(screen.getByText('No sections for “quay” · Run')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('sections-clear-filters'));
        expect(screen.getByText('Quay sprint')).toBeTruthy();
      });

      vaultIt(
        'says the reason rather than the filters when the catalogue itself is empty',
        async () => {
          const noneFound = {
            tag: 'NoneFound',
            inner: { minActivities: 3 },
          } as unknown as FfiCatalogueEmptyReason;
          await render(
            <SectionsList
              batchSections={[]}
              totalSectionCount={0}
              sortOption="name"
              onSortChange={jest.fn()}
              searchQuery="weir"
              onSearchChange={jest.fn()}
              emptyReason={noneFound}
              hiddenFilters={DEFAULT_SECTION_HIDE_FLAGS}
              onHiddenFiltersChange={jest.fn()}
              onClearFilters={jest.fn()}
              unacceptedAutoCount={0}
              acceptedAutoCount={0}
              customSectionCount={0}
              removedSectionCount={0}
            />
          );

          expect(screen.getByText('No frequent sections yet')).toBeTruthy();
          expect(screen.queryByTestId('sections-clear-filters')).toBeNull();
        }
      );
    });

    describe('SectionsList row clipping', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
      });

      vaultIt.each([
        ['android', false],
        ['ios', true],
      ] as const)('clips offscreen rows on %s: %s', async (os, clips) => {
        const original = Platform.OS;
        Platform.OS = os;
        try {
          const tree = await render(
            <SectionsList
              batchSections={[
                { ...record('auto_a', 'Alpha', { visitCount: 1 }), isUserDefined: true },
              ]}
              totalSectionCount={1}
              sortOption="name"
              onSortChange={jest.fn()}
              searchQuery=""
              onSearchChange={jest.fn()}
              hiddenFilters={PLAIN_FILTERS}
              onHiddenFiltersChange={jest.fn()}
              unacceptedAutoCount={0}
              acceptedAutoCount={1}
              customSectionCount={0}
              removedSectionCount={0}
            />
          );
          expect(tree.UNSAFE_getByType(FlatList).props.removeClippedSubviews).toBe(clips);
        } finally {
          Platform.OS = original;
        }
      });
    });

    describe('SectionsList footer', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
      });

      vaultIt('draws no date range footer, the page header already carries the range', async () => {
        const tree = await render(
          <SectionsList
            batchSections={[record('auto_a', 'Alpha', { visitCount: 1 })]}
            totalSectionCount={1}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={PLAIN_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={1}
            customSectionCount={0}
            removedSectionCount={0}
          />
        );
        expect(tree.queryByTestId('data-range-footer')).toBeNull();
      });
    });

    describe('SectionsList with nothing to list', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
      });

      function renderEmpty(totalSectionCount: number) {
        return render(
          <SectionsList
            batchSections={[]}
            totalSectionCount={totalSectionCount}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={HIDE_ALL_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={totalSectionCount}
            customSectionCount={0}
            removedSectionCount={0}
          />
        );
      }

      vaultIt('draws the shared empty state for a library with no sections', () => {
        expect(renderEmpty(0).getByTestId('empty-state-title')).toBeTruthy();
      });

      vaultIt('draws the shared empty state when the filter hides every section', () => {
        expect(renderEmpty(3).getByTestId('empty-state-title')).toBeTruthy();
      });
    });

    describe('SectionsList after a failed rebuild', () => {
      const HELD_BY_MIGRATION = {
        tag: 'Held',
        inner: { hold: { tag: 'Cutover' } },
      } as unknown as FfiCatalogueEmptyReason;

      const DID_NOT_FINISH =
        'The section rebuild did not finish. Your sections are unchanged and it runs again next launch.';
      const REBUILT_NOT_SUMMARISED =
        'Your sections were rebuilt, but the summary of what changed was not saved. It is written again next launch.';

      function summary(over: Partial<CutoverSummary>): CutoverSummary {
        return {
          phase: 'idle',
          isRunning: false,
          counts: null,
          countsOwed: false,
          settingsReset: null,
          sawRun: false,
          ...over,
        };
      }

      function renderList(emptyReason: FfiCatalogueEmptyReason | null) {
        return render(
          <SectionsList
            batchSections={[]}
            totalSectionCount={0}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={PLAIN_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={0}
            customSectionCount={0}
            removedSectionCount={0}
            emptyReason={emptyReason}
          />
        );
      }

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
        mockCutover = summary({});
      });

      vaultIt('says the rebuild did not finish when the list is empty', async () => {
        mockCutover = summary({ phase: 'failed' });

        await renderList(HELD_BY_MIGRATION);

        expect(screen.getByTestId('sections-status')).toBeTruthy();
        expect(screen.getByText(DID_NOT_FINISH)).toBeTruthy();
      });

      vaultIt('says it when the old sections are still listed', async () => {
        mockCutover = summary({ phase: 'failed' });

        await renderList(null);

        expect(screen.getByText(DID_NOT_FINISH)).toBeTruthy();
      });

      it('does not call the sections unchanged when the failure came after the apply', async () => {
        mockCutover = summary({ phase: 'failed_after_apply' });

        await renderList(null);

        expect(screen.getByText(REBUILT_NOT_SUMMARISED)).toBeTruthy();
        expect(screen.queryByText(DID_NOT_FINISH)).toBeNull();
      });

      vaultIt.each(['idle', 'detecting', 'complete'] as const)(
        'says nothing in phase %s',
        async (phase) => {
          mockCutover = summary({ phase, isRunning: phase === 'detecting' });

          await renderList(null);

          expect(screen.queryByTestId('sections-status')).toBeNull();
        }
      );
    });

    describe('deleting a section from the list', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      const MINE = {
        ...record('custom_harbour', 'Harbour loop', { sectionType: 'custom' }),
        isUserDefined: true,
      } as SectionWithPolyline;

      async function deleteHarbourLoop() {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        await render(
          <SectionsList
            batchSections={[MINE]}
            totalSectionCount={1}
            shownSectionCount={1}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={DEFAULT_SECTION_HIDE_FLAGS}
            onHiddenFiltersChange={jest.fn()}
            onClearFilters={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={0}
            customSectionCount={1}
            removedSectionCount={0}
          />
        );
        const row = screen.getByRole('button', { name: /Harbour loop/ });
        await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
        const confirm = alert.mock.calls[0][2]?.find((button) => button.style === 'destructive');
        await act(async () => {
          await confirm?.onPress?.();
        });
        return alert;
      }

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
      });

      it('says the section was not deleted when the engine refuses', async () => {
        mockRemoveSection.mockRejectedValue(new Error('database is locked'));
        const alert = await deleteHarbourLoop();

        expect(mockRemoveSection).toHaveBeenCalledWith('custom_harbour');
        expect(alert).toHaveBeenCalledTimes(2);
        expect(alert.mock.calls[1][0]).toBe('Section not deleted');
        expect(alert.mock.calls[1][1]).toBe('The section could not be deleted.');
      });

      it('says nothing more once the delete lands', async () => {
        mockRemoveSection.mockResolvedValue(undefined);
        const alert = await deleteHarbourLoop();

        expect(mockRemoveSection).toHaveBeenCalledWith('custom_harbour');
        expect(alert).toHaveBeenCalledTimes(1);
      });
    });

    describe('SectionsList empty reason', () => {
      function renderList(emptyReason: FfiCatalogueEmptyReason | null, totalSectionCount = 0) {
        return render(
          <SectionsList
            batchSections={[]}
            totalSectionCount={totalSectionCount}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={PLAIN_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={0}
            customSectionCount={0}
            removedSectionCount={totalSectionCount}
            emptyReason={emptyReason}
          />
        );
      }

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
      });

      vaultIt('says a library of indoor sessions has no GPS', async () => {
        await renderList({ tag: 'NoGpsActivities' } as unknown as FfiCatalogueEmptyReason);

        expect(screen.getByText('No activities with GPS')).toBeTruthy();
        expect(screen.queryByText('No frequent sections yet')).toBeNull();
      });

      vaultIt("states the detector's threshold when it found no section", async () => {
        await renderList({
          tag: 'NoneFound',
          inner: { minActivities: 3 },
        } as unknown as FfiCatalogueEmptyReason);

        expect(screen.getByText('No frequent sections yet')).toBeTruthy();
        expect(
          screen.getByText(/^A section needs at least 3 activities over the same stretch of road/)
        ).toBeTruthy();
      });

      vaultIt(
        'reads a catalogue the filters hide as no match when the engine names no reason',
        async () => {
          await renderList(null, 4);

          expect(screen.queryByText('No frequent sections yet')).toBeNull();
          expect(screen.getByTestId('empty-state-title').props.children).toBe(
            'No sections match filter'
          );
        }
      );
    });

    describe('SectionsList footer links', () => {
      const section = { ...record('auto_a', 'Alpha', { visitCount: 1 }), isUserDefined: true };

      function renderList({
        batchSections = [section],
        retiredSectionCount = 2,
      }: {
        batchSections?: SectionWithPolyline[];
        retiredSectionCount?: number;
      } = {}) {
        return render(
          <SectionsList
            batchSections={batchSections}
            totalSectionCount={batchSections.length}
            retiredSectionCount={retiredSectionCount}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={PLAIN_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={1}
            customSectionCount={0}
            removedSectionCount={0}
          />
        );
      }

      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
        mockEngine = { enableSection: jest.fn() };
        (router.push as jest.Mock).mockClear();
      });

      it('opens the retired sections from a named button', async () => {
        const tree = await renderList();

        const link = tree.getByRole('button', { name: i18n.t('sectionHistory.seeRetired') });
        await fireEvent.press(link);

        expect(link).toBe(tree.getByTestId('sections-retired-link'));
        expect(router.push).toHaveBeenCalledWith('/detection-preview?layer=retired');
      });

      it('opens the named corridors from a named button', async () => {
        const tree = await renderList();

        const link = tree.getByRole('button', { name: i18n.t('namedCorridors.link') });
        await fireEvent.press(link);

        expect(link).toBe(tree.getByTestId('sections-named-corridors-link'));
        expect(router.push).toHaveBeenCalledWith('/named-corridors');
      });

      vaultIt('offers no retired link while the library retired nothing', async () => {
        const tree = await renderList({ retiredSectionCount: 0 });

        expect(tree.queryByTestId('sections-retired-link')).toBeNull();
        expect(
          tree.queryByRole('button', { name: i18n.t('sectionHistory.seeRetired') })
        ).toBeNull();
      });

      vaultIt('keeps the retired link on an empty list when sections retired', async () => {
        const tree = await renderList({ batchSections: [], retiredSectionCount: 2 });

        const link = tree.getByRole('button', { name: i18n.t('sectionHistory.seeRetired') });
        await fireEvent.press(link);

        expect(link).toBe(tree.getByTestId('sections-retired-link'));
        expect(router.push).toHaveBeenCalledWith('/detection-preview?layer=retired');
      });

      vaultIt('shows no retired link on an empty list when nothing retired', async () => {
        const tree = await renderList({ batchSections: [], retiredSectionCount: 0 });

        expect(tree.queryByTestId('sections-retired-link')).toBeNull();
      });

      vaultIt('carries no explanation card, the header button holds it', async () => {
        const tree = await renderList();

        expect(tree.queryByTestId('sections-explanation')).toBeNull();
      });
    });

    describe('SectionsList loading', () => {
      function renderList(props: { isLoading: boolean; batchSections?: [] }) {
        return render(
          <SectionsList
            {...(props.batchSections ? { batchSections: props.batchSections } : {})}
            isLoading={props.isLoading}
            totalSectionCount={0}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={PLAIN_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={0}
            acceptedAutoCount={0}
            customSectionCount={0}
            removedSectionCount={0}
          />
        );
      }

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
      });

      vaultIt('shows the skeleton while the page has not landed', async () => {
        await renderList({ isLoading: true });

        expect(
          screen.getAllByTestId('row-skeleton', { includeHiddenElements: true }).length
        ).toBeGreaterThan(0);
        expect(screen.queryByTestId('empty-state-title')).toBeNull();
      });

      vaultIt('shows the empty state, not the skeleton, once the page landed empty', async () => {
        await renderList({ isLoading: false, batchSections: [] });

        expect(screen.queryByTestId('row-skeleton', { includeHiddenElements: true })).toBeNull();
        expect(screen.getByTestId('empty-state-title')).toBeTruthy();
      });
    });
  });

  describe('SectionsListEngineSections', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('@/shared/app/useCacheDays', 0);
      useVariant('@/features/routes/hooks/useSectionRescan', 0);
      useVariant('@/features/routes/hooks/useDetectionHold', 0);
      useVariant('@/features/routes/hooks/useElevationBackfill', 0);
      useVariant('@/features/routes/hooks/useCustomSections', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/routes/hooks/useCutoverSummary', 1);
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 0);
    });

    // Mock split: veloqrs carries its own sections override

    afterEach(() => {
      if (jest.isMockFunction(Alert.alert)) jest.mocked(Alert.alert).mockRestore();
    });

    beforeEach(() => {
      mockEngineSectionsListEngineSections = {};
      mockCommands = undefined;
    });

    describe('accepting every auto section from the list', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      const mockAcceptAllSections = jest.fn();

      const AUTO = recordSectionsListEngineSections('auto_quay', 'Quay climb', {
        userDefined: false,
      });

      async function confirmAcceptAll() {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
          <PaperProvider>
            <QueryClientProvider client={client}>
              <SectionsList
                batchSections={[AUTO]}
                totalSectionCount={1}
                shownSectionCount={1}
                sortOption="name"
                onSortChange={jest.fn()}
                searchQuery=""
                onSearchChange={jest.fn()}
                hiddenFilters={DEFAULT_SECTION_HIDE_FLAGS}
                onHiddenFiltersChange={jest.fn()}
                onClearFilters={jest.fn()}
                unacceptedAutoCount={1}
                acceptedAutoCount={0}
                customSectionCount={0}
                removedSectionCount={0}
              />
            </QueryClientProvider>
          </PaperProvider>
        );
        await openOverflow('sections-overflow');
        fireEvent.press(screen.getByText('Accept all'));
        const confirm = alert.mock.calls[0][2]?.find((button) => button.text === 'Accept all');
        await act(async () => {
          await confirm?.onPress?.();
        });
        return alert;
      }

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(async () => {
        await changeLanguage('en-GB');
        mockEngineSectionsListEngineSections = { acceptAllSections: mockAcceptAllSections };
      });

      afterEach(() => {
        mockAcceptAllSections.mockReset();
      });

      it('says the accept failed and shows no count when the engine is not open', async () => {
        mockAcceptAllSections.mockReturnValue(null);
        const alert = await confirmAcceptAll();

        expect(mockAcceptAllSections).toHaveBeenCalledTimes(1);
        expect(alert).toHaveBeenCalledTimes(2);
        expect(alert.mock.calls[1][0]).toBe('Sections not accepted');
        expect(screen.queryByText(/Accepted \d+ section/)).toBeNull();
      });

      it('shows the accepted count in the header when the engine accepts', async () => {
        mockAcceptAllSections.mockReturnValue(3);
        const alert = await confirmAcceptAll();

        expect(alert).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Accepted 3 sections')).toBeTruthy();
      });
    });

    describe('SectionsList over an engine-ordered page', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      const mockEnableSection = jest.fn();

      // The engine's own order for this query. Neither the names nor the visit
      // counts reproduce it, so a client-side sort of any kind shows up as a
      // different order.
      const PAGE = [
        recordSectionsListEngineSections('auto_c', 'Zulu', { visitCount: 1 }),
        recordSectionsListEngineSections('auto_a', 'Alpha', { visitCount: 9 }),
        recordSectionsListEngineSections('auto_b', 'Mike', { visitCount: 5 }),
      ];

      function renderList(over: Record<string, unknown> = {}) {
        return render(
          <SectionsList
            batchSections={PAGE}
            totalSectionCount={140}
            sortOption="name"
            onSortChange={jest.fn()}
            searchQuery=""
            onSearchChange={jest.fn()}
            hiddenFilters={PLAIN_FILTERS}
            onHiddenFiltersChange={jest.fn()}
            unacceptedAutoCount={63}
            acceptedAutoCount={21}
            customSectionCount={18}
            removedSectionCount={7}
            {...over}
          />
        );
      }

      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
        mockEnableSection.mockReset();
        mockEngineSectionsListEngineSections = { enableSection: mockEnableSection };
        mockCommands = { removeSection: jest.fn() };
      });

      it('renders the page in the order the engine gave it', async () => {
        const tree = await renderList();

        const ids = tree
          .getAllByTestId(/^section-row-auto_[a-z0-9]+(-body)?$/)
          .filter((node) => !String(node.props.testID).endsWith('-body'))
          .map((node) => String(node.props.testID).replace('section-row-', ''))
          .filter((id, i, all) => all.indexOf(id) === i);

        expect(ids).toEqual(['auto_c', 'auto_a', 'auto_b']);
      });

      it('shows a section the page repeats once', async () => {
        const tree = await renderList({
          batchSections: [
            ...PAGE,
            recordSectionsListEngineSections('auto_a', 'Alpha', { visitCount: 9 }),
          ],
        });

        expect(tree.getAllByTestId('section-row-auto_a')).toHaveLength(1);
      });

      vaultIt('offers Accept all on the engine count, not the page tally', async () => {
        // Every section on this page is already accepted, so a tally taken here is
        // zero while 63 of the catalogue still await review.
        const tree = await renderList();

        expect(tree.getByTestId('sections-overflow')).toBeTruthy();
        await fireEvent.press(tree.getByTestId('sections-filters'));
        expect(tree.getByText('Accepted only')).toBeTruthy();
      });

      it('opens the history range from the synced span inside the control row', async () => {
        const { openHistoryRange } = jest.requireMock('@/shared/app/historyRange') as {
          openHistoryRange: jest.Mock;
        };
        openHistoryRange.mockClear();
        const tree = await renderList({
          span: { oldestDate: '2026-09-06', newestDate: '2026-12-05' },
        });

        const controls = tree.getByTestId('sections-controls');
        await fireEvent.press(within(controls).getByLabelText('Expand date range'));

        expect(openHistoryRange).toHaveBeenCalledTimes(1);
        expect(tree.queryByTestId('routes-date-range-summary')).toBeNull();
      });

      it('names the selected row before deleting a custom section', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await renderList({
          batchSections: [
            recordSectionsListEngineSections('custom_a', 'Zulu', {
              visitCount: 1,
              sectionType: 'custom',
            }),
            recordSectionsListEngineSections('custom_b', 'Alpha', {
              visitCount: 1,
              sectionType: 'custom',
            }),
          ],
        });
        const rows = tree.UNSAFE_getAllByType(Swipeable);
        const actions = rows[1].props.renderRightActions(null, {
          interpolate: () => 1,
        });
        const swipe = await render(actions);

        await fireEvent.press(swipe.getByText('Delete'));

        expect(alert.mock.calls[0][1]).toContain('Alpha');
        expect(alert.mock.calls[0][1]).not.toContain('Zulu');
        expect(alert.mock.calls[0][2]?.map((button) => button.style)).toContain('cancel');
      });

      it('offers Restore for a retired row and enables that section', async () => {
        const retired = {
          ...recordSectionsListEngineSections('auto_retired', 'Retired climb', { visitCount: 2 }),
          disabled: true,
        };
        const tree = await renderList({ batchSections: [retired] });
        const row = tree.UNSAFE_getByType(Swipeable);
        const swipe = await render(row.props.renderRightActions(null, { interpolate: () => 1 }));

        expect(tree.getByTestId('section-row-auto_retired')).toBeTruthy();
        await fireEvent.press(swipe.getByText('Restore'));
        expect(mockEnableSection).toHaveBeenCalledWith('auto_retired');
      });

      describe('the filter chips count the catalogue, not the page', () => {
        vaultIt('shows the custom and retired figures it was given', async () => {
          const { getByText, getByTestId } = await renderList();
          await fireEvent.press(getByTestId('sections-filters'));

          expect(getByText('18 custom sections')).toBeTruthy();
          expect(getByText('7 removed sections')).toBeTruthy();
        });

        it('keeps them when the page holds none of either', async () => {
          const { getByText, getByTestId, queryByText } = await renderList({
            customSectionCount: 4,
            removedSectionCount: 2,
          });
          await fireEvent.press(getByTestId('sections-filters'));

          expect(getByText('4 custom sections')).toBeTruthy();
          expect(getByText('2 removed sections')).toBeTruthy();
          expect(queryByText('0 removed sections')).toBeNull();
        });
      });

      describe('over a failed page read', () => {
        it('shows the failure with a retry, not the empty library copy', async () => {
          const onRetry = jest.fn();
          const tree = await renderList({
            batchSections: undefined,
            totalSectionCount: 0,
            loadError: new Error('database is locked'),
            onRetry,
          });

          expect(tree.queryByText(/No frequent sections/)).toBeNull();
          await fireEvent.press(tree.getByText('Retry'));
          expect(onRetry).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('the sections tab over its screen read', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      /** Every engine method the list reaches, recorded by name. */
      const mockCalls: string[] = [];
      const recordingEngine = new Proxy(
        {},
        {
          get: (_target, name: string) => {
            if (name === 'subscribe') return () => () => {};
            if (name === 'then') return undefined;
            return (...args: unknown[]) => {
              mockCalls.push(name);
              if (name === 'deleteSection') return true;
              return args.length ? undefined : null;
            };
          },
        }
      );

      function renderList(refresh: { onRefresh?: () => void; refreshing?: boolean } = {}) {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(
          <QueryClientProvider client={client}>
            <SectionsList
              batchSections={[
                recordSectionsListEngineSections('custom_ridge', 'Ridge loop', {
                  sectionType: 'custom',
                }),
                recordSectionsListEngineSections('custom_weir', 'Weir path', {
                  sectionType: 'custom',
                }),
              ]}
              totalSectionCount={2}
              sortOption="name"
              onSortChange={jest.fn()}
              searchQuery=""
              onSearchChange={jest.fn()}
              hiddenFilters={PLAIN_FILTERS}
              onHiddenFiltersChange={jest.fn()}
              unacceptedAutoCount={0}
              acceptedAutoCount={0}
              customSectionCount={2}
              removedSectionCount={0}
              {...refresh}
            />
          </QueryClientProvider>
        );
      }

      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage('en-AU');
        mockCalls.length = 0;
        mockEngineSectionsListEngineSections = recordingEngine;
      });

      vaultIt('reads nothing from the engine beside the page it was given', async () => {
        await renderList();
        await act(async () => {
          await Promise.resolve();
        });

        expect(mockCalls).toEqual([]);
      });

      it('still deletes a custom section through the engine', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        const tree = await renderList();
        const rows = tree.UNSAFE_getAllByType(Swipeable);
        const swipe = await render(
          rows[1].props.renderRightActions(null, { interpolate: () => 1 })
        );

        await fireEvent.press(swipe.getByText('Delete'));
        const confirm = alert.mock.calls[0][2]?.find((button) => button.style === 'destructive');
        await act(async () => {
          await confirm?.onPress?.();
        });

        expect(mockCalls).toContain('deleteSection');
      });

      vaultIt('offers pull to refresh when given a handler, and the pull calls it', async () => {
        const onRefresh = jest.fn();
        const tree = await renderList({ onRefresh, refreshing: true });
        const control = tree.UNSAFE_getByType(RefreshControl);

        expect(control.props.refreshing).toBe(true);
        await act(async () => {
          control.props.onRefresh();
        });
        expect(onRefresh).toHaveBeenCalledTimes(1);
      });

      vaultIt('offers no refresh without a handler', async () => {
        const tree = await renderList();

        expect(tree.UNSAFE_queryAllByType(RefreshControl)).toHaveLength(0);
      });
    });
  });

  describe('the catalogue list header control row', () => {
    const SORT = {
      value: 'a' as const,
      options: [
        { value: 'a' as const, label: 'Alpha' },
        { value: 'b' as const, label: 'Beta' },
      ],
      onChange: jest.fn(),
    };

    const savedWindow = RN.Dimensions.get('window');
    beforeAll(async () => {
      useVariant('react-i18next', 0);
      await initialiseI18n('en-AU');
    });
    afterEach(() => RN.Dimensions.set({ window: savedWindow }));

    function renderHeader(sportOptions: string[], fontScale = 1) {
      RN.Dimensions.set({
        window: { width: 360, height: 800, scale: 3, fontScale },
      });
      return render(
        <CatalogueListHeader
          kind="sections"
          searchQuery=""
          onSearchChange={jest.fn()}
          searchPlaceholder="Search"
          searchLabel="Search sections"
          countLabel="12 sections"
          sportOptions={sportOptions}
          sportType={undefined}
          onSportChange={jest.fn()}
          sort={SORT}
        />
      );
    }

    const rowStyle = (tree: ReturnType<typeof render>) =>
      StyleSheet.flatten(tree.getByTestId('sections-controls').props.style);

    it('keeps one line at the default font, with one sport and with two', () => {
      const one = renderHeader(['Ride']);
      const oneStyle = rowStyle(one);
      one.unmount();
      const two = renderHeader(['Ride', 'Run']);
      const twoStyle = rowStyle(two);

      expect(oneStyle.flexWrap).not.toBe('wrap');
      expect(twoStyle.flexWrap).not.toBe('wrap');
      expect(twoStyle.minHeight).toBeGreaterThan(0);
      expect(twoStyle.minHeight).toBe(oneStyle.minHeight);
      expect(twoStyle.flexDirection).toBe('row');
    });

    it('leaves sort the last select whether or not the sport menu shows', () => {
      const one = renderHeader(['Ride']);
      const order = (tree: ReturnType<typeof render>) => {
        fireEvent.press(tree.getByTestId('sections-filters'));
        return ['sections-sport', 'sections-sort'].filter((id) => tree.queryByTestId(id));
      };
      expect(order(one)).toEqual(['sections-sort']);
      one.unmount();
      const two = renderHeader(['Ride', 'Run']);
      expect(order(two)).toEqual(['sections-sport', 'sections-sort']);
    });

    it('keeps the menus on one line at the default font and truncates the span first', () => {
      const tree = renderHeader(['Ride', 'Run']);
      const menusOf = tree.getByTestId('sections-controls').children[1] as ReactTestInstance;
      const menus = StyleSheet.flatten(menusOf.props.style) as ViewStyle;

      expect(menus.flexWrap).not.toBe('wrap');
      expect(menus.flexShrink ?? 0).toBe(0);
      expect(tree.getByTestId('sections-count').props.numberOfLines).toBeUndefined();
    });

    it('truncates the span line to one line', () => {
      RN.Dimensions.set({ window: { width: 360, height: 800, scale: 3, fontScale: 1 } });
      const tree = render(
        <CatalogueListHeader
          kind="sections"
          searchQuery=""
          onSearchChange={jest.fn()}
          searchPlaceholder="Search"
          searchLabel="Search sections"
          countLabel="12 sections"
          span={{ oldestDate: '2019-01-02', newestDate: '2026-12-01' }}
          sportOptions={['Ride']}
          sportType={undefined}
          onSportChange={jest.fn()}
        />
      );
      const spanLine = tree
        .getByTestId('sections-span')
        .findAll((n) => n.props.numberOfLines === 1);
      expect(spanLine.length).toBeGreaterThan(0);
    });

    it('keeps sport and sort out of the row, behind one filter button that counts what is set', () => {
      RN.Dimensions.set({ window: { width: 360, height: 800, scale: 3, fontScale: 1 } });
      const tree = render(
        <CatalogueListHeader
          kind="sections"
          searchQuery=""
          onSearchChange={jest.fn()}
          searchPlaceholder="Search"
          searchLabel="Search sections"
          countLabel="12 sections"
          sportOptions={['Ride', 'Run']}
          sportType="Run"
          onSportChange={jest.fn()}
          sort={SORT}
          kindsSet={1}
          filterPanel={<RN.View testID="kinds-panel" />}
          trailing={<RN.View testID="sections-overflow" />}
        />
      );

      expect(tree.queryByTestId('sections-sport')).toBeNull();
      expect(tree.queryByTestId('sections-sort')).toBeNull();
      expect(tree.getByTestId('sections-overflow')).toBeTruthy();
      expect(tree.getByText('Filters (2)')).toBeTruthy();

      fireEvent.press(tree.getByTestId('sections-filters'));

      expect(tree.getByTestId('sections-sport')).toBeTruthy();
      expect(tree.getByTestId('sections-sort')).toBeTruthy();
      expect(tree.getByTestId('kinds-panel')).toBeTruthy();
    });

    it('names the sport set while the panel is shut and clears it', () => {
      RN.Dimensions.set({ window: { width: 360, height: 800, scale: 3, fontScale: 1 } });
      const onSportChange = jest.fn();
      const tree = render(
        <CatalogueListHeader
          kind="sections"
          searchQuery=""
          onSearchChange={jest.fn()}
          searchPlaceholder="Search"
          searchLabel="Search sections"
          countLabel="12 sections"
          sportOptions={['Ride', 'Run']}
          sportType="Run"
          onSportChange={onSportChange}
          sort={SORT}
        />
      );

      fireEvent.press(tree.getByTestId('sections-clear-sport'));

      expect(onSportChange).toHaveBeenCalledWith(undefined);
    });

    it('stacks the count over the menus at a large font whatever the sport count', () => {
      const one = renderHeader(['Ride'], 2);
      const oneStyle = rowStyle(one);
      one.unmount();
      const two = renderHeader(['Ride', 'Run'], 2);

      expect(oneStyle.flexDirection).toBe('column');
      expect(rowStyle(two).flexDirection).toBe('column');
    });
  });

  describe('SectionsListRowActions', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('@/shared/app/useCacheDays', 1);
      useVariant('@/features/routes/hooks/useSectionRescan', 1);
      useVariant('@/features/routes/hooks/useDetectionHold', 1);
      useVariant('@/features/routes/hooks/useElevationBackfill', 1);
      useVariant('@/features/routes/hooks/useCustomSections', 2);
      useVariant('@/shared/native/engine', 2);
      useVariant('@/features/routes/hooks/useCutoverSummary', 1);
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 1);
    });

    // Mock split: react-i18next returns keys and @/shared/app spreads the real module
    /**
     * Scenario: a screen reader user wants to delete, hide or restore a section
     * from the list. Those live only behind a swipe, and a screen reader takes the
     * swipe for itself.
     * Expected behaviour: the row offers the same actions the swipe reveals, with
     * the same labels, and each runs the swipe button's handler for that section.
     */

    describe('a section row for a screen reader', () => {
      it('deletes a custom section', () => {
        const custom = section('c1', 'custom');
        const { row, fire, onDelete, onToggleHide } = draw(custom, false);

        expect(row.props.accessibilityActions).toEqual([
          { name: 'delete', label: 'common.delete' },
        ]);
        fire('delete');
        expect(onDelete).toHaveBeenCalledWith(custom);
        expect(onToggleHide).not.toHaveBeenCalled();
      });

      it('restores a hidden section', () => {
        const hidden = section('h1', 'auto');
        const { row, fire, onToggleHide } = draw(hidden, true);

        expect(row.props.accessibilityActions).toEqual([
          { name: 'restore', label: 'common.restore' },
        ]);
        fire('restore');
        expect(onToggleHide).toHaveBeenCalledWith(hidden);
      });

      it('removes a shown detected section', () => {
        const shown = section('s1', 'auto');
        const { row, fire, onToggleHide } = draw(shown, false);

        expect(row.props.accessibilityActions).toEqual([
          { name: 'remove', label: 'common.remove' },
        ]);
        fire('remove');
        expect(onToggleHide).toHaveBeenCalledWith(shown);
      });
    });

    /** The action the row reveals under a full swipe: its label, glyph and fill. */

    describe('a section row swipe', () => {
      vaultIt(
        'draws removing a detected section as the reversible remove, not a delete',
        async () => {
          expect(await swipedAction(section('s1', 'auto'), false)).toEqual({
            label: 'common.remove',
            ink: swipeAction.hide.text,
            glyph: 'minus-circle-outline',
            fill: swipeAction.hide.bg,
          });
        }
      );

      vaultIt('draws restoring a removed section as the restore', async () => {
        expect(await swipedAction(section('h1', 'auto'), true)).toEqual({
          label: 'common.restore',
          ink: swipeAction.restore.text,
          glyph: 'undo',
          fill: swipeAction.restore.bg,
        });
      });

      vaultIt('keeps deleting a custom section on the destructive fill', async () => {
        const drawn = await swipedAction(section('c1', 'custom'), false);
        expect(drawn).toMatchObject({
          label: 'common.delete',
          ink: swipeAction.destructive.text,
          fill: swipeAction.destructive.bg,
        });
      });
    });
  });
});

vaultDescribe('SectionsListHeader', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 2);
    useVariant('@/shared/app/useCacheDays', 1);
    useVariant('@/features/routes/hooks/useSectionRescan', 1);
    useVariant('@/features/routes/hooks/useDetectionHold', 1);
    useVariant('@/features/routes/hooks/useElevationBackfill', 1);
    useVariant('@/features/routes/hooks/useCustomSections', 2);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/features/routes/hooks/useCutoverSummary', 1);
    useVariant('veloqrs', 2);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: an install upgrading from 0.3.x arrives with a catalogue the
   * detector migration has not run over yet, and a library whose tracks have no
   * elevation. The engine refuses to detect for both reasons in turn.
   *
   * Expected behaviour: the page says which one is holding, because the two end
   * differently.
   */

  describe('SectionsListHeader accept all', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    beforeEach(async () => {
      await changeLanguage('en-AU');
    });

    it('keeps Accept all out of the control row and offers it in the overflow', async () => {
      const onAcceptAll = jest.fn();
      const tree = await render(
        <PaperProvider>
          <SectionsListHeader
            {...BASE}
            detectionHold={null}
            unacceptedAutoCount={2}
            onAcceptAll={onAcceptAll}
          />
        </PaperProvider>
      );

      expect(tree.queryByText('Accept all')).toBeNull();
      await openOverflow('sections-overflow');
      fireEvent.press(tree.getByText('Accept all'));
      expect(onAcceptAll).toHaveBeenCalledTimes(1);
    });

    it('draws the overflow glyph in the icon ink of the dark theme', async () => {
      mockDark = true;
      try {
        await render(
          <PaperProvider>
            <SectionsListHeader {...BASE} detectionHold={null} unacceptedAutoCount={2} />
          </PaperProvider>
        );
        const glyph = within(screen.getByTestId('sections-overflow')).UNSAFE_getByType(
          MaterialCommunityIcons
        );
        expect(glyph.props.color).toBe(darkColors.iconSecondary);
      } finally {
        mockDark = false;
      }
    });

    it('offers no overflow when nothing is waiting to be accepted', async () => {
      const tree = await render(<SectionsListHeader {...BASE} detectionHold={null} />);
      expect(tree.queryByTestId('sections-overflow')).toBeNull();
    });
  });

  describe('SectionsListHeader wellness links chip', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    afterEach(() => {
      mockWellnessLinksShown.mockReturnValue(false);
    });

    it('offers the chip while the correlation card shows, and narrows through the filter press', async () => {
      mockWellnessLinksShown.mockReturnValue(true);
      const onFilterPress = jest.fn();
      const tree = await render(
        <SectionsListHeader {...BASE} detectionHold={null} onFilterPress={onFilterPress} />
      );

      fireEvent.press(tree.getByTestId('sections-filters'));
      fireEvent.press(tree.getByTestId('sections-filter-wellness-links'));

      expect(onFilterPress).toHaveBeenCalledWith('wellnessLinks');
    });

    it('offers neither the filter button nor the chip otherwise', async () => {
      const tree = await render(<SectionsListHeader {...BASE} detectionHold={null} />);

      expect(tree.queryByTestId('sections-filters')).toBeNull();
      expect(tree.queryByTestId('sections-filter-wellness-links')).toBeNull();
    });
  });

  describe('SectionsListHeader search', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    beforeEach(async () => {
      await changeLanguage('en-AU');
    });

    it('is one labelled control until opened, then the field', async () => {
      const tree = await render(<SectionsListHeader {...BASE} detectionHold={null} />);

      expect(tree.queryByPlaceholderText('Search sections…')).toBeNull();
      fireEvent.press(tree.getByLabelText('Search sections'));
      expect(tree.getByPlaceholderText('Search sections…')).toBeTruthy();
    });

    it('stays open while a query is set', async () => {
      const tree = await render(
        <SectionsListHeader {...BASE} detectionHold={null} searchQuery="quay" />
      );

      expect(tree.getByPlaceholderText('Search sections…')).toBeTruthy();
    });
  });

  describe('SectionsListHeader detection hold', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    beforeEach(async () => {
      await changeLanguage('en-AU');
    });

    it('names the migration when the cutover is holding', async () => {
      const tree = await renderHeader('cutover');

      expect(tree.getByTestId('sections-status')).toBeTruthy();
      expect(tree.getByText("Detection's paused while your sections migrate")).toBeTruthy();
    });

    it('names the elevation download while a pass is running', async () => {
      const tree = await renderHeader('elevation-running');

      expect(tree.getByTestId('sections-status')).toBeTruthy();
      expect(tree.getByText("Detection's paused while elevation comes down")).toBeTruthy();
    });

    /**
     * A queue nothing is working on ends on the network, not on its own, and a
     * library that cannot drain reads this sentence for ever. It has to say how
     * much is left and what lifts it, or it is indistinguishable from a pass
     * that finishes in minutes.
     */
    it('sizes a queue nothing is working on, and says what lifts it', async () => {
      const tree = await renderHeader('elevation-waiting', backfill({ remaining: 12 }));

      expect(
        tree.getByText(
          "Detection is waiting on elevation for 12 activity tracks. Veloq has another go when you're online."
        )
      ).toBeTruthy();
      expect(tree.queryByText("Detection's paused while elevation comes down")).toBeNull();
    });

    it('says one track singly', async () => {
      const tree = await renderHeader('elevation-waiting', backfill({ remaining: 1 }));

      expect(
        tree.getByText(
          "Detection is waiting on elevation for 1 activity track. Veloq has another go when you're online."
        )
      ).toBeTruthy();
    });

    /**
     * The count is the hold line's own now, so the standing outstanding row
     * would say the same number twice.
     */
    it('does not say the count twice', async () => {
      const tree = await renderHeader('elevation-waiting', backfill({ remaining: 12 }));

      expect(tree.getAllByText(/12 activity track/)).toHaveLength(1);
      expect(tree.queryByText('Show more')).toBeNull();
    });

    /** An engine that could not answer must not render as a number. */
    it('falls back to the unsized sentence when the count is unanswerable', async () => {
      const tree = await renderHeader('elevation-waiting');

      expect(tree.getByText("Detection's paused while elevation comes down")).toBeTruthy();
      expect(within(tree.getByTestId('sections-status')).queryByText(/\d/)).toBeNull();
    });

    /**
     * A pause was indistinguishable from a download in flight, and it is the one
     * hold the athlete can lift, so it is the one that has to say where.
     */
    it('points a paused download at the control that resumes it', async () => {
      const tree = await renderHeader('elevation-paused');

      expect(tree.getByTestId('sections-status')).toBeTruthy();
      expect(
        tree.getByText('Detection is held until you resume the elevation download in Settings')
      ).toBeTruthy();
    });

    it('says nothing once neither holds', async () => {
      const tree = await renderHeader(null);

      expect(tree.queryByTestId('sections-status')).toBeNull();
    });
  });

  /**
   * Scenario: the elevation download holds the detector flip, and the only place
   * it has ever reported itself is three taps into Settings.
   *
   * Expected behaviour: the sections page carries the progress, behind the
   * hold that says the detection is waiting on it. The row is there for
   * the duration of the migration and goes when nothing is owed.
   */

  describe('SectionsListHeader elevation progress', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    beforeEach(async () => {
      await changeLanguage('en-AU');
    });

    it('counts the pass while one runs', async () => {
      const tree = await renderHeaderSectionsElevationProgress(
        backfill({ phase: 'fetching', isRunning: true, completed: 40, total: 312 })
      );

      expect(tree.getByTestId('sections-status')).toBeTruthy();
      expect(tree.getByText('40 of 312 activities')).toBeTruthy();
    });

    it('counts what is still owed at rest', async () => {
      const tree = await renderHeaderSectionsElevationProgress(backfill({ remaining: 7 }));

      expect(tree.getByTestId('sections-status')).toBeTruthy();
      expect(tree.getByText('7 activity tracks still need elevation.')).toBeTruthy();
    });

    it('reads a single owed track as one', async () => {
      const tree = await renderHeaderSectionsElevationProgress(backfill({ remaining: 1 }));

      expect(tree.getByText('1 activity track still needs elevation.')).toBeTruthy();
    });

    it('says nothing once the queue is empty', async () => {
      expect(
        (await renderHeaderSectionsElevationProgress(backfill({ remaining: 0 }))).queryByTestId(
          'sections-status'
        )
      ).toBeNull();
      expect(
        (
          await renderHeaderSectionsElevationProgress(backfill({ phase: 'complete', remaining: 0 }))
        ).queryByTestId('sections-status')
      ).toBeNull();
    });

    it('says nothing when the engine could not answer, rather than reading as finished', async () => {
      expect(
        (await renderHeaderSectionsElevationProgress(backfill({ remaining: null }))).queryByTestId(
          'sections-status'
        )
      ).toBeNull();
    });

    it('still counts what is owed after a pass that only got part way', async () => {
      const tree = await renderHeaderSectionsElevationProgress(
        backfill({ phase: 'partial', remaining: 9 })
      );

      expect(tree.getByText('9 activity tracks still need elevation.')).toBeTruthy();
    });

    it('carries the count behind the hold, since one explains the other', async () => {
      const tree = await render(
        <SectionsListHeader
          {...BASESectionsElevationProgress}
          detectionHold="elevation-running"
          elevationBackfill={backfill({
            phase: 'fetching',
            isRunning: true,
            completed: 2,
            total: 5,
          })}
        />
      );

      expect(tree.getByText("Detection's paused while elevation comes down")).toBeTruthy();
      await fireEvent.press(tree.getByTestId('sections-status'));
      expect(tree.getByText('2 of 5 activities')).toBeTruthy();
    });

    it('draws no row when the caller passes no backfill state at all', async () => {
      expect(
        await (
          await render(<SectionsListHeader {...BASESectionsElevationProgress} />)
        ).queryByTestId('sections-status')
      ).toBeNull();
    });
  });
});
