/**
 * @jest-environment jsdom
 *
 * Scenario: the fitness page opens on its overview with the wellness and screen reads answered.
 *
 * Expected behaviour: each figure is shown once. Form is one tile, carrying its zone as a badge
 * and the day it was read, with no second Form card beside it. The week's time, distance and load
 * are one strip, and the year to date is one block under the charts. The scope controls sit in
 * the page header, the decoupling list is on the overview, and no chart frame prints the drag
 * hint or a zoom button on its face.
 */

import { screen } from '@testing-library/react';

import { fitnessChoices } from '../../../web/connect/dashboard';
import { FitnessPane } from '../../../web/connect/pages/FitnessPane';
import { renderConnect } from '../__shared__/connectMantine';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-GB' },
  }),
}));

// The charts load the chart library's ES modules, which the dom project does not transform; the
// page's own structure is what this suite drives.
jest.mock('../../../web/connect/charts/Chart', () => ({ Chart: () => null }));
jest.mock('../../../web/connect/charts/Curve', () => ({ Curve: () => null }));
jest.mock('../../../web/connect/charts/Lanes', () => ({ Lanes: () => null }));

const day = (date: string, ctl: number, atl: number) => ({
  date,
  ctl,
  atl,
  rampRate: 1.5,
  hrv: 60,
  restingHr: 48,
  weight: null,
  sleepSecs: null,
});

const days = Array.from({ length: 10 }, (_, i) =>
  day(`2026-03-${String(i + 1).padStart(2, '0')}`, 50 + i, 60 + i)
);

const wellness = {
  days,
  coverage: 'loaded',
  form: days.map((d) => d.ctl - d.atl),
  formZone: days.map(() => 'greyZone'),
  formAsPercent: false,
  formZoneEdges: [-30, -10, 5, 25],
};

const stats = (count: number, totalDuration: number, totalDistance: number, totalTss: number) => ({
  count,
  totalDuration,
  totalDistance,
  totalTss,
});

const screenData = {
  heatmap: [],
  loadDots: [],
  loadTrend: null,
  months: [],
  weeklyHours: [],
  comparisons: {
    week: {
      currentStats: stats(5, 44_700, 128_000, 557),
      previousStats: stats(3, 21_000, 143_000, 299),
    },
  },
  seasonYear: {
    currentStats: stats(210, 1_485_600, 8_240_000, 28_610),
    previousStats: stats(190, 1_300_000, 7_900_000, 26_000),
  },
  decouplingSources: [
    {
      days: 42,
      source: {
        activityId: 'r1',
        name: 'Vineyard loop',
        startDateLocal: '2026-03-08T08:00:00',
        decoupling: 3.1,
      },
    },
  ],
};

const read = (data: unknown) => ({
  data,
  loading: false,
  refreshing: false,
  error: null,
  retry: () => {},
});

const panels = { wellness: read(wellness), screen: read(screenData) };

const overview = () => {
  window.location.hash = '#/fitness';
  const route = { screen: 'fitness', id: null, query: [] as [string, string][] };
  return renderConnect(
    <FitnessPane panels={panels} choices={fitnessChoices(route)} onChoose={() => {}} />
  );
};

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the fitness overview', () => {
  it('is one page: no tab row, one fitness chart, the decoupling list, and no handed-over panel', () => {
    const { container } = overview();

    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(container.querySelectorAll('[id^="panel-wellness-chart"]')).toHaveLength(1);
    expect(container.querySelectorAll('[id^="panel-screen-decoupling"]')).toHaveLength(1);
    for (const id of [
      'panel-screen-calendar',
      'panel-screen-months',
      'panel-screen-hours',
      'panel-screen-eftp',
      'panel-screen-comparisons',
      'panel-powerCurve',
      'panel-paceCurve',
      'panel-bestEfforts',
      'panel-zones',
      'panel-loads',
    ]) {
      expect(container.querySelector(`#${id}`)).toBeNull();
    }
    expect(container.querySelector('#panel-screen-week')).not.toBeNull();
    expect(container.querySelector('#panel-screen-year')).not.toBeNull();
  });
});
