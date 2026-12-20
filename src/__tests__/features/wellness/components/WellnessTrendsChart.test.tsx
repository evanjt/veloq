import React from 'react';
import { View, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Gesture } from 'react-native-gesture-handler';
import { WellnessTrendsChart } from '@/features/wellness/components/WellnessTrendsChart';
import * as formatModule from '@/shared/format/format';
import { formatShortDate } from '@/shared/format/format';
import type { WellnessData } from '@/types';
import { ABSENT } from '@/shared/format/absent';
import { Canvas, Line, Skia } from '@shopify/react-native-skia';
import { initialiseI18n } from '@/i18n';
import { spacing, stroke, colourTokens } from '@/theme';
import { denseExtent } from '@/shared/ui/DenseText';
import {
  capturePans,
  release,
  scrub,
  scrubPan,
  pressAndLift,
} from '@/__tests__/__shared__/chartScrub';
import * as Haptics from 'expo-haptics';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { FfiSourceKind, RangeCoverage } from 'veloqrs';

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => jest.requireActual('expo-haptics'),
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, values?: { hours: number; minutes: number }) =>
          key === 'wellness.sleepDuration' && values ? `${values.hours}h ${values.minutes}m` : key,
      }),
    }),
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => jest.requireActual('@/shared/app/useMetricSystem'),
    () => ({ useMetricSystem: () => mockIsMetric }),
  ])
);

const DAYS: WellnessData[] = Array.from({ length: 30 }, (_, i) => ({
  id: `2026-06-${String(i + 1).padStart(2, '0')}`,
  hrv: i === 0 ? 61 : i === 19 ? 87 : undefined,
  restingHR: 50,
}));

type PanGesture = ReturnType<typeof Gesture.Pan>;

type PanHandlers = { onStart: (e: { x: number }) => void };

function captureGestures() {
  const built: PanGesture[] = [];
  const real = Gesture.Pan.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const gesture = real();
    built.push(gesture);
    return gesture;
  });
  return built;
}

async function layout(tree: Awaited<ReturnType<typeof render>>) {
  const container = tree.UNSAFE_getAllByType(View).find((node) => node.props.onLayout);
  await act(async () => {
    await fireEvent(container!, 'layout', { nativeEvent: { layout: { width: 360, height: 300 } } });
  });
}

async function scrubTo(gesture: PanGesture, x: number) {
  await act(async () => {
    (gesture as unknown as { handlers: PanHandlers }).handlers.onStart({ x });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function reading(figure: string) {
  return new RegExp(`^${figure} \\S+$`);
}

const DAYSWellnessRowHeight: WellnessData[] = [44, 45, 43, 62, 44, 46].map((hrv, i) => ({
  id: `2026-05-${String(i + 1).padStart(2, '0')}`,
  hrv,
  restingHR: 50 + (i % 3),
}));

const ROWS = ['hrv', 'rhr'];

const MIN_ROW = 48;

const ROW_CHROME = 2 * spacing.xs + stroke.hairline;

function layoutWellnessRowHeight(testID: string, height: number) {
  return fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 100, height } },
  });
}

function canvasHeight() {
  return StyleSheet.flatten(screen.UNSAFE_getByType(Canvas).props.style).height;
}

async function renderRows() {
  await render(
    <WellnessTrendsChart data={DAYSWellnessRowHeight} timeRange="1m" smoothingWindow={7} />
  );
  await act(async () => {
    await fireEvent(screen.getByTestId('wellness-sparkline-column-hrv'), 'layout', {
      nativeEvent: { layout: { x: 80, y: 0, width: 200, height: MIN_ROW } },
    });
  });
}

async function snapRowsOver(passes: number) {
  for (let pass = 0; pass < passes; pass++) {
    const rowHeight = canvasHeight() / ROWS.length;
    await act(async () => {
      for (const key of ROWS)
        await layoutWellnessRowHeight(`wellness-row-${key}`, rowHeight + 1 / 3);
    });
  }
}

const SPARSE_DAYS: WellnessData[] = Array.from({ length: 10 }, (_, i) => ({
  id: `2026-05-${String(i + 1).padStart(2, '0')}`,
  hrv: 44 + (i % 4),
  restingHR: 50 + (i % 3),
  ...(i < 4 ? { weight: 70 + i } : {}),
}));

const ROW_KEYS = ['hrv', 'rhr', 'weight'];

const SPARKLINE_LEFT = 80;

const SPARKLINE_WIDTH = 200;

const PLOT_PAD = 4;

