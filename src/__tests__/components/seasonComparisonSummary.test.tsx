/**
 * The season comparison card's summary and tooltip: which series each value
 * belongs to, the change between the years, and what it says about a range the
 * device never downloaded.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RangeCoverage } from 'veloqrs';

import ChartDataSheet from '@/app/sheets/chart-data';
import { SeasonComparison } from '@/features/stats/components/SeasonComparison';
import { layout, typography, verdictColor } from '@/theme';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { capturePans, scrub, scrubPan } from '../__shared__/chartScrub';
import { fitnessScreenRead } from '../__shared__/fitnessScreenRead';
import { WithScreenRead } from '../__shared__/withScreenRead';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
const mockPush = jest.fn();
let mockParams: { request?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
/** Wednesday 17 June 2026, the clock each test sets in local time. */
const YEAR = 2026;

function month(year: number, m: number, hours: number) {
  return {
    year,
    month: m,
    stats: { count: 1, totalDuration: hours * 3600, totalDistance: 1000, totalTss: 10 },
  };
}

/** Sums the monthly fixture over the months that start inside a window, as the engine would for whole months. */
function periodFrom(rows: ReturnType<typeof month>[], startTs: number, endTs: number) {
  const inside = rows.filter((r) => {
    const first = Date.UTC(r.year, r.month - 1, 1) / 1000;
    return first >= startTs && first <= endTs;
  });
  const sum = (key: 'totalDuration' | 'totalDistance' | 'totalTss') =>
    inside.reduce((acc, r) => acc + r.stats[key], 0);
  return {
    count: inside.length,
    totalDuration: sum('totalDuration'),
    totalDistance: sum('totalDistance'),
    totalTss: sum('totalTss'),
  };
}

const DEFAULT_ROWS = [month(YEAR - 1, 1, 2), month(YEAR, 1, 4)];
let rows = DEFAULT_ROWS;

function setRows(next: typeof DEFAULT_ROWS) {
  rows = next;
}

/** The first instant of the periods the device holds only part of. */
let owedFrom: number[] = [];

const engine = {
  getFitnessScreenData: fitnessScreenRead({
    months: () => rows,
    period: (startTs, endTs) => periodFrom(rows, startTs, endTs),
    coverage: (startTs) =>
      owedFrom.includes(startTs) ? RangeCoverage.NotFetched : RangeCoverage.Loaded,
  }),
  rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
  subscribe: jest.fn(() => () => {}),
};

let client: QueryClient;

let pans: ReturnType<typeof capturePans>;

function renderCard() {
  pans = capturePans();
  return render(
    <QueryClientProvider client={client}>
      <WithScreenRead>{(training) => <SeasonComparison training={training} />}</WithScreenRead>
    </QueryClientProvider>
  );
}

/** Long-press the first month, which opens the tooltip on January. */
async function scrubJanuary() {
  const chart = screen.getByTestId('season-chart-surface');
  await act(async () => {
    await fireEvent(chart!, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } });
  });
  await scrub(scrubPan(pans), 10);
}

beforeEach(() => {
  jest.clearAllMocks();
  // Local noon, so the date is the 17th in every zone; the suite's UTC instant is the 18th east of UTC+12.
  jest.setSystemTime(new Date(2026, 5, 17, 12));
  rows = DEFAULT_ROWS;
  owedFrom = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
    engine as unknown as ReturnType<typeof getEngine>
  );
});

afterEach(() => {
  client.clear();
  jest.restoreAllMocks();
});

