import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { initialiseI18n, changeLanguage } from '@/i18n';
import { SectionsListHeader } from '@/features/routes/components/SectionsListHeader';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';

/**
 * Scenario: the elevation download holds the detector flip, and the only place
 * it has ever reported itself is three taps into Settings.
 *
 * Expected behaviour: the sections page carries the progress, behind the
 * hold that says the detection is waiting on it. The row is there for
 * the duration of the migration and goes when nothing is owed.
 */

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
}));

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
  hiddenFilters: { custom: false, auto: false, disabled: true, unaccepted: false },
  onFilterPress: jest.fn(),
  detectionHold: null,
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

function renderHeader(elevation: ElevationBackfillState) {
  return render(<SectionsListHeader {...BASE} elevationBackfill={elevation} />);
}

describe('SectionsListHeader elevation progress', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  beforeEach(async () => {
    await changeLanguage('en-AU');
  });

  it('counts the pass while one runs', async () => {
    const tree = await renderHeader(
      backfill({ phase: 'fetching', isRunning: true, completed: 40, total: 312 })
    );

    expect(tree.getByTestId('sections-status')).toBeTruthy();
    expect(tree.getByText('40 of 312 activities')).toBeTruthy();
  });

  it('counts what is still owed at rest', async () => {
    const tree = await renderHeader(backfill({ remaining: 7 }));

    expect(tree.getByTestId('sections-status')).toBeTruthy();
    expect(tree.getByText('7 activity tracks still need elevation.')).toBeTruthy();
  });

  it('reads a single owed track as one', async () => {
    const tree = await renderHeader(backfill({ remaining: 1 }));

    expect(tree.getByText('1 activity track still needs elevation.')).toBeTruthy();
  });

  it('says nothing once the queue is empty', async () => {
    expect(
      (await renderHeader(backfill({ remaining: 0 }))).queryByTestId('sections-status')
    ).toBeNull();
    expect(
      (await renderHeader(backfill({ phase: 'complete', remaining: 0 }))).queryByTestId(
        'sections-status'
      )
    ).toBeNull();
  });

  it('says nothing when the engine could not answer, rather than reading as finished', async () => {
    expect(
      (await renderHeader(backfill({ remaining: null }))).queryByTestId('sections-status')
    ).toBeNull();
  });

  it('still counts what is owed after a pass that only got part way', async () => {
    const tree = await renderHeader(backfill({ phase: 'partial', remaining: 9 }));

    expect(tree.getByText('9 activity tracks still need elevation.')).toBeTruthy();
  });

  it('carries the count behind the hold, since one explains the other', async () => {
    const tree = await render(
      <SectionsListHeader
        {...BASE}
        detectionHold="elevation-running"
        elevationBackfill={backfill({ phase: 'fetching', isRunning: true, completed: 2, total: 5 })}
      />
    );

    expect(tree.getByText("Detection's paused while elevation comes down")).toBeTruthy();
    await fireEvent.press(tree.getByTestId('sections-status'));
    expect(tree.getByText('2 of 5 activities')).toBeTruthy();
  });

  it('draws no row when the caller passes no backfill state at all', async () => {
    expect(
      await (await render(<SectionsListHeader {...BASE} />)).queryByTestId('sections-status')
    ).toBeNull();
  });
});
