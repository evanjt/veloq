/**
 * Scenario: an activity's stats grid sits behind a disclosure and its tiles are cards inside
 * a card.
 * Expected behaviour: every figure the stats hook produces is on the page without a press,
 * each exactly once, and no Card is drawn inside another Card.
 */

import React from 'react';
import { render, renderHook } from '@testing-library/react-native';

import { InsightfulStats } from '@/features/activity/components/stats/InsightfulStats';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import { Card } from '@/shared/ui/Card';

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

describe('the activity stats grid', () => {
  it('lists every figure once without a press, behind no disclosure', async () => {
    const { result } = await renderHook(() => useActivityStats({ activity: ride, isMetric: true }));
    expect(result.current.stats.length).toBeGreaterThan(1);

    const card = await render(<InsightfulStats activity={ride} />);
    expect(card.queryByTestId('activity-all-figures')).toBeNull();
    expect(card.getByTestId('activity-stats-grid')).toBeTruthy();
    for (const stat of result.current.stats) {
      expect(card.getAllByText(stat.title)).toHaveLength(1);
    }
  });

  it('draws no Card inside another Card', async () => {
    const card = await render(<InsightfulStats activity={ride} />);
    const cards = card.UNSAFE_getAllByType(Card);
    expect(cards.length).toBeGreaterThan(1);
    for (const instance of cards) {
      let ancestor = instance.parent;
      while (ancestor) {
        expect(ancestor.type).not.toBe(Card);
        ancestor = ancestor.parent;
      }
    }
  });
});
