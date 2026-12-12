import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react-native';
import { initialiseI18n, changeLanguage } from '@/i18n';
import {
  CutoverStatus,
  CUTOVER_STATUS_TEST_ID,
  CUTOVER_CANCEL_TEST_ID,
} from '@/features/settings/components/CutoverStatus';
import type { CutoverSummary } from '@/features/routes/hooks/useCutoverSummary';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

jest.mock('@/features/routes/hooks/useCutoverSummary', () => ({
  useCutoverSummary: () => mockUseCutoverSummary(),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    cancelRun: mockCancel,
    getRoutesStatusData: () => ({ cutover: { run: mockCutoverRun } }),
  }),
}));

const mockUseCutoverSummary = jest.fn();

const running = (phase: CutoverSummary['phase']): CutoverSummary => ({
  phase,
  isRunning: true,
  counts: null,
  countsOwed: false,
  settingsReset: null,
  sawRun: true,
});

const settled = (phase: CutoverSummary['phase'], sawRun = false): CutoverSummary => ({
  phase,
  isRunning: false,
  counts: null,
  countsOwed: false,
  settingsReset: null,
  sawRun,
});

const mockCancel = jest.fn();

let mockCutoverRun: number | null = 7;

/**
 * Scenario: the detector cutover starts on its own at launch and re-cuts the
 * whole catalogue, and wants a subtle line in the detection settings so it is
 * not the only thing the athlete never sees happening.
 *
 * Expected behaviour: the line is there while a run holds the slot and gone
 * when it settles, a failed run reads as failed rather than as finished, and a
 * screen opened after the run is over says nothing at all.
 */

/** `sawRun` is what separates a run this screen watched from one it missed. */

describe('the cutover status line', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await changeLanguage('en-AU');
  });

  vaultIt('says nothing when nothing is running', async () => {
    mockUseCutoverSummary.mockReturnValue(settled('idle'));
    await render(<CutoverStatus />);
    expect(screen.queryByTestId(CUTOVER_STATUS_TEST_ID)).toBeNull();
  });

  vaultIt('names the phase while the run holds the slot', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    await render(<CutoverStatus />);
    expect(screen.getByTestId(CUTOVER_STATUS_TEST_ID)).toBeTruthy();
    expect(screen.getByText('Rebuilding sections: Detecting sections')).toBeTruthy();
  });

  vaultIt('uses the preparing wording while the run drains', async () => {
    mockUseCutoverSummary.mockReturnValue(running('draining'));
    await render(<CutoverStatus />);
    expect(screen.getByText('Rebuilding sections: Preparing catalogue')).toBeTruthy();
  });

  vaultIt('names every phase a run can hold the slot in', async () => {
    for (const phase of ['draining', 'archiving', 'detecting', 'diffing'] as const) {
      mockUseCutoverSummary.mockReturnValue(running(phase));
      const tree = await render(<CutoverStatus />);
      const line = screen.getByTestId(CUTOVER_STATUS_TEST_ID);
      expect(line).toBeTruthy();
      // A missing translation renders the key, which is never a phase name.
      expect(screen.queryByText(/settings\./)).toBeNull();
      await tree.unmount();
    }
  });

  vaultIt('goes away when the run settles', async () => {
    mockUseCutoverSummary.mockReturnValue(running('diffing'));
    const tree = await render(<CutoverStatus />);
    expect(screen.getByTestId(CUTOVER_STATUS_TEST_ID)).toBeTruthy();

    mockUseCutoverSummary.mockReturnValue(settled('complete'));
    await tree.rerender(<CutoverStatus />);
    expect(screen.queryByTestId(CUTOVER_STATUS_TEST_ID)).toBeNull();
  });

  it('does not report a failed run as a finished one', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    const tree = await render(<CutoverStatus />);

    mockUseCutoverSummary.mockReturnValue(settled('failed', true));
    await tree.rerender(<CutoverStatus />);

    expect(screen.getByTestId(CUTOVER_STATUS_TEST_ID)).toBeTruthy();
    expect(
      screen.getByText(
        "The section rebuild didn't finish. Your sections are unchanged and it has another go next launch."
      )
    ).toBeTruthy();
  });

  it('says the sections were rebuilt when the run failed after replacing them', async () => {
    mockUseCutoverSummary.mockReturnValue(running('diffing'));
    const tree = await render(<CutoverStatus />);

    mockUseCutoverSummary.mockReturnValue(settled('failed_after_apply', true));
    await tree.rerender(<CutoverStatus />);

    expect(screen.getByTestId(CUTOVER_STATUS_TEST_ID)).toBeTruthy();
    expect(
      screen.getByText(
        'Your sections were rebuilt, but the summary of what changed was not saved. It is written again next launch.'
      )
    ).toBeTruthy();
    expect(screen.queryByText(/Your sections are unchanged/)).toBeNull();
  });

  vaultIt('says nothing about a run that was already over when the screen opened', async () => {
    mockUseCutoverSummary.mockReturnValue(settled('failed'));
    await render(<CutoverStatus />);
    expect(screen.queryByTestId(CUTOVER_STATUS_TEST_ID)).toBeNull();
  });
});

