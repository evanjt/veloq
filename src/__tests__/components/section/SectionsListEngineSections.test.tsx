// Mock split: veloqrs carries its own sections override
import React from 'react';
import { Alert, RefreshControl } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';

import { initialiseI18n, changeLanguage } from '@/i18n';
import { SectionsList } from '@/features/routes/components/SectionsList';
import { DEFAULT_SECTION_HIDE_FLAGS } from '@/features/routes/lib/routesScreenQuery';
import type { SectionWithPolyline } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    sections: require('../../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).sections,
  })
);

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
let mockCommands: { removeSection: jest.Mock } | undefined;
jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useSectionCommands: () =>
    mockCommands ??
    jest.requireActual('@/features/routes/hooks/useCustomSections').useSectionCommands(),
}));
let mockEngine: unknown = {};
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => mockEngine,
}));

afterEach(() => {
  if (jest.isMockFunction(Alert.alert)) jest.mocked(Alert.alert).mockRestore();
});

beforeEach(() => {
  mockEngine = {};
  mockCommands = undefined;
});

const record = (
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

const PLAIN_FILTERS = { custom: false, auto: false, disabled: true, unaccepted: false };

describe('accepting every auto section from the list', () => {
  const mockAcceptAllSections = jest.fn();

  const AUTO = record('auto_quay', 'Quay climb', { userDefined: false });

  async function confirmAcceptAll() {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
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
    );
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
    mockEngine = { acceptAllSections: mockAcceptAllSections };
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
  const mockEnableSection = jest.fn();

  // The engine's own order for this query. Neither the names nor the visit
  // counts reproduce it, so a client-side sort of any kind shows up as a
  // different order.
  const PAGE = [
    record('auto_c', 'Zulu', { visitCount: 1 }),
    record('auto_a', 'Alpha', { visitCount: 9 }),
    record('auto_b', 'Mike', { visitCount: 5 }),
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
    mockEngine = { enableSection: mockEnableSection };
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

  vaultIt('offers Accept all on the engine count, not the page tally', async () => {
    // Every section on this page is already accepted, so a tally taken here is
    // zero while 63 of the catalogue still await review.
    const tree = await renderList();

    expect(tree.getByText('Accept all')).toBeTruthy();
    await fireEvent.press(tree.getByTestId('sections-filters'));
    expect(tree.getByText('Accepted only')).toBeTruthy();
  });

  it('names the selected row before deleting a custom section', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const tree = await renderList({
      batchSections: [
        record('custom_a', 'Zulu', { visitCount: 1, sectionType: 'custom' }),
        record('custom_b', 'Alpha', { visitCount: 1, sectionType: 'custom' }),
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
      ...record('auto_retired', 'Retired climb', { visitCount: 2 }),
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
          if (name === 'getSectionsByType') return [];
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
            record('custom_ridge', 'Ridge loop', { sectionType: 'custom' }),
            record('custom_weir', 'Weir path', { sectionType: 'custom' }),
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
    mockEngine = recordingEngine;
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
    const swipe = await render(rows[1].props.renderRightActions(null, { interpolate: () => 1 }));

    await fireEvent.press(swipe.getByText('Delete'));
    const confirm = alert.mock.calls[0][2]?.find((button) => button.style === 'destructive');
    await act(async () => {
      await confirm?.onPress?.();
    });

    expect(mockCalls).toContain('deleteSection');
    expect(mockCalls).not.toContain('getSectionsByType');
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
