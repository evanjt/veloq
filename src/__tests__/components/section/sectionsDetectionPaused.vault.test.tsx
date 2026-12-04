import React from 'react';
import { render, within } from '@testing-library/react-native';

import { initialiseI18n, changeLanguage } from '@/i18n';
import { SectionsListHeader } from '@/features/routes/components/SectionsListHeader';
import type { DetectionHold } from '@/features/routes/hooks/useDetectionHold';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';

/**
 * Scenario: an install upgrading from 0.3.x arrives with a catalogue the
 * detector migration has not run over yet, and a library whose tracks have no
 * elevation. The engine refuses to detect for both reasons in turn.
 *
 * Expected behaviour: the page says which one is holding, because the two end
 * differently.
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
