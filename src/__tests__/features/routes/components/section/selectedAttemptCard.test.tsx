/**
 * Scenario: the card for the selected attempt under the performance chart.
 *
 * Expected behaviour: it reads the attempt's figure in the basis the chart
 * plots on and in the athlete's units, its standing against the record as the
 * engine gave it, the record only once every time stream is read, and offers
 * Exclude or Include by the attempt's state as labelled buttons.
 */

import React from 'react';
import { PaperProvider } from 'react-native-paper';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { SelectedAttemptCard } from '@/features/routes/components/section/SelectedAttemptCard';
import { formatShortDateWithYear } from '@/shared/format/format';
import type { PerformanceDataPoint } from '@/types';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
let mockIsMetric = true;
jest.mock('@/shared/app', () => ({
  useMetricSystem: () => mockIsMetric,
  useTheme: () => ({ isDark: false }),
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

const ATTEMPT: PerformanceDataPoint = {
  id: 'p1',
  activityId: 'a1',
  speed: 4,
  date: new Date('2026-01-01T00:00:00Z'),
  activityName: 'Harbour loop',
  direction: 'same',
  sectionTime: 200,
  isBest: false,
};

/** Text the engine wrote for the attempt's speed: not what 4 m/s formats to (4:10 /km, 6:42 /mi). */
const speedPace = { metricText: '4:11', imperialText: '6:44' };

/** 4:10 /km against 3:20 /km, in the engine's pace seconds. */
const recordGapPace = { metric: 50, imperial: 80.47 };

type CardProps = React.ComponentProps<typeof SelectedAttemptCard>;

function card(props: Partial<CardProps> = {}) {
  return render(
    <PaperProvider>
      <SelectedAttemptCard
        attempt={ATTEMPT}
        isDark={false}
        activityType="Ride"
        basis="speed"
        progression={[]}
        recordsSettled
        {...props}
      />
    </PaperProvider>
  );
}

const summary = () =>
  screen
    .getByTestId('selected-attempt-card')
    .findAll(
      (node) => node.props.accessible === true && typeof node.props.accessibilityLabel === 'string'
    )[0]!.props.accessibilityLabel as string;

afterEach(() => {
  mockIsMetric = true;
  jest.clearAllMocks();
});

describe('the selected-attempt card facts', () => {
  it('names the attempt by its date, direction and section time', async () => {
    await card();

    const label = summary();
    expect(label).toContain('Harbour loop');
    expect(label).toContain(formatShortDateWithYear(ATTEMPT.date));
    expect(label).toContain('sections.forward');
    expect(label).toContain('3:20');
  });

  it('reads the engine gap as the standing, in the units the athlete chose', async () => {
    await card({
      attempt: { ...ATTEMPT, recordGapSpeed: 1, recordGapPace, speedPace },
      activityType: 'Run',
      basis: 'pace',
    });
    expect(screen.getByTestId('selected-attempt-value')).toHaveTextContent('4:11 /km');
    expect(screen.getByTestId('selected-attempt-standing')).toHaveTextContent(
      'sections.scatterOffRecord:{"gap":"50 s /km"}'
    );
    await screen.unmount();

    mockIsMetric = false;
    await card({
      attempt: { ...ATTEMPT, recordGapSpeed: 1, recordGapPace, speedPace },
      activityType: 'Run',
      basis: 'pace',
    });
    expect(screen.getByTestId('selected-attempt-value')).toHaveTextContent('6:44 /mi');
    expect(screen.getByTestId('selected-attempt-standing')).toHaveTextContent(
      'sections.scatterOffRecord:{"gap":"1:20 /mi"}'
    );
    expect(screen.queryByText(/\/km/)).toBeNull();
  });

  it('prints the absent mark for a pace the engine did not write, never one worked out from the speed', async () => {
    await card({ activityType: 'Run', basis: 'pace' });

    expect(screen.getByTestId('selected-attempt-value')).toHaveTextContent('--:--');
  });

  it('heads a route attempt with its moving time and its gap in seconds', async () => {
    await card({ attempt: { ...ATTEMPT, sectionTime: 1600, recordGapSecs: 100 }, basis: 'time' });

    expect(screen.getByTestId('selected-attempt-value')).toHaveTextContent('26:40');
    expect(screen.getByTestId('selected-attempt-standing')).toHaveTextContent(
      'sections.scatterOffRecord:{"gap":"1:40"}'
    );
    expect(screen.queryByText(/\/(mi|km)/)).toBeNull();
  });

  vaultIt('shows no standing where the read carries no gap', async () => {
    await card();

    expect(screen.queryByTestId('selected-attempt-standing')).toBeNull();
  });

  vaultIt('shows outside the distance band in the standing slot, not counted', async () => {
    await card({ attempt: { ...ATTEMPT, outsideDistanceBand: true } });

    expect(screen.getByTestId('selected-attempt-standing')).toHaveTextContent(
      'sections.legendOutsideBand'
    );
    expect(summary()).toContain('sections.legendOutsideBand');
  });

  it('names the record only once every time stream is read', async () => {
    const record = { ...ATTEMPT, isBest: true, recordGapSpeed: 0 };
    await card({ attempt: record });
    expect(summary()).toContain('sections.legendRecord');
    expect(screen.getByTestId('selected-attempt-standing')).toHaveTextContent(
      'sections.scatterNewRecordFirst'
    );
    await screen.unmount();

    await card({ attempt: record, recordsSettled: false });
    expect(summary()).not.toContain('sections.legendRecord');
    expect(screen.queryByTestId('selected-attempt-standing')).toBeNull();
  });

  it('shows the rank the engine gave the attempt among its direction, and none when it gave none', async () => {
    const rankedAs = (rank: number, total: number) =>
      `sections.rankOf:${JSON.stringify({
        rank: `sections.rankOrdinal:${JSON.stringify({ count: rank, ordinal: true })}`,
        total,
      })}`;

    await card({ attempt: { ...ATTEMPT, rank: 2 }, rankTotal: 6 });
    expect(summary()).toContain(rankedAs(2, 6));
    await screen.unmount();

    await card({ attempt: { ...ATTEMPT, rank: 4 }, rankTotal: 6 });
    expect(summary()).toContain(rankedAs(4, 6));
    await screen.unmount();

    await card();
    expect(summary()).not.toContain('sections.rankOf');
  });

  it('shows the rounded mean watts, and none for a lap without power', async () => {
    await card({ attempt: { ...ATTEMPT, avgPower: 245.4 } });
    expect(screen.getByText(/245 W/)).toBeTruthy();
    await screen.unmount();

    await card({ attempt: { ...ATTEMPT, avgPower: 0 } });
    expect(screen.queryByText(/\d W/)).toBeNull();
  });
});

const row = () => screen.getByTestId('selected-attempt-open');

async function openMenu() {
  await fireEvent.press(screen.getByTestId('selected-attempt-menu'));
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
}

const menuLabels = () =>
  screen.queryAllByRole('menuitem').map((entry) => entry.props.accessibilityLabel as string);

const dispatch = (name: string) =>
  row().props.onAccessibilityAction({ nativeEvent: { actionName: name } });

describe('the selected-attempt card actions', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('opens the attempt from its summary row', async () => {
    const { navigateTo } = jest.requireMock('@/shared/app/navigation') as {
      navigateTo: jest.Mock;
    };
    await card();

    await fireEvent.press(row());
    expect(navigateTo).toHaveBeenCalledWith('/activity/a1');
  });

  it('moves Use as reference and Exclude into the menu and the row actions', async () => {
    const onSetAsReference = jest.fn();
    const onExcludeActivity = jest.fn();
    await card({ onSetAsReference, onExcludeActivity, onIncludeActivity: jest.fn() });

    expect(screen.queryByText('sections.setAsReference')).toBeNull();
    expect(screen.queryByText('sections.attemptExclude')).toBeNull();

    await openMenu();
    expect(menuLabels()).toEqual(['sections.setAsReference', 'sections.attemptExclude']);
    await fireEvent.press(screen.getByLabelText('sections.attemptExclude'));
    expect(onExcludeActivity).toHaveBeenCalledWith('a1');

    const names = row().props.accessibilityActions.map((action: { name: string }) => action.name);
    expect(names).toEqual(expect.arrayContaining(['reference', 'exclude']));
    dispatch('reference');
    expect(onSetAsReference).toHaveBeenCalledWith('a1');
    dispatch('exclude');
    expect(onExcludeActivity).toHaveBeenCalledTimes(2);
  });

  it('offers Include and no reference or Exclude on an excluded attempt', async () => {
    const onIncludeActivity = jest.fn();
    await card({
      attempt: { ...ATTEMPT, isExcluded: true },
      onSetAsReference: jest.fn(),
      onExcludeActivity: jest.fn(),
      onIncludeActivity,
    });

    await openMenu();
    expect(menuLabels()).toEqual(['sections.attemptInclude']);
    await fireEvent.press(screen.getByLabelText('sections.attemptInclude'));
    expect(onIncludeActivity).toHaveBeenCalledWith('a1');
    dispatch('include');
    expect(onIncludeActivity).toHaveBeenCalledTimes(2);
  });

  vaultIt('marks the reference in the menu, disabled, rather than offering it again', async () => {
    const onSetAsReference = jest.fn();
    await card({ onSetAsReference, referenceActivityId: 'a1' });

    await openMenu();
    expect(menuLabels()).toEqual(['sections.legendReference']);
    await fireEvent.press(screen.getByLabelText('sections.legendReference'));
    expect(onSetAsReference).not.toHaveBeenCalled();
    expect(row().props.accessibilityActions).toBeUndefined();
  });

  vaultIt('draws nothing under the row without handlers or a map card', async () => {
    await card();
    expect(screen.queryByTestId('selected-attempt-menu')).toBeNull();
    expect(screen.queryByTestId('selected-attempt-compare')).toBeNull();
    expect(screen.queryByTestId('selected-attempt-show-on-map')).toBeNull();
  });

  vaultIt(
    'has no button role or chevron on this activity, which still offers its menu',
    async () => {
      const onExcludeActivity = jest.fn();
      await card({ thisActivityId: 'a1', onExcludeActivity });

      expect(row().props.accessibilityRole).not.toBe('button');
      expect(screen.queryByTestId('selected-attempt-chevron')).toBeNull();
      expect(screen.getByTestId('selected-attempt-this-activity')).toBeTruthy();
      dispatch('exclude');
      expect(onExcludeActivity).toHaveBeenCalledWith('a1');
      await openMenu();
      expect(menuLabels()).toEqual(['sections.attemptExclude']);
    }
  );

  vaultIt('lists the laps in the menu for an attempt that lapped the section', async () => {
    const onOpenLaps = jest.fn();
    await card({ attempt: { ...ATTEMPT, lapCount: 3 }, onOpenLaps });

    await openMenu();
    await fireEvent.press(screen.getByLabelText(/sections\.lapsCount/));
    expect(onOpenLaps).toHaveBeenCalledWith('a1');
  });

  vaultIt('offers no laps for an attempt that crossed once', async () => {
    await card({ attempt: { ...ATTEMPT, lapCount: 1 }, onOpenLaps: jest.fn() });
    expect(screen.queryByTestId('selected-attempt-menu')).toBeNull();
  });

  vaultIt('keeps Compare as a button, disabled when it is the compared attempt', async () => {
    const onCompare = jest.fn();
    await card({ onCompare });
    await fireEvent.press(screen.getByTestId('selected-attempt-compare'));
    expect(onCompare).toHaveBeenCalledWith('a1');
    await screen.unmount();

    await card({ onCompare, comparedActivityId: 'a1' });
    expect(screen.getByTestId('selected-attempt-compare')).toBeDisabled();
  });
});
