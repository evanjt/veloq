/**
 * Scenario: the wellness trends card on the fitness tab follows the screen's
 * one range, owns its smoothing window, and its read can fail while the other
 * cards read their own.
 *
 * Expected behaviour: the smoothing chip sits in the card's header and the
 * card draws no range pills of its own; the chip names the window in force on
 * the range, Auto resolved, and the chip and chart wait for the stored choice
 * before they draw; the chip opens the sheet with the current window and range,
 * a chosen preset becomes the chart's window and is kept on the device, and a
 * dismissed sheet leaves it unchanged; until the chart is drawn, or while its
 * read is cold, the card holds the height of the four rows a typical library
 * draws with a shimmer and no spinner; a failed read is named inside the card
 * with a Retry.
 */
import React from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RangeCoverage } from 'veloqrs';

import { WellnessTrendsCard } from '@/features/fitness/components/sections/WellnessTrendsCard';
import { WELLNESS_SMOOTHING_KEY } from '@/features/fitness/lib/wellnessSmoothingPreference';
import { signalRestoreCompleted } from '@/shared/storage/restoreSignal';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { answerSheet } from '../__shared__/answerSheet';

const mockPush = jest.fn();
const mockParams: { request?: string } = {};
const mockChartWindows: unknown[] = [];

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'MaterialCommunityIcons');
jest.mock('@/features/wellness', () => {
  const { View } = require('react-native');
  return {
    WELLNESS_ROW_MIN_HEIGHT: jest.requireActual('@/features/wellness/lib/wellnessRow')
      .WELLNESS_ROW_MIN_HEIGHT,
    useWellnessSource: () => undefined,
    WellnessTrendsChart: ({ smoothingWindow }: { smoothingWindow: unknown }) => {
      mockChartWindows.push(smoothingWindow);
      return <View testID="wellness-chart-canvas" />;
    },
  };
});

const onRetry = jest.fn();

function renderCard(props: Partial<React.ComponentProps<typeof WellnessTrendsCard>> = {}) {
  return render(
    <WellnessTrendsCard
      wellness={[]}
      coverage={RangeCoverage.Loaded}
      timeRange="3m"
      drawn
      isLoading={false}
      held={false}
      readError={undefined}
      onRetry={onRetry}
      {...props}
    />
  );
}

const chartWindow = () => mockChartWindows.at(-1);

beforeEach(async () => {
  mockPush.mockClear();
  onRetry.mockClear();
  mockChartWindows.length = 0;
  await AsyncStorage.clear();
});

describe('wellness trends card controls', () => {
  it('opens the smoothing sheet with the current window and range, and applies the chosen preset', async () => {
    await renderCard();
    await screen.findByTestId('wellness-smoothing-button');
    expect(chartWindow()).toBe('auto');
    void fireEvent.press(screen.getByTestId('wellness-smoothing-button'));
    expect(mockPush.mock.calls[0][0].pathname).toBe('sheets/smoothing');
    mockParams.request = mockPush.mock.calls[0][0].params.request;
    const sheet = await renderHook(() => useSheetRequest<'sheets/smoothing'>());
    expect(sheet.result.current.input).toEqual({ window: 'auto', timeRange: '3m' });
    await act(() => sheet.result.current.resolve(14));
    await sheet.unmount();
    await act(async () => {});
    expect(chartWindow()).toBe(14);
    await expect(AsyncStorage.getItem(WELLNESS_SMOOTHING_KEY)).resolves.toBe('14');
  });

  it('leaves the window unchanged when the sheet is dismissed', async () => {
    await renderCard();
    await screen.findByTestId('wellness-smoothing-button');
    void fireEvent.press(screen.getByTestId('wellness-smoothing-button'));
    await answerSheet(mockPush, mockParams, null);
    await act(async () => {});
    expect(chartWindow()).toBe('auto');
    await expect(AsyncStorage.getItem(WELLNESS_SMOOTHING_KEY)).resolves.toBeNull();
  });
});

describe('wellness trends card after a restore', () => {
  it('reads the restored window without a remount', async () => {
    await renderCard({ timeRange: '1m' });
    await screen.findByTestId('wellness-smoothing-button');
    expect(chartWindow()).toBe('auto');
    await AsyncStorage.setItem(WELLNESS_SMOOTHING_KEY, '14');
    await act(async () => {
      signalRestoreCompleted();
    });
    expect(chartWindow()).toBe(14);
    expect(
      within(screen.getByTestId('wellness-smoothing-button')).getByText(
        'wellness.smoothingChip:{"count":14}'
      )
    ).toBeTruthy();
  });
});

describe('wellness trends card smoothing chip', () => {
  it('names the window in force for the range, Auto resolved', async () => {
    await renderCard({ timeRange: '3m' });
    expect(
      within(await screen.findByTestId('wellness-smoothing-button')).getByText(
        'wellness.smoothingChip:{"count":7}'
      )
    ).toBeTruthy();
  });

  it('shows the window the athlete chose on an earlier visit', async () => {
    await AsyncStorage.setItem(WELLNESS_SMOOTHING_KEY, '14');
    await renderCard({ timeRange: '1m' });
    expect(
      within(await screen.findByTestId('wellness-smoothing-button')).getByText(
        'wellness.smoothingChip:{"count":14}'
      )
    ).toBeTruthy();
    expect(chartWindow()).toBe(14);
  });
});

describe('wellness trends card with its read failing', () => {
  it('retries the wellness read from inside the card', async () => {
    await renderCard({ wellness: undefined, readError: { tag: 'Database' } });
    await fireEvent.press(screen.getByText('common.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
