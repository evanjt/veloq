import { fireEvent, screen, within } from '@testing-library/react';
import { fitnessChoices, fitnessQuery, type FitnessChoices } from '../../../web/connect/dashboard';
import { FitnessPane } from '../../../web/connect/pages/FitnessPane';
import { activityColumns } from '../__shared__/connectActivityColumns';
import { renderConnect } from '../__shared__/connectMantine';
import { useState } from 'react';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { figure?: string; year?: string }) =>
          options?.figure ? `${options.figure} ${options.year}` : key,
        i18n: { language: 'en-GB' },
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { date?: string }) =>
          options?.date ? `${key} ${options.date}` : key,
        i18n: { language: 'en-GB' },
      }),
    }),
  ])
);

jest.mock('../../../web/connect/charts/Chart', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/charts/Chart', [
    () => ({
      Chart: (props: Drawn) => {
        drawn.push(props);
        return null;
      },
    }),
    () => jest.requireActual('../../../web/connect/charts/Chart'),
  ])
);

// The page's charts load the chart library's ES modules, which the dom project does not transform.
jest.mock('@/shared/charts/curvePath', () => ({
  curveAreaSvg: () => null,
  curveLineSvg: () => null,
}));

jest.mock('../../../web/connect/charts/Curve', () => ({ Curve: () => null }));

jest.mock('../../../web/connect/charts/Lanes', () => ({ Lanes: () => null }));

type Drawn = {
  kind: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
};

const drawn: Drawn[] = [];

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

const dot = (activityId: string, name: string, startDateLocal: string) => ({
  activityId,
  name,
  sportType: 'Ride',
  family: 'ride',
  startDateLocal,
  movingTime: 3600,
  distance: 30000,
  load: 50,
});

const dots = [
  dot('a1', 'Lake loop', '2026-03-01T08:00:00'),
  dot('a2', 'Hill repeats', '2026-03-02T07:00:00'),
  dot('a3', 'Evening spin', '2026-03-02T18:30:00'),
];

const screenData = {
  heatmap: [],
  loadDots: [],
  loadTrend: null,
  months: [],
};

const panels = {
  screen: { data: screenData, loading: false, refreshing: false, error: null, retry: () => {} },
  marks: {
    data: activityColumns(dots),
    loading: false,
    refreshing: false,
    error: null,
    retry: () => {},
  },
};

function Harness({ query = [] }: { query?: [string, string][] }) {
  const route = { screen: 'fitness', id: null, query };
  const [choices, setChoices] = useState<FitnessChoices>(fitnessChoices(route));
  return (
    <>
      <output data-testid="address">{JSON.stringify(fitnessQuery(route, choices).query)}</output>
      <FitnessPane panels={panels} choices={choices} onChoose={setChoices} />
    </>
  );
}

const scatter = (container: HTMLElement) =>
  container.querySelector('#panel-marks-dots svg[role="group"]') as SVGSVGElement;

afterAll(settleVariants);

describe('connectFitnessLastYear', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('../../../web/connect/charts/Chart', 0);
  });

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
});

describe('connectFitnessOpened', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('../../../web/connect/charts/Chart', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * @jest-environment jsdom
   *
   * Scenario: an athlete on the fitness page picks an activity on the load scatter, or arrives from
   * an address that already names the activities of a day.
   *
   * Expected behaviour: the opened activity shows beside the page; a day holding several
   * activities lists every one with a link to its page; close clears the choice.
   */

  beforeEach(() => {
    window.location.hash = '#/fitness';
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  describe('the fitness page opened pane', () => {
    it('shows the activity picked on the load scatter', () => {
      const { container } = renderConnect(<Harness />);
      fireEvent.keyDown(scatter(container), { key: 'ArrowRight' });
      fireEvent.keyDown(scatter(container), { key: 'Enter' });
      const pane = container.querySelector('#detail-pane') as HTMLElement;
      expect(within(pane).getByText('Lake loop')).toBeTruthy();
    });

    it('lists every activity of a day holding several, each linking to its page', () => {
      const { container } = renderConnect(<Harness query={[['open', 'a2,a3']]} />);
      const pane = container.querySelector('#detail-pane') as HTMLElement;
      const hrefs = Array.from(pane.querySelectorAll('a')).map((a) => a.getAttribute('href'));
      expect(hrefs).toEqual(['#/activity/a2', '#/activity/a3']);
    });

    it('closes the pane and clears the choice from the address', () => {
      const { container } = renderConnect(<Harness query={[['open', 'a1']]} />);
      fireEvent.click(screen.getByText('connectPage.fitness.close'));
      expect(container.querySelector('#detail-pane')).toBeNull();
      expect(screen.getByTestId('address').textContent).not.toContain('open');
    });
  });
});