/**
 * Scenario: the cut fires unattended at launch and rebuilds the whole
 * catalogue, and the only lever the athlete had was a force-quit, which the
 * in-flight token undid on the next launch.
 *
 * Expected behaviour: the status line that reports the run also offers to stop
 * it, and only while a run is actually running. Stopping is honest about what
 * it buys, so the line says the rebuild picks up next time rather than
 * implying the migration is off.
 */

// The routes status read names the running cutover by its id.

describe('stopping the cutover from its status line', () => {
  beforeAll(async () => {
    await initialiseI18n('en-AU');
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    mockCutoverRun = 7;
    await changeLanguage('en-AU');
  });

  vaultIt('offers to stop a run that is going', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    await render(<CutoverStatus />);

    expect(screen.getByTestId(CUTOVER_CANCEL_TEST_ID)).toBeTruthy();
  });

  it('asks the engine to stop when it is tapped', async () => {
    mockUseCutoverSummary.mockReturnValue(running('archiving'));
    await render(<CutoverStatus />);

    await fireEvent.press(screen.getByTestId(CUTOVER_CANCEL_TEST_ID));

    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(mockCancel).toHaveBeenCalledWith(7);
  });

  it('stops nothing when the run ended before the tap', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    mockCutoverRun = null;
    await render(<CutoverStatus />);

    await fireEvent.press(screen.getByTestId(CUTOVER_CANCEL_TEST_ID));

    expect(mockCancel).not.toHaveBeenCalled();
  });

  vaultIt('says what stopping buys, which is this run and not the migration', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    await render(<CutoverStatus />);

    await fireEvent.press(screen.getByTestId(CUTOVER_CANCEL_TEST_ID));

    expect(screen.getByText('Stopping. It picks up again next time you open Veloq.')).toBeTruthy();
    expect(screen.queryByTestId(CUTOVER_CANCEL_TEST_ID)).toBeNull();
  });

  it('does not ask twice', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    await render(<CutoverStatus />);

    const stop = screen.getByTestId(CUTOVER_CANCEL_TEST_ID);
    await fireEvent.press(stop);
    await fireEvent.press(stop);

    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  vaultIt('offers nothing to stop when nothing is running', async () => {
    mockUseCutoverSummary.mockReturnValue(settled('complete'));
    await render(<CutoverStatus />);

    expect(screen.queryByTestId(CUTOVER_CANCEL_TEST_ID)).toBeNull();
  });

  vaultIt('offers nothing to stop on a failed run', async () => {
    mockUseCutoverSummary.mockReturnValue(settled('failed', true));
    await render(<CutoverStatus />);

    expect(screen.getByTestId(CUTOVER_STATUS_TEST_ID)).toBeTruthy();
    expect(screen.queryByTestId(CUTOVER_CANCEL_TEST_ID)).toBeNull();
  });

  /** The next run is a new run: it gets its own offer to stop. */
  it('offers again once a later run starts', async () => {
    mockUseCutoverSummary.mockReturnValue(running('detecting'));
    const tree = await render(<CutoverStatus />);
    await fireEvent.press(screen.getByTestId(CUTOVER_CANCEL_TEST_ID));

    mockUseCutoverSummary.mockReturnValue(settled('complete'));
    await tree.rerender(<CutoverStatus />);
    mockUseCutoverSummary.mockReturnValue(running('archiving'));
    await tree.rerender(<CutoverStatus />);

    expect(screen.getByTestId(CUTOVER_CANCEL_TEST_ID)).toBeTruthy();
  });
});
