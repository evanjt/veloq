import React, { useState } from 'react';
import { Alert, FlatList, Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import { SectionsList } from '@/features/routes/components/SectionsList';
import {
  DEFAULT_SECTION_HIDE_FLAGS,
  type SectionHideFlags,
} from '@/features/routes/lib/routesScreenQuery';
import type { CutoverSummary } from '@/features/routes/hooks/useCutoverSummary';
import type { FfiCatalogueEmptyReason, SectionWithPolyline } from 'veloqrs';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({
    isDark: false,
    colors: { text: '#000000', textSecondary: '#666666', textOnDark: '#ffffff' },
  }),
  useMetricSystem: () => true,
  useAppSettings: () => ({ settings: {} }),
}));
jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 30 }));
jest.mock('@/features/routes/hooks/useSectionRescan', () => ({
  useSectionRescan: () => ({ rescan: jest.fn(), isScanning: false, refusal: null }),
}));
jest.mock('@/features/routes/hooks/useDetectionHold', () => ({
  useDetectionHold: () => null,
}));
jest.mock('@/features/routes/hooks/useElevationBackfill', () => ({
  useElevationBackfill: () => undefined,
}));
const mockRemoveSection = jest.fn();
jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useSectionCommands: () => ({ removeSection: mockRemoveSection }),
}));
let mockEngine: Record<string, unknown> = {};
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => mockEngine,
}));
let mockCutover: CutoverSummary | undefined;
jest.mock('@/features/routes/hooks/useCutoverSummary', () => ({
  useCutoverSummary: () =>
    mockCutover ??
    jest.requireActual('@/features/routes/hooks/useCutoverSummary').useCutoverSummary(),
}));

afterEach(() => {
  if (jest.isMockFunction(Alert.alert)) jest.mocked(Alert.alert).mockRestore();
});

beforeEach(() => {
  mockEngine = {};
  mockCutover = undefined;
  mockRemoveSection.mockReset();
});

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

const PLAIN_FILTERS = { custom: false, auto: false, disabled: true, unaccepted: false };
const HIDE_ALL_FILTERS = { custom: true, auto: true, disabled: true, unaccepted: true };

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
          batchSections={[{ ...record('auto_a', 'Alpha', { visitCount: 1 }), isUserDefined: true }]}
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
    expect(tree.queryByRole('button', { name: i18n.t('sectionHistory.seeRetired') })).toBeNull();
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

  vaultIt('closes on the card that explains sections', async () => {
    const tree = await renderList();

    const card = tree.getByTestId('sections-explanation');
    expect(card).toHaveTextContent(new RegExp(i18n.t('routes.explanation.sectionsTitle')));
    expect(card).toHaveTextContent(new RegExp(i18n.t('routes.explanation.sectionsWhatLabel')));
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
