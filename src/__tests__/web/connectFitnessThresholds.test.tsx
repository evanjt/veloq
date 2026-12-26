/**
 * Scenario: the fitness page's cycling eFTP and threshold pace lanes, read from the thresholds
 * history over the page's period.
 *
 * Expected behaviour: the history is asked for the window the wellness read covers; the lanes sit
 * on the wellness days and share their crosshair; a phone that cannot answer the history keeps
 * the Trends eFTP panel with its one-line notice.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { thresholdLanes, wellnessLanes, type WellnessDay } from '../../../web/connect/dashboard';
import { Lanes } from '../../../web/connect/charts/Lanes';
import { periodAsks } from '../../../web/connect/fitness';
import { FitnessPane } from '../../../web/connect/pages/FitnessPane';
import { preset, type Period } from '../../../web/connect/period';
import type { Methods } from '../../../web/connect/schema';
import { createWithKit as create } from '../__shared__/connectKit';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-GB' },
  }),
}));

type Thresholds = Methods['settings.thresholdHistory']['result'];

const now = new Date(2026, 2, 15, 12);
const askFor = (period: Period, slot: string) =>
  periodAsks(period, now).find((a) => a.slot === slot);

describe('the thresholds ask', () => {
  it('covers the same window as the wellness read for a period of the last twelve months', () => {
    const wellness = askFor(preset('last12Months'), 'wellness');
    const history = askFor(preset('last12Months'), 'thresholds');

    expect(history).toEqual({
      slot: 'thresholds',
      method: 'settings.thresholdHistory',
      params: wellness?.params,
    });
    expect(history?.params).toEqual({ oldest: '2025-03-16', newest: '2026-03-15' });
  });

  it('asks for a custom range by its own days', () => {
    const closed = { kind: 'custom', from: '2025-01-01', to: '2025-03-31' } as const;
    expect(askFor(closed, 'thresholds')?.params).toEqual({
      oldest: '2025-01-01',
      newest: '2025-03-31',
    });
  });
});

const DAYS = ['2026-03-01', '2026-03-02', '2026-03-03'];

const emptyHistory = (overrides: Partial<Thresholds> = {}): Thresholds =>
  ({
    sports: [],
    eftp: { history: [], historyDays: [], changes: [], coverage: 'loaded' },
    thresholdPaces: [],
    activityCoverage: 'loaded',
    completeFrom: undefined,
    ...overrides,
  }) as unknown as Thresholds;

const paceOn = (sport: string, day: string, speed: number) => ({
  sport,
  date: Date.parse(`${day}T00:00:00Z`) / 1000,
  pace: { speed, source: 'stored', metricText: '', imperialText: '' },
});

describe('the threshold lanes', () => {
  it('place the cycling eFTP on the day the read names, and only on wellness days', () => {
    const history = emptyHistory({
      eftp: {
        history: [
          { value: 255, date: 0, activityId: null },
          { value: 240, date: 0, activityId: null },
        ],
        historyDays: ['2026-03-02', '2026-02-27'],
        changes: [],
        coverage: 'loaded',
      } as never,
    });

    const eftp = thresholdLanes(DAYS, history, 'Ride', true).find((l) => l.key === 'eftp');

    expect(eftp?.values).toEqual([Number.NaN, 255, Number.NaN]);
    expect(eftp?.unit).toBe('W');
  });

  it('chart the running threshold pace in minutes per kilometre on a metric run page', () => {
    const history = emptyHistory({ thresholdPaces: [paceOn('Run', '2026-03-02', 4)] as never });

    const pace = thresholdLanes(DAYS, history, 'Run', true).find((l) => l.key === 'pace');

    expect(pace?.unit).toBe('min/km');
    expect(pace?.values[0]).toBeNaN();
    expect(pace?.values[1]).toBeCloseTo(1000 / 4 / 60, 9);
    expect(pace?.values[2]).toBeNaN();
  });

  it('chart the running pace in minutes per mile on an imperial run page', () => {
    const history = emptyHistory({ thresholdPaces: [paceOn('Run', '2026-03-02', 4)] as never });

    const pace = thresholdLanes(DAYS, history, 'Run', false).find((l) => l.key === 'pace');

    expect(pace?.unit).toBe('min/mi');
    expect(pace?.values[1]).toBeCloseTo(1609.344 / 4 / 60, 9);
  });

  it('chart the swimming pace per 100 metres or 100 yards, and only swimming readings', () => {
    const history = emptyHistory({
      thresholdPaces: [paceOn('Run', '2026-03-01', 4), paceOn('Swim', '2026-03-03', 1.25)] as never,
    });

    const metric = thresholdLanes(DAYS, history, 'Swim', true).find((l) => l.key === 'pace');
    const imperial = thresholdLanes(DAYS, history, 'Swim', false).find((l) => l.key === 'pace');

    expect(metric?.unit).toBe('min/100 m');
    expect(metric?.values[0]).toBeNaN();
    expect(metric?.values[2]).toBeCloseTo(100 / 1.25 / 60, 9);
    expect(imperial?.unit).toBe('min/100 yd');
    expect(imperial?.values[2]).toBeCloseTo(91.44 / 1.25 / 60, 9);
  });

  it('keeps the later of two readings on one day', () => {
    const history = emptyHistory({
      thresholdPaces: [paceOn('Run', '2026-03-02', 4), paceOn('Run', '2026-03-02', 5)] as never,
    });

    const pace = thresholdLanes(DAYS, history, 'Run', true).find((l) => l.key === 'pace');

    expect(pace?.values[1]).toBeCloseTo(1000 / 5 / 60, 9);
  });
});

function mount(element: React.ReactElement, width = 900, hash = '#/fitness') {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  (globalThis as { window?: unknown }).window = {
    location: { hash, assign: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout,
    clearTimeout,
  };
  let root!: ReactTestRenderer;
  act(() => {
    root = create(element, {
      createNodeMock: () => ({ getBoundingClientRect: () => ({ width, left: 0 }) }),
    });
  });
  return root;
}

const hosts = (root: ReactTestRenderer, type: unknown): ReactTestInstance[] =>
  root.root.findAll((node) => node.type === type);

const wellness = {
  days: DAYS.map((date, i) => ({
    date,
    ctl: 50 + i,
    atl: 60 + i,
    rampRate: 1,
    hrv: 60 + i,
    restingHr: 48,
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
  })),
  coverage: 'loaded',
  form: [-10, -10, -10],
  formZone: ['greyZone', 'greyZone', 'greyZone'],
  formText: ['', '', ''],
  tsbText: ['', '', ''],
  fitnessText: ['', '', ''],
  fatigueText: ['', '', ''],
  formAsPercent: false,
  formZoneEdges: [-30, -10, 5, 25],
} as unknown as Methods['fitness.wellness']['result'];

const screen = {
  ftpTrendCoverage: 'loaded',
  ftpTrend: {
    latestFtp: 255,
    history: [{ value: 255, date: 0, activityId: null }],
    historyDays: ['2026-03-02'],
  },
  cyclingFtpSetting: 250,
  runningLthr: null,
  sportMix: { rides: 1, runs: 0, swims: 0 },
  sportFamilies: ['Ride'],
  heatmap: [],
  loadDots: [],
  loadTrend: null,
  months: [],
  volume: [],
  decouplingSources: [],
} as unknown as Methods['fitness.screen']['result'];

const answered = (data: unknown) => ({
  data,
  loading: false,
  refreshing: false,
  error: null,
  retry: () => {},
});

function page(thresholds: object) {
  return mount(
    <FitnessPane
      panels={
        {
          wellness: answered(wellness),
          screen: answered(screen),
          thresholds,
        } as never
      }
      choices={{ period: preset('last12Months'), sport: 'Run', open: null, lastYear: false }}
      onChoose={() => {}}
    />,
    900,
    '#/fitness'
  );
}

describe('the fitness page', () => {
  it('draws the eFTP and pace lanes on the wellness days, under the same crosshair', () => {
    const root = page(
      answered(emptyHistory({ thresholdPaces: [paceOn('Run', DAYS[1]!, 4)] as never }))
    );

    const lanes = hosts(root, Lanes).map(
      (node) => node.props as { xs: number[]; lanes: { key: string }[] }
    );
    const wellnessLanes = lanes.find((l) => l.lanes.some((lane) => lane.key === 'hrv'));
    const thresholdLanesProps = lanes.find((l) => l.lanes.some((lane) => lane.key === 'eftp'));

    expect(thresholdLanesProps?.xs).toEqual(wellnessLanes?.xs);
    expect(thresholdLanesProps?.xs).toEqual(DAYS.map((day) => Date.parse(day)));
    expect(thresholdLanesProps?.lanes.map((lane) => lane.key)).toEqual(['eftp', 'pace']);
  });
});

describe('the HRV lane across measures', () => {
  const day = (date: string, hrv: number, hrvMethod: string | null, hrvSource: string | null) => ({
    date,
    hrv,
    restingHr: null,
    weight: null,
    sleepSecs: null,
    hrvMethod,
    hrvSource,
  });

  it('keeps each day its own measure and source, so a change of measure is not read as a change in the athlete', () => {
    const lanes = wellnessLanes([
      day('2026-03-01', 62, 'sdnn', 'appleHealth'),
      day('2026-03-02', 48, 'rmssd', 'intervals'),
      day('2026-03-03', 50, null, null),
    ] as WellnessDay[]);

    expect(lanes.find((lane) => lane.key === 'hrv')?.days).toEqual([
      {
        method: 'connectPage.fitness.hrvSdnn',
        source: 'connectPage.fitness.hrvSource.appleHealth',
      },
      { method: 'connectPage.fitness.hrvRmssd', source: 'connectPage.fitness.hrvSource.intervals' },
      { method: null, source: null },
    ]);
  });

  it('names the source and the phone rule for a day with a source and no method', () => {
    const lanes = wellnessLanes([
      day('2026-05-01', 48, 'rmssd', 'intervals'),
      day('2026-07-01', 60, null, 'garmin'),
      day('2026-07-02', 41, null, 'appleHealth'),
      day('2026-07-03', 44, null, 'files'),
    ] as WellnessDay[]);

    expect(lanes.find((lane) => lane.key === 'hrv')?.days).toEqual([
      { method: 'connectPage.fitness.hrvRmssd', source: 'connectPage.fitness.hrvSource.intervals' },
      { method: 'wellness.hrvOvernight', source: 'connectPage.fitness.hrvSource.garmin' },
      {
        method: 'connectPage.fitness.hrvSdnn',
        source: 'connectPage.fitness.hrvSource.appleHealth',
      },
      { method: 'connectPage.fitness.hrvRmssd', source: 'connectPage.fitness.hrvSource.files' },
    ]);
  });
});
