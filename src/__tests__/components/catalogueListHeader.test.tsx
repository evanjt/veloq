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

import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { SectionWithPolyline } from 'veloqrs';

import { RoutesList } from '@/features/routes/components/RoutesList';
import { SectionsList } from '@/features/routes/components/SectionsList';
import type { CutoverSummary } from '@/features/routes/hooks/useCutoverSummary';
import type { DetectionHold } from '@/features/routes/hooks/useDetectionHold';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';
import type { SectionHideFlags } from '@/features/routes/lib/routesScreenQuery';
import { IconButton, SelectButton } from '@/shared/ui';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
  useMetricSystem: () => true,
  useAppSettings: () => ({ settings: {} }),
}));
jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 30 }));
jest.mock('@/features/routes/components/DataRangeFooter', () => ({
  DataRangeFooter: () => null,
}));
const mockRescan = jest.fn();
jest.mock('@/features/routes/hooks/useSectionRescan', () => ({
  useSectionRescan: () => ({ rescan: mockRescan, isScanning: false, refusal: null }),
}));
let mockHold: DetectionHold = null;
jest.mock('@/features/routes/hooks/useDetectionHold', () => ({
  ...jest.requireActual('@/features/routes/hooks/useDetectionHold'),
  useDetectionHold: () => mockHold,
}));
let mockElevation: ElevationBackfillState | undefined;
jest.mock('@/features/routes/hooks/useElevationBackfill', () => ({
  useElevationBackfill: () => mockElevation,
}));
let mockCutover: Partial<CutoverSummary> = { phase: 'idle' };
jest.mock('@/features/routes/hooks/useCutoverSummary', () => ({
  useCutoverSummary: () => mockCutover,
}));
jest.mock('@/features/routes/hooks/useCustomSections', () => ({
  useSectionCommands: () => ({ removeSection: jest.fn() }),
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ enableSection: jest.fn() }),
}));
jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncState: () => null }));

beforeEach(() => {
  mockHold = null;
  mockElevation = undefined;
  mockCutover = { phase: 'idle' };
  mockRescan.mockClear();
});

const menuOf = (testID: string) => {
  const menu = screen.UNSAFE_getAllByType(SelectButton).find((b) => b.props.testID === testID);
  if (!menu) throw new Error(`no ${testID} menu`);
  return menu;
};

const noChips = () => expect(screen.queryAllByTestId(/^sport-filter-chip-/)).toHaveLength(0);

async function routes(sportType: string | undefined, sportOptions: string[] = ['Ride', 'Run']) {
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
        over.hiddenFilters ?? { custom: false, auto: false, disabled: true, unaccepted: false }
      }
      onHiddenFiltersChange={onHiddenFiltersChange}
      unacceptedAutoCount={over.unacceptedAutoCount ?? 0}
      acceptedAutoCount={1}
      customSectionCount={over.customSectionCount ?? 0}
      removedSectionCount={over.removedSectionCount ?? 0}
      sportOptions={over.sportOptions ?? ['Ride', 'Run', 'Hike']}
      sportType={over.sportType}
      onSportChange={onSportChange}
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
      hiddenFilters: { custom: true, auto: false, disabled: false, unaccepted: false },
    });

    expect(screen.getByTestId('sections-filters')).toHaveTextContent('routes.filtersCount');
    await fireEvent.press(screen.getByTestId('sections-filters'));
    await fireEvent.press(screen.getByRole('button', { name: 'sections.removedCount' }));
    expect(onHiddenFiltersChange).toHaveBeenCalledWith({
      custom: true,
      auto: false,
      disabled: true,
      unaccepted: false,
    });
  });

  it('narrows to the sport chosen from the menu, and widens again from All', async () => {
    const { onSportChange } = await sections();
    noChips();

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
    expect(within(row).getByText('sections.acceptAllSections')).toBeTruthy();
    expect(within(row).UNSAFE_queryAllByType(IconButton)).toHaveLength(0);
    expect(screen.queryByLabelText('settings.reanalyzeSections')).toBeNull();
  });

  vaultIt('keeps a selected sport the options no longer carry, so it can be cleared', async () => {
    await sections({ sportType: 'Swim', sportOptions: ['Ride', 'Run'] });
    const values = menuOf('sections-sport').props.options.map((o: { value: string }) => o.value);
    expect(values).toContain('Swim');
  });
});

describe('the routes list header', () => {
  it('narrows to the sport chosen from the menu', async () => {
    const onSportChange = await routes(undefined);
    noChips();
    await act(async () => menuOf('routes-sport').props.onChange('Run'));
    expect(onSportChange).toHaveBeenCalledWith('Run');
  });

  vaultIt('holds the count, the sort and the sport on one row', async () => {
    await routes('Ride');
    const row = screen.getByTestId('routes-controls');
    expect(within(row).getByTestId('routes-count')).toBeTruthy();
    expect(within(row).getByTestId('routes-sort')).toBeTruthy();
    expect(within(row).getByTestId('routes-sport')).toBeTruthy();
  });

  vaultIt('keeps the menu for a set sport that is the only one, so it can be cleared', async () => {
    const onSportChange = await routes('Ride', ['Ride']);
    const all = menuOf('routes-sport').props.options[0].value;
    await act(async () => menuOf('routes-sport').props.onChange(all));
    expect(onSportChange).toHaveBeenCalledWith(undefined);
  });

  vaultIt('offers no sport menu to an athlete with one sport', async () => {
    await routes(undefined, ['Ride']);
    expect(screen.queryByTestId('routes-sport')).toBeNull();
  });
});