function linesInValues(key: string) {
  return screen.getByTestId(`wellness-readings-${key}`).findAll((node) => node.type === Text)
    .length;
}

function linesByRow() {
  return Object.fromEntries(ROW_KEYS.map((key) => [key, linesInValues(key)]));
}

const HRV = [44, 45, 43, 62, 44, 46, 45, 43, 44, 45];

const RESTING = [52, 50, 49, 55, 48, 51, 50, 52, 49, 50];

const UNWEIGHED_DAY = 5;

const DAYSWellnessRows: WellnessData[] = HRV.map((hrv, i) => ({
  id: `2026-05-${String(i + 1).padStart(2, '0')}`,
  hrv,
  restingHR: RESTING[i],
  ...(i === UNWEIGHED_DAY ? {} : { weight: 70 + (i % 3) }),
}));

const COLUMN = { x: 80, width: 200 };

const PAD_LEFT = 4;

const PAD_RIGHT = 4;

function dayX(idx: number) {
  const plot = COLUMN.width - PAD_LEFT - PAD_RIGHT;
  return COLUMN.x + PAD_LEFT + (idx / (DAYSWellnessRows.length - 1)) * plot;
}

const LIGHT = colourTokens.light;

interface Recorded {
  paths: unknown[];
  circles: unknown[];
}

function recordPictures(): Recorded {
  const recorded: Recorded = { paths: [], circles: [] };
  jest
    .spyOn(Skia.Path, 'MakeFromSVGString')
    .mockImplementation(() => ({}) as ReturnType<typeof Skia.Path.MakeFromSVGString>);
  jest.spyOn(Skia, 'Paint').mockImplementation(() => {
    const paint = {
      colour: undefined as unknown,
      setColor: (c: unknown) => {
        paint.colour = c;
      },
      setAntiAlias: jest.fn(),
      setStrokeWidth: jest.fn(),
      setAlphaf: jest.fn(),
      setStyle: jest.fn(),
      setStrokeJoin: jest.fn(),
      setStrokeCap: jest.fn(),
    };
    return paint as never;
  });
  jest.spyOn(Skia, 'PictureRecorder').mockImplementation(
    () =>
      ({
        beginRecording: () => ({
          drawPath: (_p: unknown, paint: { colour: unknown }) => {
            recorded.paths.push(paint.colour);
          },
          drawCircle: (_x: number, _y: number, _r: number, paint: { colour: unknown }) => {
            recorded.circles.push(paint.colour);
          },
          drawLine: jest.fn(),
        }),
        finishRecordingAsPicture: () => ({}),
      }) as never
  );
  return recorded;
}

async function renderRowsWellnessRows() {
  const tree = await render(
    <WellnessTrendsChart data={DAYSWellnessRows} timeRange="1m" smoothingWindow={7} />
  );
  await act(async () => {
    await fireEvent(screen.getByTestId('wellness-sparkline-column-hrv'), 'layout', {
      nativeEvent: { layout: { x: COLUMN.x, y: 0, width: COLUMN.width, height: 50 } },
    });
  });
  return tree;
}

const DAYSWellnessScrubHaptic: WellnessData[] = Array.from({ length: 30 }, (_, i) => ({
  id: `2026-06-${String(i + 1).padStart(2, '0')}`,
  hrv: 40 + (i % 7),
  restingHR: 50 + (i % 5),
  sleepSecs: 25_200 + i * 60,
  sleepScore: 70 + (i % 10),
  weight: 72 + (i % 3) * 0.2,
}));

const LABEL_SIDE = 93;

const VALUE_SIDE = 63;

async function layoutWellnessScrubHaptic(tree: Awaited<ReturnType<typeof render>>, width = 360) {
  await act(async () => {
    await fireEvent(tree.getByTestId('wellness-sparkline-column-hrv'), 'layout', {
      nativeEvent: {
        layout: { x: LABEL_SIDE, y: 0, width: width - LABEL_SIDE - VALUE_SIDE, height: 50 },
      },
    });
  });
}

const DAYSWellnessSleepDuration: WellnessData[] = Array.from({ length: 30 }, (_, i) => ({
  id: `2026-06-${String(i + 1).padStart(2, '0')}`,
  sleepSecs: 28_770,
}));

let mockIsMetric = true;

const DAYSWellnessWeightUnits: WellnessData[] = Array.from({ length: 30 }, (_, i) => ({
  id: `2026-06-${String(i + 1).padStart(2, '0')}`,
  weight: 72.5,
}));

