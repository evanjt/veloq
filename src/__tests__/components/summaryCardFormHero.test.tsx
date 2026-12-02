import React from 'react';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { SummaryCard } from '@/features/home/components/SummaryCard';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { SummaryCardSection } from '@/features/settings/components/SummaryCardSection';
import {
  initialiseDashboardPreferences,
  useDashboardPreferences,
} from '@/features/settings/stores/summaryCardPreferences';
import { summaryCardBundle } from '../__shared__/summaryCardBundle';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('@/i18n', () => ({
  i18n: { t: (key: string) => key },
  getCurrentLanguage: () => 'en-GB',
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
jest.mock('@/features/stats', () => ({ usePaceCurve: () => ({ data: undefined }) }));
jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

const DEFAULTS = useDashboardPreferences.getState().summaryCard;
afterEach(() => useDashboardPreferences.setState({ summaryCard: DEFAULTS }));

it('offers Form as a hero in the summary card settings', async () => {
  const tree = await render(<SummaryCardSection />);
  await fireEvent.press(tree.getByRole('button', { name: 'metrics.form' }));
  expect(useDashboardPreferences.getState().summaryCard.heroMetric).toBe('form');
});

vaultIt('greys the hero metric out of the supporting picker', async () => {
  useDashboardPreferences.setState({
    summaryCard: { ...DEFAULTS, heroMetric: 'form', supportingMetrics: ['form', 'ftp'] },
  });
  const tree = await render(<SummaryCardSection />);

  expect(tree.getByRole('switch', { name: 'metrics.form' }).props.accessibilityState).toMatchObject(
    { checked: false, disabled: true }
  );
  expect(tree.getByRole('switch', { name: 'metrics.eftp' }).props.accessibilityState).toMatchObject(
    { checked: true, disabled: false }
  );
});

it('keeps a stored Form hero and draws its value and zone', async () => {
  await AsyncStorage.setItem(
    'dashboard_summary_card',
    JSON.stringify({ ...DEFAULTS, heroMetric: 'form' })
  );
  await initialiseDashboardPreferences();
  const card = summaryCardBundle({
    wellness: { fitness: 40, form: 8, formZone: 'greyZone', formText: '+8' },
  });
  const sparklines = {
    fitness: [39, 40],
    fatigue: [32, 32],
    form: [7, 8],
    formZone: ['greyZone', 'greyZone'],
    formText: ['+7', '+8'],
    hrv: [],
    rhr: [],
    hrvRead: [],
    rhrRead: [],
  };
  const { result } = await renderHook(() =>
    useSummaryCardData(card, { awaitPrecomputed: true, precomputedSparklines: sparklines })
  );
  const tree = await render(<SummaryCard {...result.current} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(result.current.heroMetric).toBe('form');
  expect(tree.getByText('metrics.form')).toBeTruthy();
  expect(tree.getByText('+8')).toBeTruthy();
  expect(tree.getByText(/^formZones\./)).toBeTruthy();
  expect(tree.getByTestId('summary-card-sparkline')).toBeTruthy();

  const scrub = tree.UNSAFE_root.findAll((node) => typeof node.props.onScrub === 'function')[0]
    .props.onScrub;
  await act(() => {
    scrub({
      fitness: 39,
      fatigue: 32,
      form: 7,
      formZone: 'greyZone',
      formText: '+7',
      dateLabel: 'Earlier day',
    });
  });
  expect(tree.getByText('+7')).toBeTruthy();
  expect(tree.queryByText('+8')).toBeNull();

  await act(() => scrub(null));
  await tree.rerender(<SummaryCard {...result.current} showSparkline={false} />);
  expect(tree.getByText('+8')).toBeTruthy();
  expect(tree.getByText(/^formZones\./)).toBeTruthy();
});
