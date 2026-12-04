/**
 * Scenario: an activity opens with its stats grid closed behind one "All figures"
 * disclosure, so the page shows its point first.
 * Expected behaviour: the disclosure starts closed and its figures are not in the
 * tree; opening it lists every figure the stats hook produces, each exactly once.
 */

import React from 'react';
import { fireEvent, render, renderHook } from '@testing-library/react-native';

import { InsightfulStats } from '@/features/activity/components/stats/InsightfulStats';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';

import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

const ride = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  weatherTemp: 30,
  windSpeed: 5,
  avgHr: 150,
  hasWeather: true,
  trainingLoad: 100,
});

describe('the All figures disclosure', () => {
  it('starts closed, with its figures out of the tree', async () => {
    const card = await render(<InsightfulStats activity={ride} />);
    expect(card.getByTestId('activity-all-figures').props.accessibilityState).toEqual({
      expanded: false,
    });
    expect(card.queryByTestId('activity-stats-grid')).toBeNull();
    expect(card.queryByText('metrics.trainingLoad')).toBeNull();
  });

  it('lists every figure once when opened', async () => {
    const { result } = await renderHook(() => useActivityStats({ activity: ride, isMetric: true }));
    expect(result.current.stats.length).toBeGreaterThan(1);

    const card = await render(<InsightfulStats activity={ride} />);
    fireEvent.press(card.getByTestId('activity-all-figures'));
    expect(card.getByTestId('activity-all-figures').props.accessibilityState).toEqual({
      expanded: true,
    });

    for (const stat of result.current.stats) {
      expect(card.getAllByText(stat.title)).toHaveLength(1);
    }
  });
});