const DAYSWellnessTrendsChart: WellnessData[] = Array.from({ length: 30 }, (_, i) => ({
  id: `2026-06-${String(i + 1).padStart(2, '0')}`,
  hrv: 40 + (i % 7),
  restingHR: 50 + (i % 5),
  sleepSecs: 25_200 + i * 60,
  sleepScore: 70 + (i % 10),
  weight: 72 + (i % 3) * 0.2,
}));

const WINDOW_COMMIT_MARK = 'wellness:window-commit';

const COMMIT_TAG = '[COMMIT]';

async function layoutWellnessTrendsChart(tree: Awaited<ReturnType<typeof render>>, width = 360) {
  await act(async () => {
    await fireEvent(tree.getByTestId('wellness-sparkline-column-hrv'), 'layout', {
      nativeEvent: {
        layout: { x: LABEL_SIDE, y: 0, width: width - LABEL_SIDE - VALUE_SIDE, height: 50 },
      },
    });
  });
}

function yearOfDays(): WellnessData[] {
  return Array.from({ length: 365 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
    return {
      id: day,
      hrv: 40 + (i % 7),
      restingHR: 50 + (i % 5),
      sleepSecs: 25_200 + i * 60,
      sleepScore: 70 + (i % 10),
      weight: 72 + (i % 3) * 0.2,
    };
  });
}

const DAYSWellnessSourceLine: WellnessData[] = [41, 44, 43, 46].map((hrv, i) => ({
  id: `2026-05-0${i + 1}`,
  hrv,
  restingHR: 50 + i,
  sleepSecs: 7 * 3600 + i * 600,
}));

const GARMIN = { available: true, kind: FfiSourceKind.Garmin, selfReport: false };

const INTERVALS = { available: true, kind: FfiSourceKind.Intervals, selfReport: true };

function everyText(): string {
  return JSON.stringify(screen.toJSON());
}

afterAll(settleVariants);

const onReadoutDate = jest.fn();

