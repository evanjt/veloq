import { useState } from 'react';
import * as RN from 'react-native';
import { Alert, FlatList, StyleSheet, type ViewStyle } from 'react-native';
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
import type { FrequentSection } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { CatalogueListHeader } from '@/features/routes/components/CatalogueListHeader';
import { TAB_BAR_SAFE_PADDING } from '@/shared/ui/tabBarClearance';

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

/** Opens the header's overflow menu, which draws once its popup has opened. */
async function openOverflow(testID: string) {
  fireEvent.press(screen.getByTestId(testID));
  await screen.findByRole('menuitem');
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
    });

    describe('SectionsList after a failed rebuild', () => {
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

      it('does not call the sections unchanged when the failure came after the apply', async () => {
        mockCutover = summary({ phase: 'failed_after_apply' });

        await renderList(null);

        expect(screen.getByText(REBUILT_NOT_SUMMARISED)).toBeTruthy();
        expect(screen.queryByText(DID_NOT_FINISH)).toBeNull();
      });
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
    });
  });

  describe('SectionsList end padding', () => {
    /**
     * Scenario: the Sections tab's list ends under the tab bar, which floats over its foot.
     *
     * Expected behaviour: on a tab route the content's bottom padding clears the bar, for a page
     * of sections and for an empty one, so the last link is not part covered.
     */
    let segments: jest.SpyInstance;

    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    beforeEach(async () => {
      await changeLanguage('en-AU');
      segments = jest
        .spyOn(jest.requireMock('expo-router'), 'useSegments')
        .mockReturnValue(['(tabs)', 'insights']);
    });

    afterEach(() => {
      segments.mockRestore();
    });

    const cases: [string, SectionWithPolyline[]][] = [
      ['a page of sections', [record('auto_a', 'Alpha', { visitCount: 1 })]],
      ['an empty page', []],
    ];

    it.each(cases)('ends the content above the tab bar over %s', (_name, batchSections) => {
      const tree = render(
        <SectionsList
          batchSections={batchSections}
          totalSectionCount={batchSections.length}
          sortOption="name"
          onSortChange={jest.fn()}
          searchQuery=""
          onSearchChange={jest.fn()}
          hiddenFilters={PLAIN_FILTERS}
          onHiddenFiltersChange={jest.fn()}
          unacceptedAutoCount={0}
          acceptedAutoCount={batchSections.length}
          customSectionCount={0}
          removedSectionCount={0}
        />
      );

      const { paddingBottom } = StyleSheet.flatten(
        tree.UNSAFE_getByType(FlatList).props.contentContainerStyle
      );
      expect(paddingBottom).toBeGreaterThanOrEqual(TAB_BAR_SAFE_PADDING);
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
        fireEvent.press(screen.getByText('Keep all'));
        const confirm = alert.mock.calls[0][2]?.find((button) => button.text === 'Keep all');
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

      vaultIt(
        'shines the latest-record trophy only on a row whose record the engine calls recent',
        async () => {
          const tree = await renderList({
            batchSections: [
              { ...PAGE[0]!, latestIsRecord: true, latestIsRecentRecord: true },
              { ...PAGE[1]!, latestIsRecord: true, latestIsRecentRecord: false },
              PAGE[2]!,
            ],
          });

          expect(tree.getByTestId('section-row-record-auto_c-canvas')).toBeTruthy();
          expect(tree.getByTestId('section-row-record-auto_c').props.accessibilityLabel).toBe(
            'New personal record'
          );
          expect(tree.queryByTestId('section-row-record-auto_a-canvas')).toBeNull();
          expect(tree.queryByTestId('section-row-record-auto_b')).toBeNull();
        }
      );

      it('shows a section the page repeats once', async () => {
        const tree = await renderList({
          batchSections: [
            ...PAGE,
            recordSectionsListEngineSections('auto_a', 'Alpha', { visitCount: 9 }),
          ],
        });

        expect(tree.getAllByTestId('section-row-auto_a')).toHaveLength(1);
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
        await fireEvent.press(within(controls).getByLabelText(/^Expand date range/));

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
  });
});
