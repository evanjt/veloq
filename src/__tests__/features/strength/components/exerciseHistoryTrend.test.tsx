/**
 * Scenario: an exercise's history drew its estimated one-rep max as a bare
 * line with no axis, no dates and no readout, under a native title and a
 * second in-body headline that both named the screen.
 *
 * Expected behaviour: the trend is the shared scrubbable chart, with value
 * ticks in the athlete's weight unit, the newest estimate as its readout and
 * no area under the line. The native title is the exercise's name, and no
 * headline in the body repeats it.
 */

import React from 'react';
import { View } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import { formatEpochDayUtc } from '@/shared/format/format';
import { CurveChart } from '@/shared/charts';
import ExerciseDetailScreen from '@/features/strength/components/ExerciseDetailScreen';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: require('@/__tests__/__shared__/nativeHeaderStandIn').Stack,
  router: { push: jest.fn(), canGoBack: () => true, back: jest.fn() },
  useLocalSearchParams: () => ({ category: '7' }),
}));

const mockOpenExplainer = jest.fn();
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));

let mockMetric = true;
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => mockMetric,
}));

const DAY = 86_400;
const START = Date.UTC(2026, 2, 2) / 1000;

let mockDetail: unknown = null;
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQuery: () => ({
    data: mockDetail,
    isLoading: mockDetail == null,
    isError: false,
    error: null,
    refetch: jest.fn(),
  }),
}));

function detail(estimates: number[]) {
  return {
    exerciseCategory: 7,
    exerciseName: 'Kettlebell swing',
    sessions: estimates.map((estimate, i) => ({
      activityId: `swing-${i}`,
      activityName: `Garage circuit ${i}`,
      date: START + i * 9 * DAY,
      bestSet: { repetitions: 10, weightKg: 24 },
      estimatedOneRepMaxKg: estimate,
    })),
    records: {
      bestSet: {
        activityId: 'swing-1',
        activityName: 'Garage circuit 1',
        date: START + 9 * DAY,
        bestSet: { repetitions: 10, weightKg: 24 },
        estimatedOneRepMaxKg: estimates[1] ?? null,
      },
      oneRepMax: { activityId: 'swing-1', date: START + 9 * DAY, value: 33.6 },
      bestVolume: { activityId: 'swing-0', date: START, value: 480 },
    },
  };
}

async function layout() {
  const measured = screen.UNSAFE_getAllByType(View).filter((node) => node.props.onLayout);
  await act(async () => {
    for (const node of measured) {
      await fireEvent(node, 'layout', { nativeEvent: { layout: { width: 320, height: 150 } } });
    }
  });
}

