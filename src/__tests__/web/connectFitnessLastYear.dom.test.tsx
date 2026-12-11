/**
 * @jest-environment jsdom
 *
 * Scenario: the fitness page over all time, and over a range with last year switched on.
 *
 * Expected behaviour: the strip draws a mark for each activity of the page's own period, even
 * when it is older than the screen read's spans. With last year on, the chart carries the earlier
 * year's fitness and form as two more lines under the same days, named by their years, and the
 * switch writes `lastYear` into the choices. With it off the chart has three lines.
 */

import { fireEvent, screen } from '@testing-library/react';

import { fitnessChoices } from '../../../web/connect/dashboard';
import { FitnessPane } from '../../../web/connect/pages/FitnessPane';
import { activityColumns } from '../__shared__/connectActivityColumns';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { figure?: string; year?: string }) =>
      options?.figure ? `${options.figure} ${options.year}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

type Drawn = {
  kind: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
};
const drawn: Drawn[] = [];

jest.mock('../../../web/connect/charts/Chart', () => ({
  Chart: (props: Drawn) => {
    drawn.push(props);
    return null;
  },
}));
jest.mock('../../../web/connect/charts/Curve', () => ({ Curve: () => null }));
jest.mock('../../../web/connect/charts/Lanes', () => ({ Lanes: () => null }));

const day = (date: string, ctl: number) => ({
  date,
  ctl,
  atl: ctl + 5,
  rampRate: 1,
  hrv: null,
  restingHr: null,
  weight: null,
  sleepSecs: null,
});

const wellness = (dates: string[], base: number) => ({
  days: dates.map((date, n) => day(date, base + n)),
  coverage: 'loaded',
  form: dates.map((_, n) => -5 - n),
  formZone: dates.map(() => 'greyZone'),
  formAsPercent: false,
  formZoneEdges: [-30, -10, 5, 25],
});

const read = (data: unknown) => ({
  data,
  loading: false,
  refreshing: false,
  error: null,
  retry: () => {},
});

const route = (query: [string, string][]) => ({ screen: 'fitness', id: null, query });

const marks = read(
  activityColumns([
    {
      activityId: 'old1',
      name: 'Early ride',
      sportType: 'Ride',
      family: 'ride',
      startDateLocal: '2019-05-01T07:00:00',
      movingTime: 3600,
      distance: 30000,
      load: 60,
    },
    {
      activityId: 'old2',
      name: 'Early run',
      sportType: 'Run',
      family: 'run',
      startDateLocal: '2021-06-01T07:00:00',
      movingTime: 1800,
      distance: 6000,
      load: 40,
    },
  ])
);

const mountPane = (
  query: [string, string][],
  panels: Record<string, unknown>,
  onChoose: (next: unknown) => void = () => {}
) => {
  drawn.length = 0;
  window.location.hash = '#/fitness';
  const r = route(query);
  return renderConnect(
    <FitnessPane
      panels={panels as never}
      choices={fitnessChoices(r)}
      onChoose={onChoose as never}
    />
  );
};

const lineChart = () => drawn.filter((chart) => chart.kind === 'line')[0];

describe('the fitness chart over any range', () => {
  it('draws a mark for each activity of an all-time period, none of them in the screen read', () => {
    mountPane([['range', 'allTime']], {
      wellness: read(wellness(['2026-03-01', '2026-03-02'], 50)),
      screen: read({ heatmap: [], loadDots: [], loadTrend: null, months: [], weeklyHours: [] }),
      marks,
    });
    const scatter = drawn.find((chart) => chart.kind === 'scatter');
    expect(scatter?.categories).toHaveLength(2);
    expect(scatter?.series.flatMap((s) => s.values).filter((v) => v !== null)).toEqual([60, 40]);
  });

  vaultIt('draws three lines with last year off', () => {
    mountPane([], { wellness: read(wellness(['2026-03-01', '2026-03-02'], 50)), marks });
    expect(lineChart()?.series).toHaveLength(3);
  });

  it('draws last year as two more lines under the same days, named by their years', () => {
    mountPane([['lastYear', '1']], {
      wellness: read(wellness(['2026-03-01', '2026-03-02'], 50)),
      lastYear: read(wellness(['2025-03-01', '2025-03-02'], 30)),
      marks,
    });
    const chart = lineChart();
    expect(chart?.series.map((s) => s.name)).toEqual([
      'connectPage.facts.fitness 2026',
      'connectPage.fitness.fatigue',
      'connectPage.facts.form 2026',
      'connectPage.facts.fitness 2025',
      'connectPage.facts.form 2025',
    ]);
    expect(chart?.series[0]?.values).toEqual([50, 51]);
    expect(chart?.series[3]?.values).toEqual([30, 31]);
    expect(chart?.series[4]?.values).toEqual([-5, -6]);
  });

  it('writes the switch into the choices', () => {
    const chosen: unknown[] = [];
    mountPane([], { wellness: read(wellness(['2026-03-01'], 50)), marks }, (next) =>
      chosen.push(next)
    );
    fireEvent.click(screen.getByLabelText('connectPage.fitness.lastYear'));
    expect(chosen).toMatchObject([{ lastYear: true }]);
  });
});
