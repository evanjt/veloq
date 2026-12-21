/**
 * Scenario: a screen reader meets a drawn chart. The canvas itself says nothing, so the plot has
 * to carry a sentence and a way to the numbers behind it.
 *
 * Expected behaviour: the plot is one image whose label is the chart's summary, it offers a
 * Show data action and a visible Show data button, and either opens the table sheet with one
 * row per plotted point.
 */

import { AccessibilityInfo } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import ChartDataSheet from '@/app/sheets/chart-data';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { WellnessTrendsChart } from '@/features/wellness/components/WellnessTrendsChart';
import * as formatModule from '@/shared/format/format';
import { initialiseI18n } from '@/i18n';

const mockPush = jest.fn();
let mockParams: { request?: string } = {};

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));
jest.mock('react-native-body-highlighter', () => ({
  ...jest.requireActual('react-native-body-highlighter'),
  __esModule: true,
  default: () => null,
}));
jest.mock('expo-linear-gradient', () => ({
  ...jest.requireActual('expo-linear-gradient'),
  LinearGradient: () => null,
}));
jest.mock('@/theme', () => {
  const real = jest.requireActual('@/theme/colors');
  return {
    ...jest.requireActual('@/theme'),
    bodyDiagram: real.bodyDiagram,
    sequentialRamp: real.sequentialRamp,
    loupeChrome: real.loupeChrome,
  };
});

beforeAll(async () => {
  await initialiseI18n();
});
beforeEach(() => {
  mockPush.mockClear();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
});

async function openThroughButton() {
  await fireEvent.press(screen.getByRole('button', { name: 'Show data' }));
  return openedSheet();
}

async function openedSheet() {
  const call = mockPush.mock.calls.at(-1)?.[0];
  expect(call?.pathname).toBe('sheets/chart-data');
  mockParams = { request: call.params.request };
  await render(<ChartDataSheet />);
  return screen.getAllByTestId(/^chart-data-row-/);
}

describe('a chart can be read without seeing it', () => {
  it("lists each day's own reading in the table, not the smoothed line drawn through it", async () => {
    await render(
      <WellnessTrendsChart
        data={[
          { id: '2026-06-01', hrv: 40 },
          { id: '2026-06-02', hrv: 80 },
          { id: '2026-06-03', hrv: 40 },
        ]}
        timeRange="7d"
        smoothingWindow={3}
      />
    );
    const rows = await openThroughButton();
    expect(rows[1]).toHaveTextContent(/80 ms$/);
    expect(rows[1]).not.toHaveTextContent(/53 ms/);
  });
});

describe('building the reading on demand', () => {
  function days(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      id: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      ctl: 40 + i,
      atl: 48 + i,
    }));
  }

  async function labelCalls(count: number): Promise<number> {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
    const spy = jest.spyOn(formatModule, 'formatShortDate');
    spy.mockClear();
    await render(<FitnessChart data={days(count)} />);
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    screen.unmount();
    return calls;
  }

  it('does not label a day per day shown while no screen reader is on', async () => {
    const few = await labelCalls(10);
    const many = await labelCalls(90);
    expect(many).toBe(few);
  });
});