describe('the exercise history trend', () => {
  beforeEach(() => {
    mockDetail = detail([30, 33.6]);
    mockMetric = true;
  });

  it('labels its value axis in kilograms and reads out the newest estimate', async () => {
    await render(<ExerciseDetailScreen />);
    await layout();

    expect(screen.UNSAFE_getAllByType(CurveChart)).toHaveLength(1);
    expect(screen.getByTestId('insight-series-axis-top').props.children).toMatch(/\d kg$/);
    expect(screen.getByTestId('insight-series-readout-value').props.children).toBe('33.6 kg');
  });

  it('labels its value axis in pounds for an imperial athlete', async () => {
    mockMetric = false;
    await render(<ExerciseDetailScreen />);
    await layout();

    expect(screen.getByTestId('insight-series-axis-top').props.children).toMatch(/\d lbs$/);
    expect(screen.getByTestId('insight-series-readout-value').props.children).toBe('74.1 lbs');
  });

  it('shows the records strip with each best and the day it was set', async () => {
    mockDetail = detail([30, 33.6, 28]);
    await render(<ExerciseDetailScreen />);

    expect(screen.getByTestId('exercise-record-best-set-value')).toHaveTextContent(
      '24 kg · strength.repsCount'
    );
    expect(screen.getByTestId('exercise-record-one-rep-max-value')).toHaveTextContent('33.6 kg');
    expect(screen.getByTestId('exercise-record-best-volume-value')).toHaveTextContent('480 kg');
    expect(screen.getByTestId('exercise-record-best-volume-date').props.children).toBe(
      formatEpochDayUtc(START)
    );
    expect(screen.getByTestId('exercise-record-one-rep-max-date').props.children).toBe(
      formatEpochDayUtc(START + 9 * DAY)
    );
  });

  it('leaves the one-rep max cell out while the newest estimate is the record', async () => {
    await render(<ExerciseDetailScreen />);

    expect(screen.queryByTestId('exercise-record-one-rep-max-value')).toBeNull();
    expect(screen.getByTestId('exercise-record-best-set-value')).toBeTruthy();
    expect(screen.getByTestId('exercise-record-best-volume-value')).toBeTruthy();
  });

  it('holds the Epley method behind the info button beside the chart title', async () => {
    await render(<ExerciseDetailScreen />);

    expect(screen.queryByText('strength.epleyMethod')).toBeNull();

    fireEvent.press(screen.getByTestId('exercise-one-rep-max-info'));

    expect(mockOpenExplainer).toHaveBeenCalledWith({
      title: 'strength.estimatedOneRepMax',
      body: 'strength.epleyMethod',
    });
  });

  it('shows no records strip when the engine found no records', async () => {
    mockDetail = {
      ...(detail([30, 33.6]) as object),
      records: { bestSet: null, oneRepMax: null, bestVolume: null },
    };
    await render(<ExerciseDetailScreen />);

    expect(screen.queryByTestId('exercise-records')).toBeNull();
  });

  it('places the sessions on their dates and draws no area under the line', async () => {
    await render(<ExerciseDetailScreen />);

    const chart = screen.UNSAFE_getByType(CurveChart);
    expect(chart.props.data.map((d: { x: number }) => d.x)).toEqual([START, START + 9 * DAY]);
    expect(chart.props.area).toBe(false);
  });

  vaultIt(
    'titles the native header with the exercise and repeats it nowhere in the body',
    async () => {
      await render(<ExerciseDetailScreen />);

      const header = screen.getByTestId('native-header');
      expect(within(header).getByRole('header').props.children).toBe('Kettlebell swing');
      expect(screen.getAllByText('Kettlebell swing')).toHaveLength(1);
    }
  );

  vaultIt('falls back to the screen name while the history is still loading', async () => {
    mockDetail = null;
    await render(<ExerciseDetailScreen />);

    const header = screen.getByTestId('native-header');
    expect(within(header).getByRole('header').props.children).toBe('strength.history');
  });

  vaultIt('states the change since the first estimate under the newest value', async () => {
    mockDetail = {
      ...(detail([30, 33.6]) as object),
      oneRepMaxChange: { sinceDate: START, changeKg: 3.6 },
    };
    await render(<ExerciseDetailScreen />);

    expect(screen.getByTestId('insight-series-readout-value').props.children).toBe('33.6 kg');
    expect(screen.getByTestId('insight-series-change').props.children).toBe(
      'strength.oneRepMaxChange'
    );
  });

  vaultIt('states no change when the engine gives none', async () => {
    await render(<ExerciseDetailScreen />);

    expect(screen.queryByTestId('insight-series-change')).toBeNull();
  });

  vaultIt('draws no trend for a single estimate', async () => {
    mockDetail = detail([30]);
    await render(<ExerciseDetailScreen />);

    expect(screen.UNSAFE_queryAllByType(CurveChart)).toHaveLength(0);
    expect(screen.getByText(/Garage circuit 0/)).toBeTruthy();
  });
});

describe('the exercise history session list', () => {
  beforeEach(() => {
    mockDetail = detail([30, 33.6, 28]);
    mockMetric = true;
  });

  // Scenario: three sessions, each row once restated its best set and its one-rep max.
  // Expected behaviour: one titled group holds one navigate row per session, titled with its
  // date and activity, with the best set as the trailing value. The estimate appears in the
  // chart and the records strip only.
  vaultIt('lists every session as a row in one group, each naming its best set once', async () => {
    await render(<ExerciseDetailScreen />);

    const group = screen.getByTestId('exercise-sessions');
    expect(within(group).getAllByRole('button')).toHaveLength(3);
    expect(screen.getByTestId('exercise-session-swing-2-best-set').props.children).toBe(
      '24 kg · strength.repsCount'
    );
    expect(screen.getByText(`${formatEpochDayUtc(START)} · Garage circuit 0`)).toBeTruthy();
    expect(screen.getAllByText(/strength\.bestSet/)).toHaveLength(1);
    expect(screen.getAllByText(/strength\.estimatedOneRepMax/).length).toBeLessThanOrEqual(2);
  });
});