describe('WellnessTrendsChart', () => {
  beforeEach(() => onReadoutDate.mockClear());

  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  describe('wellnessRowDates', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    /**
     * Scenario: each wellness row carries only the days its metric was logged,
     * while the header names the scrubbed day or, at rest, one date for every row.
     *
     * Expected behaviour: a scrubbed day a metric has no reading on shows the absent mark for
     * it, and at rest no row's last reading is presented as a later day's.
     */

    // HRV is logged on 1 and 20 June only, resting HR every day through the 30th.

    /** A row's printed reading: the figure, then its unit after a space. */

    describe('wellness row dates', () => {
      afterEach(() => jest.restoreAllMocks());

      it('shows no HRV on a scrubbed day HRV was not logged', async () => {
        const built = captureGestures();
        const tree = await render(
          <WellnessTrendsChart data={DAYS} timeRange="7d" onReadoutDate={onReadoutDate} />
        );
        await layout(tree);

        await scrubTo(built[built.length - 1], 1000);

        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-30');
        expect(tree.getByTestId('wellness-reading-hrv-value')).toHaveTextContent(reading(ABSENT));
        expect(tree.getByTestId('wellness-reading-rhr-value')).toHaveTextContent(reading('50'));
      });

      it('shows a logged reading on the day it was logged', async () => {
        const built = captureGestures();
        const tree = await render(
          <WellnessTrendsChart data={DAYS} timeRange="7d" onReadoutDate={onReadoutDate} />
        );
        await layout(tree);

        await scrubTo(built[built.length - 1], 0);

        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-01');
        expect(tree.getByTestId('wellness-reading-hrv-value')).toHaveTextContent(reading('61'));
      });

      it('at rest, names the newest day and dates a row whose reading is older', async () => {
        const tree = await render(
          <WellnessTrendsChart data={DAYS} timeRange="7d" onReadoutDate={onReadoutDate} />
        );
        await layout(tree);

        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-30');
        expect(tree.getByTestId('wellness-reading-hrv-value')).toHaveTextContent(reading('87'));
        expect(tree.getByText(formatShortDate('2026-06-20'))).toBeTruthy();
        expect(tree.queryByText(formatShortDate('2026-06-30'))).toBeNull();
      });
    });
  });

  describe('wellnessRowHeight', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    /**
     * Scenario: the wellness rows share one canvas, as tall as every row, and each
     * row is held to the tallest row's height. A row whose height lands a fraction
     * of a dp over that height on the pixel grid reported a taller row on every
     * layout pass, and the canvas grew until Android refused its texture and
     * aborted the app.
     *
     * Expected behaviour: the row height follows the rows' content, so a row laid
     * out over its height any number of times leaves the canvas where it was, and
     * content that grows or shrinks moves it once to the content's height.
     */

    /** Lays each row out a third of a dp over the height it was given, as the pixel grid can. */

    beforeAll(async () => {
      await initialiseI18n();
    });

    describe('wellness row height', () => {
      it('holds still when a row snaps a fraction over its height on every pass', async () => {
        await renderRows();
        expect(canvasHeight()).toBe(ROWS.length * MIN_ROW);

        await snapRowsOver(8);

        expect(canvasHeight()).toBe(ROWS.length * MIN_ROW);
      });

      it('takes the tallest content once and holds it through repeated passes', async () => {
        await renderRows();
        await act(async () => {
          await layoutWellnessRowHeight('wellness-labels-hrv', 30);
          await layoutWellnessRowHeight('wellness-readings-hrv', 80.4);
          await layoutWellnessRowHeight('wellness-labels-rhr', 30);
          await layoutWellnessRowHeight('wellness-readings-rhr', 60);
        });
        const tallest = Math.ceil(80.4 + ROW_CHROME);
        expect(canvasHeight()).toBe(ROWS.length * tallest);

        await snapRowsOver(8);

        expect(canvasHeight()).toBe(ROWS.length * tallest);
      });

      vaultIt('comes back down when the content shrinks, and never under the floor', async () => {
        await renderRows();
        await act(async () => {
          await layoutWellnessRowHeight('wellness-readings-hrv', 90);
        });
        expect(canvasHeight()).toBe(ROWS.length * Math.ceil(90 + ROW_CHROME));

        await act(async () => {
          await layoutWellnessRowHeight('wellness-readings-hrv', 20);
        });
        expect(canvasHeight()).toBe(ROWS.length * MIN_ROW);
      });
    });

    /**
     * Scenario: weight was last logged days before the other rows, so at rest its
     * row carries a date while the others carry an average, and while scrubbing
     * each row carries its smoothed value or nothing.
     *
     * Expected behaviour: each row's values column holds the same lines at rest and
     * while scrubbing, the value, the unit and one caption, so no row changes height
     * between the two states.
     */

    describe('wellness row values column', () => {
      afterEach(() => jest.restoreAllMocks());

      vaultIt.each([
        ['1m', 7],
        ['7d', 'none'],
      ] as const)(
        'holds the same lines at rest and while scrubbing at %s, smoothing %s',
        async (timeRange, smoothingWindow) => {
          const built = capturePans();
          await render(
            <WellnessTrendsChart
              data={SPARSE_DAYS}
              timeRange={timeRange}
              smoothingWindow={smoothingWindow}
            />
          );
          await act(async () => {
            await fireEvent(screen.getByTestId('wellness-sparkline-column-hrv'), 'layout', {
              nativeEvent: {
                layout: { x: SPARKLINE_LEFT, y: 0, width: SPARKLINE_WIDTH, height: MIN_ROW },
              },
            });
          });

          const atRest = linesByRow();
          expect(Object.values(atRest)).toEqual([3, 3, 3]);

          const lastDayX = SPARKLINE_LEFT + PLOT_PAD + SPARKLINE_WIDTH - 2 * PLOT_PAD;
          const pan = scrubPan(built);
          await scrub(pan, lastDayX);
          const whileScrubbing = linesByRow();
          await release(pan);

          expect(whileScrubbing).toEqual(atRest);
        }
      );

      vaultIt('sizes the value column to fit three ems of the figure its tile draws', async () => {
        await render(<WellnessTrendsChart data={SPARSE_DAYS} timeRange="1m" smoothingWindow={7} />);

        const column = StyleSheet.flatten(screen.getByTestId('wellness-readings-hrv').props.style);
        const figure = StyleSheet.flatten(
          screen.getByTestId('wellness-reading-hrv-value').props.style
        );

        expect(column.width).toBeGreaterThanOrEqual(denseExtent(figure.fontSize, 3));
      });
    });
  });

  describe('wellnessRows', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    /**
     * Scenario: the wellness rows are small multiples of daily metrics. Each row's
     * label names its line, so every row draws in the one series colour, and each
     * row states its own range and period average, the average as a dashed rule.
     *
     * Expected behaviour: a row prints its low and high with a unit, its lines and
     * dots are the series colour and its average rule the reference colour, and a
     * scrubbed day a metric was not logged on draws no dot in that row.
     */

    // The sparkline column as the first row lays it out.

    /** The finger's x over day `idx`, in the surface's own coordinates. */

    /** Records what the chart's pictures draw, with every paint's last colour. */

    beforeAll(async () => {
      await initialiseI18n();
    });

    describe('wellness rows', () => {
      beforeEach(() => jest.useFakeTimers());
      afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
      });

      it('draws steps, VO2max, body fat and the Garmin figures as rows, naming each figure its source and keeping Garmin stress apart from how-you-felt stress', async () => {
        const days: WellnessData[] = Array.from({ length: 5 }, (_, i) => ({
          id: `2026-06-${String(i + 1).padStart(2, '0')}`,
          hrv: 50 + i,
          stress: 2,
          steps: 6000 + i * 100,
          stepsSource: FfiSourceKind.HealthConnect,
          vo2max: 50 + i / 10,
          vo2maxSource: FfiSourceKind.Garmin,
          bodyFat: 15,
          garmin: { stress: 30 + i, bodyBattery: 70 + i, respiration: 14, pulseOx: 96 },
        }));
        await render(<WellnessTrendsChart data={days} timeRange="1m" source={GARMIN} />);

        for (const key of [
          'steps',
          'vo2max',
          'bodyFat',
          'garminStress',
          'bodyBattery',
          'respiration',
          'pulseOx',
        ]) {
          expect(screen.getByTestId(`wellness-row-${key}`)).toBeTruthy();
        }
        expect(screen.queryByTestId('wellness-row-stress')).toBeNull();
        expect(screen.getByTestId('wellness-figure-source-steps')).toHaveTextContent(
          /Health Connect/
        );
        expect(screen.getByTestId('wellness-figure-source-vo2max')).toHaveTextContent(/Garmin/);
        expect(screen.getByTestId('wellness-figure-source-garmin')).toHaveTextContent(/Garmin/);
      });

      it('draws no row for a figure no day holds', async () => {
        await render(
          <WellnessTrendsChart data={DAYSWellnessSourceLine} timeRange="1m" source={GARMIN} />
        );

        for (const key of ['steps', 'vo2max', 'bodyFat', 'bodyBattery', 'garminStress']) {
          expect(screen.queryByTestId(`wellness-row-${key}`)).toBeNull();
        }
        expect(screen.queryByTestId('wellness-figure-source-garmin')).toBeNull();
      });

      it('prints each row its own low and high with a unit', async () => {
        await renderRowsWellnessRows();
        expect(screen.getByTestId('wellness-range-hrv')).toHaveTextContent('43-62 ms');
        expect(screen.getByTestId('wellness-range-rhr')).toHaveTextContent('48-55 bpm');
        expect(screen.getByTestId('wellness-range-weight')).toHaveTextContent(/^\S+-\S+ (kg|lb)$/);
      });

      vaultIt(
        'draws every row in the one series colour and its average as a reference rule',
        async () => {
          const recorded = recordPictures();
          const tree = await renderRowsWellnessRows();

          expect(recorded.paths).toEqual([
            LIGHT['chart-series'],
            LIGHT['chart-series'],
            LIGHT['chart-series'],
          ]);

          const rules = tree.UNSAFE_getAllByType(Line);
          expect(rules).toHaveLength(3);
          for (const rule of rules) expect(rule.props.color).toBe(LIGHT['chart-reference']);
        }
      );

      vaultIt(
        'draws no line under the rows that names the period and smoothing again',
        async () => {
          await renderRowsWellnessRows();
          expect(screen.queryByTestId('wellness-period-label')).toBeNull();
        }
      );

      vaultIt('offers Show data under the rows before, during and after a scrub', async () => {
        const built = capturePans();
        await renderRowsWellnessRows();
        expect(screen.getByRole('button', { name: 'Show data' })).toBeTruthy();

        const pan = scrubPan(built);
        await scrub(pan, dayX(2));
        expect(screen.getByRole('button', { name: 'Show data' })).toBeTruthy();

        await release(pan);
        expect(screen.getByRole('button', { name: 'Show data' })).toBeTruthy();
      });

      it('prints the day reading and names the smoothed value the dot sits on while scrubbing', async () => {
        const built = capturePans();
        await renderRowsWellnessRows();
        await scrub(scrubPan(built), dayX(3));

        expect(screen.getByTestId('wellness-reading-hrv-value')).toHaveTextContent(/^62 \S+$/);
        expect(screen.getByTestId('wellness-smoothed-hrv')).toHaveTextContent(
          /^7-day average \d+$/
        );
        expect(screen.getByTestId('wellness-smoothed-hrv')).not.toHaveTextContent('62');
      });

      vaultIt('keeps the dot off a row on a day its metric was not logged', async () => {
        const recorded = recordPictures();
        const built = capturePans();
        await renderRowsWellnessRows();

        await scrub(scrubPan(built), dayX(UNWEIGHED_DAY));

        // A dot is two discs, the surface ring and the fill: HRV and resting HR only.
        expect(recorded.circles).toEqual([
          LIGHT.surface,
          LIGHT['chart-series'],
          LIGHT.surface,
          LIGHT['chart-series'],
        ]);
        expect(screen.getByTestId('wellness-reading-weight-value')).toHaveTextContent(
          new RegExp(`^${ABSENT} \\S+$`)
        );
      });
    });
  });

  describe('wellnessScrubHaptic', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 1);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    /**
     * Scenario: scrubbing the wellness trends chart showed the crosshair with no
     * haptic, where the same scrub on the fitness chart gives a light tick.
     *
     * Expected behaviour: the scrub fires one light impact when it starts, the
     * date under the finger is shown in the chart header, and lifting the finger
     * returns the header to the newest reading.
     */

    // The label and value columns the first row lays out either side of the sparkline column.

    /** The canvas is placed over the sparkline column the first row measures, so lay one out. */

    describe('wellness trends scrub', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
      });
      afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
      });

      vaultIt('fires one light impact when the scrub starts', async () => {
        const built = capturePans();
        const tree = await render(
          <WellnessTrendsChart data={DAYSWellnessScrubHaptic} timeRange="1m" />
        );
        await layoutWellnessScrubHaptic(tree);

        await scrub(scrubPan(built), 300);

        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
      });

      vaultIt('fires no impact for a touch lifted without moving', async () => {
        const built = capturePans();
        const tree = await render(
          <WellnessTrendsChart data={DAYSWellnessScrubHaptic} timeRange="1m" />
        );
        await layoutWellnessScrubHaptic(tree);

        await pressAndLift(scrubPan(built), 300, 50);

        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      });

      it('shows the first and last scrubbed day in the header and the newest reading on release', async () => {
        const built = capturePans();
        const tree = await render(
          <WellnessTrendsChart
            data={DAYSWellnessScrubHaptic}
            timeRange="1m"
            onReadoutDate={onReadoutDate}
          />
        );
        await layoutWellnessScrubHaptic(tree);

        const pan = scrubPan(built);
        await scrub(pan, 300);
        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-30');

        await scrub(pan, 80);
        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-01');

        await release(pan);
        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-30');
      });

      it('snaps to the day under the finger after the chart is resized', async () => {
        const built = capturePans();
        const tree = await render(
          <WellnessTrendsChart
            data={DAYSWellnessScrubHaptic}
            timeRange="1m"
            onReadoutDate={onReadoutDate}
          />
        );
        await layoutWellnessScrubHaptic(tree, 360);
        await layoutWellnessScrubHaptic(tree, 560);

        // 360 wide puts day 30 near x=300; at 560 that x is only about two-thirds across.
        await scrub(scrubPan(built), 300);

        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-16');
      });
    });
  });

  describe('wellnessSleepDuration', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    describe('wellness sleep duration', () => {
      it('carries rounded minutes into the hour', async () => {
        const tree = await render(
          <WellnessTrendsChart data={DAYSWellnessSleepDuration} timeRange="1m" />
        );
        expect(tree.getByText('8h 0m')).toBeTruthy();
        expect(tree.getByText('sections.avg 8h 0m')).toBeTruthy();
        expect(tree.getByTestId('wellness-average-sleep').props.numberOfLines).toBe(1);
        expect(tree.queryByText('7h 60m')).toBeNull();
      });
    });
  });

  describe('wellnessWeightUnits', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useMetricSystem', 1);
    });

    /**
     * Scenario: the wellness trends chart printed stored kilograms to an imperial athlete.
     * Expected behaviour: the weight row reads pounds, converted, under imperial, and kilograms
     * under metric.
     */

    describe('wellness weight row units', () => {
      vaultIt('shows kilograms for a metric athlete', async () => {
        mockIsMetric = true;
        const tree = await render(
          <WellnessTrendsChart data={DAYSWellnessWeightUnits} timeRange="1m" />
        );
        expect(tree.getByTestId('wellness-reading-weight-value')).toHaveTextContent('72.5 kg');
        expect(tree.getByText('kg')).toBeTruthy();
      });

      it('shows converted pounds for an imperial athlete', async () => {
        mockIsMetric = false;
        const tree = await render(
          <WellnessTrendsChart data={DAYSWellnessWeightUnits} timeRange="1m" />
        );
        expect(tree.getByTestId('wellness-reading-weight-value')).toHaveTextContent('159.8 lb');
        expect(tree.getByText('lb')).toBeTruthy();
      });
    });
  });
});

