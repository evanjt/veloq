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

import { screen, within } from '@testing-library/react';
import { createRef } from 'react';

import { ChartToolbar } from '../../../web/connect/charts/ChartToolbar';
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

const tilesLabelled = (root: ParentNode, label: string) =>
  [...root.querySelectorAll('[data-kit="stat-tile"]')].filter(
    (tile) => tile.querySelector('[data-part="label"]')?.textContent === label
  );

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the fitness overview', () => {
  vaultIt('shows form once, as a tile carrying its zone badge and its day', () => {
    const { container } = overview();

    const form = tilesLabelled(container, 'connectPage.facts.form');
    expect(form).toHaveLength(1);
    expect(form[0]?.closest('#fitness-tiles')).not.toBeNull();
    expect(form[0]?.querySelector('[data-part="badge"]')?.textContent).toContain(
      'formZones.greyZone'
    );
    expect(form[0]?.textContent).toContain('10 Mar');
    expect(container.querySelector('#form-now')).toBeNull();
  });

  vaultIt("shows the week's time, distance and load once, and the year to date once", () => {
    const { container } = overview();

    const week = container.querySelectorAll('#fitness-week');
    expect(week).toHaveLength(1);
    expect(week[0]?.querySelectorAll('[data-kit="stat-tile"]')).toHaveLength(3);
    const year = container.querySelectorAll('#fitness-year');
    expect(year).toHaveLength(1);
    expect(tilesLabelled(container, 'connectPage.facts.time')).toHaveLength(1);
    expect(tilesLabelled(container, 'connectPage.facts.distance')).toHaveLength(1);
    expect([...(year[0]?.querySelectorAll('dt') ?? [])].map((dt) => dt.textContent)).toEqual([
      'connectPage.facts.time',
      'connectPage.facts.distance',
      'connectPage.fitness.colLoad',
    ]);
    expect(year[0]?.querySelector('.figure')?.textContent).toBe('412 h 40 min');
    expect(screen.queryByText('connectPage.fitness.weekAndSeason')).toBeNull();
    expect(container.querySelector('#fitness-rail')).toBeNull();
  });

  vaultIt('puts the period in the page header and the decoupling list on the overview', () => {
    const { container } = overview();

    const header = container.querySelector('[data-kit="page-header"]');
    expect(header).not.toBeNull();
    expect(header?.querySelector('[data-kit="page-header-start"]')).not.toBeNull();
    expect(
      within(container.querySelector('#fitness-page')!).getByText('Vineyard loop')
    ).toBeTruthy();
  });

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

describe('a chart frame', () => {
  vaultIt('prints no drag hint and no zoom buttons on its face', () => {
    const { container } = renderConnect(
      <ChartToolbar
        zoomed={false}
        onReset={() => {}}
        data={{
          table: { x: { title: 'Date', values: [] }, series: [] } as never,
          names: ['fitness'],
          zoomedTo: null,
          frame: createRef(),
          tabled: false,
          onTabled: () => {},
          onZoomIn: () => {},
          onZoomOut: () => {},
        }}
      />
    );

    expect(container.textContent).not.toContain('connectPage.chart.hint');
    expect(screen.queryByRole('button', { name: 'connectPage.chart.zoomIn' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'connectPage.chart.zoomOut' })).toBeNull();
  });
});
