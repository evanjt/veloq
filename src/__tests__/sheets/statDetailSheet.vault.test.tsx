/**
 * Scenario: an athlete taps a stat card on the activity screen.
 *
 * Expected behaviour: the stat detail opens as a sheet route that carries the tapped stat as its
 * input, shows that stat's value, title and details, and returns nothing. Swiping it away
 * leaves the activity screen as it was.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import { InsightfulStats } from '@/features/activity/components/stats/InsightfulStats';
import StatDetailSheet from '@/app/sheets/stat-detail';

import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

const activity = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  trainingLoad: 100,
});
const impact = {
  fitness: 100 / 42,
  fatigue: 100 / 7,
  form: 100 / 42 - 100 / 7,
  fitnessDays: 42,
  fatigueDays: 7,
};

beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockParams = {};
});

describe('the stat detail sheet', () => {
  it('opens as a route when a stat card is tapped, without drawing its own overlay', async () => {
    const card = await render(<InsightfulStats activity={activity} fitnessImpact={impact} />);
    fireEvent.press(card.getByTestId('activity-all-figures'));
    expect(mockPush).not.toHaveBeenCalled();
    await fireEvent.press(card.getByText('metrics.trainingLoad'));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush.mock.calls[0][0]).toMatchObject({ pathname: 'sheets/stat-detail' });
    expect(card.queryByTestId('stat-detail-sheet')).toBeNull();
  });

  it('shows the tapped stat in the route', async () => {
    const card = await render(<InsightfulStats activity={activity} fitnessImpact={impact} />);
    fireEvent.press(card.getByTestId('activity-all-figures'));
    await fireEvent.press(card.getByText('metrics.trainingLoad'));
    mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
    await render(<StatDetailSheet />);
    const sheet = within(screen.getByTestId('stat-detail-sheet'));
    expect(sheet.getByText('metrics.trainingLoad')).toBeTruthy();
    expect(sheet.getByText('activity.stats.fitnessImpact')).toBeTruthy();
    expect(sheet.getByText('+2.4 CTL, +14.3 ATL, -11.9 TSB')).toBeTruthy();
  });

  it('shows nothing and goes back when its request is unknown', async () => {
    mockParams = { request: 'sheet-unknown' };
    await render(<StatDetailSheet />);
    expect(screen.queryByTestId('stat-detail-sheet')).toBeNull();
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
