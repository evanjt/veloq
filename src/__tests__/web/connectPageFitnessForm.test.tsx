/**
 * Scenario: an athlete who reads form as a share of fitness opens the fitness
 * page. The engine sends form per day in that unit, the zone
 * edges and the load line.
 *
 * Expected behaviour: the panes draw exactly what the read sends, with edges
 * the page does not hold, the percent unit on every form figure,
 * and no line of its own over the dots.
 */

import { act, create } from 'react-test-renderer';

import { Chart } from '../../../web/connect/charts/Chart';
import { LoadDots, Tiles, WellnessPanel } from '../../../web/connect/pages/FitnessPane';
import type { Methods } from '../../../web/connect/schema';
import { withKit } from '../__shared__/connectKit';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'en-GB' },
  }),
}));

type Wellness = Methods['fitness.wellness']['result'];
type Screen = Methods['fitness.screen']['result'];

const day = (date: string, ctl: number | null, atl: number | null) => ({
  date,
  ctl,
  atl,
  rampRate: null,
  hrv: null,
  restingHr: null,
  weight: null,
  sleepSecs: null,
  sleepScore: null,
  soreness: null,
  fatigue: null,
  stress: null,
  mood: null,
  motivation: null,
  sportLoad: [],
  source: null,
});

const PERCENT_WELLNESS: Wellness = {
  days: [day('2026-03-01', 80, 60), day('2026-03-02', 100, 70), day('2026-03-03', 0, 10)],
  coverage: 'loaded',
  form: [25, 30, null],
  formZone: ['fresh', 'transition', null],
  formText: ['+25%', '+30%', null],
  tsbText: ['+20', '+30', null],
  fitnessText: ['80', '100', '0'],
  fatigueText: ['60', '70', '10'],
  formAsPercent: true,
  formZoneEdges: [-20, -5, 10, 30],
};

function mount(element: React.ReactElement) {
  let root!: ReturnType<typeof create>;
  act(() => {
    root = create(withKit(element));
  });
  return root;
}

const chartOf = (element: React.ReactElement) => mount(element).root.findByType(Chart).props;
const textOf = (element: React.ReactElement) => JSON.stringify(mount(element).toJSON());

describe('the fitness chart', () => {
  it('plots the form the engine sends and bands it at the edges the engine sends', () => {
    const props = chartOf(<WellnessPanel data={PERCENT_WELLNESS} at={null} onAt={() => {}} />);

    expect(props.series[2].values).toEqual([25, 30, null]);
    expect(props.series[2].name).toBe('connectPage.facts.form (%)');
    expect(props.bands.map((b: { from: number; to: number }) => [b.from, b.to])).toEqual([
      [-1000, -20],
      [-20, -5],
      [-5, 10],
      [10, 30],
      [30, 1000],
    ]);
  });

  vaultIt('names the form line plainly when the athlete reads absolute form', () => {
    const absolute: Wellness = { ...PERCENT_WELLNESS, formAsPercent: false };
    const props = chartOf(<WellnessPanel data={absolute} at={null} onAt={() => {}} />);
    expect(props.series[2].name).toBe('connectPage.facts.form');
  });
});

describe('the fitness tiles', () => {
  const settled: Wellness = {
    ...PERCENT_WELLNESS,
    days: PERCENT_WELLNESS.days.slice(0, 2),
    form: [25, 30],
  };

  it('print the latest day as a percentage under the percentage unit', () => {
    const text = textOf(<Tiles data={settled} />);
    expect(text).toContain('30.0%');
    expect(text).not.toContain('40.0');
  });

  vaultIt('print absolute form without a percent sign when the athlete reads it so', () => {
    const text = textOf(<Tiles data={{ ...settled, formAsPercent: false }} />);
    expect(text).toContain('30.0');
    expect(text).not.toContain('30.0%');
  });

  vaultIt('print no form for a latest day that has none, rather than another unit', () => {
    const text = textOf(<Tiles data={PERCENT_WELLNESS} />);
    expect(text).not.toContain('connectPage.facts.form');
  });
});

describe('the strip of activities by load', () => {
  const dots: Screen['loadDots'] = [
    {
      activityId: 'a',
      name: 'a',
      sportType: 'Ride',
      family: 'ride',
      startDateLocal: '2026-09-01T07:00:00',
      movingTime: 3600,
      distance: 0,
      load: 10,
    },
    {
      activityId: 'b',
      name: 'b',
      sportType: 'Ride',
      family: 'ride',
      startDateLocal: '2026-09-03T07:00:00',
      movingTime: 3600,
      distance: 0,
      load: 30,
    },
  ];

  it('draws the line the engine fitted, over the date axis', () => {
    const line = { originDay: '2026-09-01', slopePerDay: 10, intercept: 10, spread: 2 };

    const { trend } = chartOf(<LoadDots dots={dots} trend={line} open={null} onOpen={() => {}} />);

    const at = (when: string) => trend.intercept + trend.slope * Date.parse(when);
    expect(at('2026-09-03')).toBeCloseTo(30, 6);
    expect(trend.spread).toBe(2);
  });

  vaultIt('draws no line when the engine sent none, rather than fitting its own', () => {
    const { trend } = chartOf(<LoadDots dots={dots} trend={null} open={null} onOpen={() => {}} />);
    expect(trend).toBeNull();
  });
});

describe('the form tile', () => {
  it("carries the zone the engine sent for the latest day, not another day's", () => {
    const settled: Wellness = {
      ...PERCENT_WELLNESS,
      days: PERCENT_WELLNESS.days.slice(0, 2),
      form: [25, 30],
    };
    const text = textOf(<Tiles data={settled} />);
    expect(text).toContain('formZones.transition');
    expect(text).not.toContain('formZones.fresh');
  });
});