describe('SeasonComparison series', () => {
  vaultIt('names each series once, beside its colour, with no separate legend row', async () => {
    await renderCard();

    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    const previousDot = screen.getByTestId('season-summary-dot-previous');
    const currentDot = screen.getByTestId('season-summary-dot-current');
    expect(screen.getAllByText('2025')).toHaveLength(1);
    expect(screen.getAllByText('2026')).toHaveLength(1);
    expect(previousDot).toBeTruthy();
    expect(currentDot).toBeTruthy();
    expect(screen.queryByText('stats.previous')).toBeNull();
    expect(screen.queryByText('stats.current')).toBeNull();
  });

  vaultIt('draws the series dots round, the mark every other series key uses', async () => {
    await renderCard();

    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    for (const id of ['season-summary-dot-previous', 'season-summary-dot-current']) {
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style).borderRadius).toBe(
        layout.borderRadiusFull
      );
    }
  });

  vaultIt('draws the tooltip dots round beside each year', async () => {
    await renderCard();
    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    await scrubJanuary();

    for (const id of ['season-tooltip-dot-previous', 'season-tooltip-dot-current']) {
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style).borderRadius).toBe(
        layout.borderRadiusFull
      );
    }
  });
});

describe('SeasonComparison year totals', () => {
  vaultIt(
    'draws each year as a stat tile, its value over the year in the stats label role',
    async () => {
      await renderCard();

      await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
      expect(screen.getByTestId('season-summary-current-value')).toHaveTextContent('4h');
      expect(screen.getByTestId('season-summary-previous-value')).toHaveTextContent('2h');
      const year = StyleSheet.flatten(screen.getByText(String(YEAR)).props.style);
      expect(year.textTransform).toBe(typography.statsLabel.textTransform);
      expect(screen.getByLabelText(`${YEAR}, 4h`)).toBeTruthy();
    }
  );

  vaultIt('draws the scrubbed month the same way', async () => {
    await renderCard();
    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    await scrubJanuary();

    expect(screen.getByTestId('season-tooltip-current-value')).toHaveTextContent('4h');
    expect(screen.getByLabelText(`${YEAR - 1}, 2h`)).toBeTruthy();
  });
});

