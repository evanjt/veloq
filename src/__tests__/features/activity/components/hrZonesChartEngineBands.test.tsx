/**
 * Scenario: the saved activity chart built its bands and bucketed the stream in
 * TypeScript, from sport settings it read itself.
 * Expected behaviour: it draws exactly the bands and times the activity detail
 * read resolved.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import { HRZonesChart } from '@/features/activity/components/HRZonesChart';
import { typography } from '@/theme';
import { FfiMaxHrSource } from 'veloqrs';
import { navigateTo } from '@/shared/app/navigation';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: jest.fn(),
}));

const bands = [
  { zone: 1, minBpm: 0, maxBpm: 140, seconds: 90, percent: 75, share: 75 },
  { zone: 2, minBpm: 140, maxBpm: 155, seconds: 30, percent: 25, share: 25 },
  { zone: 3, minBpm: 155, maxBpm: 170, seconds: 0, percent: 0, share: 0 },
  { zone: 4, minBpm: 170, maxBpm: 185, seconds: 0, percent: 0, share: 0 },
  { zone: 5, minBpm: 185, maxBpm: 200, seconds: 0, percent: 0, share: 0 },
];

it('renders the engine bands and times as given', async () => {
  const { getByText, queryByText } = await render(<HRZonesChart hrZones={bands} maxHR={200} />);

  expect(getByText('Z1')).toBeTruthy();
  expect(getByText('75%')).toBeTruthy();
  expect(getByText('25%')).toBeTruthy();
  expect(getByText('0-140 bpm')).toBeTruthy();
  expect(getByText('140-155 bpm')).toBeTruthy();
  expect(getByText('185-200 bpm')).toBeTruthy();
  expect(queryByText('Z6')).toBeNull();
});

vaultIt('shows the placeholder when the engine has no zone time', async () => {
  const { getByText } = await render(<HRZonesChart hrZones={[]} maxHR={200} />);
  expect(getByText('activity.noHeartRateData')).toBeTruthy();
});

vaultIt('shows zone time with heart rate beside a different moving time', async () => {
  const differingBands = [
    { ...bands[0], seconds: 3000 },
    { ...bands[1], seconds: 985 },
  ];
  // The engine totals the seconds across the bands, and the card prints its total.
  const { getByText, queryByText, getByRole } = await render(
    <HRZonesChart hrZones={differingBands} maxHR={200} hrZoneSeconds={3985} />
  );

  // The total is written in hours and minutes. Moving time is the peek's line
  // alone, so the card carries no second copy of it. A row draws its time as a
  // clock and speaks it in words.
  expect(getByText('activity.hrZoneTotal:{"duration":"1 h 6 min"}')).toBeTruthy();
  expect(queryByText(/activity\.movingTime/)).toBeNull();
  expect(getByText('50:00')).toBeTruthy();
  expect(getByRole('image').props.accessibilityLabel).toContain('Z1 0-140 bpm 50 min (75%)');
});

vaultIt(
  'keeps Show data in the header of a card that leads the sheet, with no row under the zones',
  async () => {
    const { getByTestId, getAllByRole } = await render(
      <HRZonesChart hrZones={bands} maxHR={200} leadsCard />
    );

    expect(
      within(getByTestId('hr-zones-header')).getByRole('button', { name: 'charts.showData' })
    ).toBeTruthy();
    expect(getAllByRole('button', { name: 'charts.showData' })).toHaveLength(1);
  }
);

it('opens the threshold settings from the hint that says where to set max HR', async () => {
  const { getByText } = await render(
    <HRZonesChart hrZones={bands} maxHR={190} maxHrSource={FfiMaxHrSource.Default} />
  );

  fireEvent.press(getByText('activity.zoneMaxDefaultHint'));

  expect(navigateTo).toHaveBeenCalledWith('/athlete-thresholds');
});

vaultIt('titles the card as a header in the card title role, with the max HR beside it', () => {
  const { getByRole, getByText } = render(
    <HRZonesChart hrZones={bands} maxHR={200} maxHrSource={FfiMaxHrSource.SportSettings} />
  );

  const title = getByRole('header', { name: 'activity.timeInHRZones' });
  const style = StyleSheet.flatten(title.props.style);
  expect(style.fontSize).toBe(typography.cardTitle.fontSize);
  expect(style.fontWeight).toBe(typography.cardTitle.fontWeight);
  expect(getByText('activity.zoneMaxFromSettings:{"value":200}')).toBeTruthy();
});