vaultDescribe('WellnessTrendsChart', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
  });

  /**
   * Scenario: the wellness trends chart recorded one Skia picture holding both
   * the five sparklines and the selection marks, keyed on the scrub index, so a
   * drag re-parsed five SVG path strings per tick. It also rebuilt its pan
   * gesture on every render.
   *
   * Expected behaviour: the sparklines are recorded once per data and layout
   * change, the selection is its own picture, and the gesture outlives the scrub.
   */

  // The label and value columns the first row lays out either side of the sparkline column.

  /** The canvas is placed over the sparkline column the first row measures, so lay one out. */

  describe('wellness trends scrub', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('records the sparklines once and re-records none of them on a scrub tick', async () => {
      const built = capturePans();
      const svg = jest.spyOn(Skia.Path, 'MakeFromSVGString');
      const tree = await render(
        <WellnessTrendsChart data={DAYSWellnessTrendsChart} timeRange="1m" />
      );
      await layoutWellnessTrendsChart(tree);

      const atRest = svg.mock.calls.length;
      expect(atRest).toBe(5);

      await scrub(scrubPan(built), 120, [160, 200]);

      expect(svg.mock.calls.length).toBe(atRest);
    });

    describe('a day pinned by a sibling chart', () => {
      const PINNED = '2026-06-04';

      async function renderPinned(selectedDate: string | null) {
        const tree = await render(
          <WellnessTrendsChart
            data={DAYSWellnessTrendsChart}
            timeRange="1m"
            onReadoutDate={onReadoutDate}
            selectedDate={selectedDate}
          />
        );
        await layoutWellnessTrendsChart(tree);
        return tree;
      }

      it('reads that day on every row and names it', async () => {
        await renderPinned(PINNED);

        expect(onReadoutDate).toHaveBeenLastCalledWith(PINNED);
        expect(screen.getByTestId('wellness-reading-hrv-value')).toHaveTextContent(/^43 \S+$/);
      });

      it('leaves the rows at rest for a day it does not hold', async () => {
        await renderPinned('2025-01-01');

        expect(onReadoutDate).toHaveBeenLastCalledWith('2026-06-30');
        expect(screen.getByTestId('wellness-reading-hrv-value')).toHaveTextContent(/^41 \S+$/);
      });

      it('reports the day a scrub selects and null on release', async () => {
        const built = capturePans();
        const onDateSelect = jest.fn();
        const tree = await render(
          <WellnessTrendsChart
            data={DAYSWellnessTrendsChart}
            timeRange="1m"
            onDateSelect={onDateSelect}
          />
        );
        await layoutWellnessTrendsChart(tree);
        const pan = scrubPan(built);

        await scrub(pan, 120);
        expect(onDateSelect).toHaveBeenLastCalledWith(expect.stringMatching(/^2026-06-\d\d$/));

        await release(pan);
        expect(onDateSelect).toHaveBeenLastCalledWith(null);
      });
    });

    it('keeps one gesture across the scrub', async () => {
      const built = capturePans();
      const tree = await render(
        <WellnessTrendsChart data={DAYSWellnessTrendsChart} timeRange="1m" />
      );
      await layoutWellnessTrendsChart(tree);

      const beforeScrub = built.length;
      await scrub(scrubPan(built), 120, [160, 200]);

      expect(built.length).toBe(beforeScrub);
    });

    it('re-derives only the curves when the smoothing window changes', async () => {
      const year = yearOfDays();
      const tree = await render(
        <WellnessTrendsChart data={year} timeRange="1y" smoothingWindow={7} />
      );
      await layoutWellnessTrendsChart(tree);

      const format = jest.spyOn(formatModule, 'formatShortDate');
      const formatIn = jest.spyOn(formatModule, 'formatShortDateIn');
      const sort = jest.spyOn(Array.prototype, 'sort');
      const svg = jest.spyOn(Skia.Path, 'MakeFromSVGString');

      await act(async () => {
        tree.rerender(<WellnessTrendsChart data={year} timeRange="1y" smoothingWindow={21} />);
      });

      expect(format).not.toHaveBeenCalled();
      expect(formatIn).not.toHaveBeenCalled();
      expect(sort).not.toHaveBeenCalled();
      expect(svg).toHaveBeenCalledTimes(5);
    });

    it('marks and logs the commit of each smoothing window change, and of no scrub or mount', async () => {
      const year = yearOfDays();
      const built = capturePans();
      const mark = jest.spyOn(performance, 'mark');
      const log = jest.spyOn(console, 'error').mockImplementation(() => {});
      log.mockClear();
      const commits = () => mark.mock.calls.filter(([name]) => name === WINDOW_COMMIT_MARK).length;
      const commitLines = () =>
        log.mock.calls.filter(([line]) => String(line).includes(COMMIT_TAG));

      const tree = await render(
        <WellnessTrendsChart data={year} timeRange="1y" smoothingWindow={7} />
      );
      await layoutWellnessTrendsChart(tree);
      expect(commits()).toBe(0);
      expect(commitLines()).toHaveLength(0);

      await act(async () => {
        tree.rerender(<WellnessTrendsChart data={year} timeRange="1y" smoothingWindow={21} />);
      });
      expect(commits()).toBe(1);
      expect(commitLines()).toHaveLength(1);
      expect(String(commitLines()[0][0])).toContain(WINDOW_COMMIT_MARK);
      expect(String(commitLines()[0][0])).toContain('window=21');

      await scrub(scrubPan(built), 120, [160, 200]);
      expect(commits()).toBe(1);
      expect(commitLines()).toHaveLength(1);

      await act(async () => {
        tree.rerender(<WellnessTrendsChart data={year} timeRange="1y" smoothingWindow={14} />);
      });
      expect(commits()).toBe(2);
      expect(commitLines()).toHaveLength(2);
    });
  });

  /** A year of consecutive days, in one array so every render receives the same data reference. */

  describe('wellnessSourceLine', () => {
    /**
     * Scenario: the wellness trend chart is drawn for a library whose wellness
     * comes from Garmin, and for one whose wellness comes from intervals.icu.
     *
     * Expected behaviour: the chart carries a source line naming the source, the
     * HRV row of a Garmin library is labelled as Garmin's overnight average, no
     * text on a Garmin library names intervals.icu, and an empty chart says its
     * history is still arriving while the first download has not landed.
     */

    beforeAll(async () => {
      await initialiseI18n();
    });

    describe('wellness trend chart source line', () => {
      it('names Garmin on a Garmin library, labels HRV as its overnight average and never names intervals.icu', async () => {
        await render(
          <WellnessTrendsChart data={DAYSWellnessSourceLine} timeRange="1m" source={GARMIN} />
        );

        expect(screen.getByTestId('wellness-source-line')).toHaveTextContent(/Garmin/);
        expect(screen.getByText('HRV, overnight average')).toBeTruthy();
        expect(screen.getByTestId('wellness-row-rhr')).toBeTruthy();
        expect(screen.getByTestId('wellness-row-sleep')).toBeTruthy();
        expect(everyText()).not.toContain('intervals.icu');
      });

      it('names intervals.icu on an intervals.icu library and keeps the plain HRV label', async () => {
        await render(
          <WellnessTrendsChart data={DAYSWellnessSourceLine} timeRange="1m" source={INTERVALS} />
        );

        expect(screen.getByTestId('wellness-source-line')).toHaveTextContent(/intervals.icu/);
        expect(screen.queryByText('HRV, overnight average')).toBeNull();
      });

      it('names no source when the engine has not said which one', async () => {
        await render(<WellnessTrendsChart data={DAYSWellnessSourceLine} timeRange="1m" />);

        expect(screen.queryByTestId('wellness-source-line')).toBeNull();
      });

      it('says the history is still arriving on an empty Garmin chart that was not downloaded', async () => {
        await render(
          <WellnessTrendsChart
            data={[]}
            timeRange="1m"
            coverage={RangeCoverage.NotFetched}
            source={GARMIN}
          />
        );

        expect(screen.getByTestId('wellness-trends-arriving')).toBeTruthy();
        expect(everyText()).not.toContain('intervals.icu');
      });

      it('describes an empty Garmin chart without naming intervals.icu', async () => {
        await render(
          <WellnessTrendsChart
            data={[]}
            timeRange="1m"
            coverage={RangeCoverage.Empty}
            source={GARMIN}
          />
        );

        expect(everyText()).not.toContain('intervals.icu');
        expect(everyText()).toContain('Garmin');
      });
    });
  });
});