describe('SeasonComparison month letters', () => {
  vaultIt('caps the twelve letters, which share the chart width in one row', async () => {
    await renderCard();

    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    const letters = screen.getAllByTestId(/^season-month-label-/);
    expect(letters).toHaveLength(12);
    for (const letter of letters) {
      expect(letter.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
    }
  });
});

describe('SeasonComparison change between years', () => {
  it('states the change against a baseline', async () => {
    await renderCard();

    await waitFor(() => expect(screen.getByText('+100%')).toBeTruthy());
  });

  it('prints a year level with last year as 0% on the neutral rung', async () => {
    setRows([month(YEAR - 1, 1, 4), month(YEAR, 1, 4)]);

    await renderCard();

    const change = await waitFor(() => screen.getByText('0%'));
    expect(StyleSheet.flatten(change.props.style).color).toBe(verdictColor('neutral', false));
    expect(screen.queryByText('+0%')).toBeNull();
  });

  it('prints a fall that rounds to nothing as 0% on the neutral rung, not -0%', async () => {
    setRows([month(YEAR - 1, 1, 100.3), month(YEAR, 1, 100)]);

    await renderCard();

    const change = await waitFor(() => screen.getByText('0%'));
    expect(StyleSheet.flatten(change.props.style).color).toBe(verdictColor('neutral', false));
    expect(screen.queryByText('-0%')).toBeNull();
  });

  it('states no change when last year is empty', async () => {
    setRows([month(YEAR, 1, 4)]);

    await renderCard();

    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    expect(screen.getByText('0h')).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('states no change in the tooltip for a month empty last year', async () => {
    setRows([month(YEAR - 1, 3, 2), month(YEAR, 1, 4)]);

    await renderCard();
    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    await scrubJanuary();

    expect(screen.getByTestId('season-tooltip')).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  vaultIt('names both years beside their values in the tooltip', async () => {
    await renderCard();
    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    await scrubJanuary();

    expect(screen.getByTestId('season-tooltip')).toBeTruthy();
    expect(screen.getByText(String(YEAR - 1))).toBeTruthy();
    expect(screen.getByText(String(YEAR))).toBeTruthy();
  });

  it('prints no change for a last year the device holds only part of', async () => {
    setRows([month(YEAR - 1, 1, 2), month(YEAR, 1, 4)]);
    owedFrom = [Date.UTC(YEAR - 1, 0, 1) / 1000];

    await renderCard();

    await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
    expect(screen.getByText('2h')).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
    await scrubJanuary();
    expect(screen.getByTestId('season-tooltip')).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('states the change in the tooltip for a month with a baseline', async () => {
    setRows([month(YEAR - 1, 1, 4), month(YEAR, 1, 2)]);

    await renderCard();
    await waitFor(() => expect(screen.getByText('2h')).toBeTruthy());
    await scrubJanuary();

    expect(screen.getByText('-50%')).toBeTruthy();
  });
});

describe('SeasonComparison over a range never downloaded', () => {
  it('says the two years are not downloaded rather than empty', async () => {
    setRows([]);
    engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.NotFetched);

    await renderCard();

    await waitFor(() => expect(screen.getByText('stats.rangeNotDownloaded')).toBeTruthy());
    expect(screen.queryByText('stats.noActivityData')).toBeNull();
  });

  it('keeps the empty state for two years the census says are empty', async () => {
    setRows([]);
    engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.Empty);

    await renderCard();

    await waitFor(() => expect(screen.getByText('stats.noActivityData')).toBeTruthy());
    expect(screen.queryByText('stats.rangeNotDownloaded')).toBeNull();
  });

  vaultIt('adds a quiet line when part of the two years is not downloaded', async () => {
    engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.NotFetched);

    await renderCard();

    await waitFor(() => expect(screen.getByTestId('season-comparison-partial')).toBeTruthy());
  });

  vaultIt('asks the census about 1 January last year through today', async () => {
    await renderCard();

    await waitFor(() => expect(engine.rangeCoverage).toHaveBeenCalled());
    expect(engine.rangeCoverage).toHaveBeenCalledWith(`${YEAR - 1}-01-01`, `${YEAR}-06-17`);
  });
});

describe('SeasonComparison in the app language', () => {
  beforeAll(async () => {
    await initialiseI18n();
    await changeLanguage('ja');
  });
  afterAll(async () => {
    await changeLanguage('en-US');
  });

  vaultIt('names the months in that language', async () => {
    await renderCard();
    await waitFor(() => expect(screen.getByText('1月')).toBeTruthy());
    await scrubJanuary();

    expect(screen.getAllByText('1月').length).toBeGreaterThanOrEqual(2);
  });
});

describe('SeasonComparison read without seeing it', () => {
  beforeAll(async () => {
    await initialiseI18n();
    await changeLanguage('en-GB');
  });

  vaultIt('speaks both years month by month, this year only up to its current month', async () => {
    setRows([month(YEAR - 1, 1, 2), month(YEAR - 1, 12, 6), month(YEAR, 1, 4), month(YEAR, 6, 3)]);
    await renderCard();
    await waitFor(() => expect(screen.getByText('7h')).toBeTruthy());

    const plot = screen.getByTestId('season-chart-plot');
    expect(plot.props.accessibilityRole).toBe('image');
    expect(plot.props.accessibilityLabel).toBe(
      'Year comparison, Hours. 2025, Jan to Dec: latest 6 h, range 0 h to 6 h, average 0.7 h. ' +
        '2026, Jan to Jun: latest 3 h, range 0 h to 4 h, average 1.2 h'
    );

    await fireEvent.press(screen.getByTestId('season-chart-plot-show-data'));
    const call = mockPush.mock.calls.at(-1)?.[0];
    expect(call?.pathname).toBe('sheets/chart-data');
    mockParams = { request: call.params.request };
    await render(<ChartDataSheet />);
    expect(screen.getAllByTestId(/^chart-data-row-/)).toHaveLength(12);
  });
});
