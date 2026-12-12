import React from 'react';
import { act, render } from '@testing-library/react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { SummaryCardSparkline } from '@/features/home/components/SummaryCardSparkline';
import {
  SummaryCardHRVSparkline,
  HRV_ROW_HEIGHT,
} from '@/features/home/components/SummaryCardHRVSparkline';
import { CHART_CONFIG } from '@/shared/charts/constants';
import { Skia } from '@shopify/react-native-skia';
import { summarySeriesColor } from '@/features/home/lib/summaryMetricColour';
import { DOT_RADIUS } from '@/shared/charts/chartMarks';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, params?: Record<string, unknown>) =>
            params ? `${key}:${Object.values(params).join(',')}` : key,
        }),
      }),
    ],
    1
  )
);

type Built = { pans: ReturnType<typeof Gesture.Pan>[]; taps: ReturnType<typeof Gesture.Tap>[] };

type Handlers = Record<string, (event?: Record<string, number>) => void>;

type Config = Record<string, unknown> & { requireToFail?: unknown[]; simultaneousWith?: unknown[] };

function captureGestures(): Built {
  const built: Built = { pans: [], taps: [] };
  const pan = Gesture.Pan.bind(Gesture);
  const tap = Gesture.Tap.bind(Gesture);
  jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
    const gesture = pan();
    built.pans.push(gesture);
    return gesture;
  });
  jest.spyOn(Gesture, 'Tap').mockImplementation(() => {
    const gesture = tap();
    built.taps.push(gesture);
    return gesture;
  });
  return built;
}

const handlersOf = (gesture: unknown) => (gesture as { handlers: Handlers }).handlers;

const configOf = (gesture: unknown) => (gesture as { config: Config }).config;

async function settle(run: () => void) {
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const SERIES = [40, 41, 43, 42, 44, 45, 46];

const CHARTS = [
  [
    'fitness',
    (props: { onTap: () => void; onScrub: (v: unknown) => void }) => (
      <SummaryCardSparkline
        fitnessData={SERIES}
        fatigueData={SERIES.map((v) => v + 5)}
        formData={SERIES.map((v) => -v / 4)}
        formZoneData={SERIES.map(() => 'greyZone')}
        formTextData={SERIES.map((v) => String(-v / 4))}
        width={300}
        {...props}
      />
    ),
  ],
  [
    'HRV',
    (props: { onTap: () => void; onScrub: (v: unknown) => void }) => (
      <SummaryCardHRVSparkline
        hrvData={SERIES}
        rhrData={SERIES.map((v) => v + 10)}
        width={300}
        {...props}
      />
    ),
  ],
] as const;

const HIDDEN = { includeHiddenElements: true };

const HRV = [52, 58, 61, 55, 60];

const RISING_RHR = [46, 47, 48, 49, 50];

function lastDotY(view: Awaited<ReturnType<typeof render>>, color: string): number {
  const dots = view
    .UNSAFE_queryAllByProps({ color, r: DOT_RADIUS })
    .filter((node) => typeof node.props.cy === 'number');
  expect(dots).toHaveLength(1);
  return dots[0]!.props.cy as number;
}

afterAll(settleVariants);

describe('summaryCardSparklineGestures', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: both summary card sparklines are a tap target that opens the hero
   * metric's chart and a drag target that scrubs the hero. Nothing exercised
   * either gesture, so composing them simultaneously (a scrub that also
   * navigates on release) or dropping the long tap window (a slightly slow tap
   * that does nothing) passed every gate.
   *
   * Expected behaviour: a tap navigates and selects no day, a drag past the
   * slop scrubs and does not navigate, the tap waits for the drag to fail, and
   * a tap held up to half a second still counts.
   */

  /** Every pan and tap the chart builds, newest last. */

  /** The scrub and the tap reach JS through runOnJS, which the reanimated mock defers. */

  afterEach(() => jest.restoreAllMocks());

  describe.each(CHARTS)('the %s sparkline', (_name, chart) => {
    async function mount() {
      const built = captureGestures();
      const onTap = jest.fn();
      const onScrub = jest.fn();
      const tree = await render(chart({ onTap, onScrub }));
      const pan = built.pans[built.pans.length - 1];
      const tap = built.taps[built.taps.length - 1];
      const attached = tree.UNSAFE_getByType(GestureDetector).props.gesture as { prepare(): void };
      return { pan, tap, attached, onTap, onScrub };
    }

    it('navigates on a tap and selects no day', async () => {
      const { tap, onTap, onScrub } = await mount();

      await settle(() => handlersOf(tap).onEnd?.({ x: 150, y: 20 }));

      expect(onTap).toHaveBeenCalledTimes(1);
      expect(onScrub).not.toHaveBeenCalled();
    });

    it('scrubs on a drag and does not navigate', async () => {
      const { pan, onTap, onScrub } = await mount();

      await settle(() => {
        handlersOf(pan).onStart?.({ x: 10 });
        handlersOf(pan).onUpdate?.({ x: 200 });
      });

      expect(onScrub).toHaveBeenCalled();
      expect(onScrub.mock.calls.at(-1)?.[0]).not.toBeNull();
      expect(onTap).not.toHaveBeenCalled();
    });

    it('never takes a vertical move, so the feed keeps scrolling', async () => {
      const { pan } = await mount();

      expect(configOf(pan)).toMatchObject({
        failOffsetYStart: -CHART_CONFIG.DRAG_SLOP,
        failOffsetYEnd: CHART_CONFIG.DRAG_SLOP,
      });
    });

    it('starts the scrub only past the drag slop, and the tap waits for it to fail', async () => {
      const { pan, tap, attached } = await mount();

      expect(configOf(pan)).toMatchObject({
        activeOffsetXStart: -CHART_CONFIG.DRAG_SLOP,
        activeOffsetXEnd: CHART_CONFIG.DRAG_SLOP,
      });
      // The detector prepares the composition when it attaches, which is what
      // writes the relation between the two into the tap's config.
      attached.prepare();
      expect(configOf(tap).requireToFail).toContain(pan);
      expect(configOf(tap).simultaneousWith ?? []).not.toContain(pan);
    });

    vaultIt('counts a touch held for half a second as a tap', async () => {
      const { tap } = await mount();

      expect(configOf(tap).maxDurationMs).toBeGreaterThanOrEqual(500);
    });
  });
});

describe('summaryCardHRVRows', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the feed card drew HRV and resting heart rate on one hidden 0 to
   * 100 scale, with resting heart rate turned upside down so a rising resting
   * rate drew as a fall, and neither line said what range it covered.
   *
   * Expected behaviour: each is its own labelled row on its own scale, prints
   * its own low and high, and a higher reading draws higher in both rows.
   */

  beforeEach(() => {
    jest
      .spyOn(Skia.Path, 'MakeFromSVGString')
      .mockReturnValue({} as ReturnType<typeof Skia.Path.MakeFromSVGString>);
  });

  afterEach(() => jest.restoreAllMocks());

  /** The range is hidden from a screen reader, which hears it in the row's summary. */

  /** The y of the dot on a row's last day: the filled disc in that row's colour. */

  describe('the feed card HRV rows', () => {
    it('prints each row its own low and high', async () => {
      const view = await render(
        <SummaryCardHRVSparkline hrvData={HRV} rhrData={RISING_RHR} width={320} />
      );

      expect(view.getByTestId('summary-card-hrv-row-range', HIDDEN)).toHaveTextContent(
        '61 units.ms52 units.ms'
      );
      expect(view.getByTestId('summary-card-rhr-row-range', HIDDEN)).toHaveTextContent(
        '50 units.bpm46 units.bpm'
      );
      expect(view.getByText('metrics.hrv')).toBeTruthy();
      expect(view.getByText('metrics.rhr')).toBeTruthy();
    });

    it('draws a rising resting heart rate rising, not inverted', async () => {
      const view = await render(
        <SummaryCardHRVSparkline hrvData={HRV} rhrData={RISING_RHR} width={320} />
      );

      expect(lastDotY(view, summarySeriesColor('rhr', false))).toBeLessThan(HRV_ROW_HEIGHT / 2);
    });

    vaultIt('draws a falling resting heart rate falling', async () => {
      const view = await render(
        <SummaryCardHRVSparkline hrvData={HRV} rhrData={[...RISING_RHR].reverse()} width={320} />
      );

      expect(lastDotY(view, summarySeriesColor('rhr', false))).toBeGreaterThan(HRV_ROW_HEIGHT / 2);
    });

    vaultIt('speaks each row with its range', async () => {
      const view = await render(
        <SummaryCardHRVSparkline hrvData={HRV} rhrData={RISING_RHR} width={320} />
      );

      expect(view.getByTestId('summary-card-hrv-row').props.accessibilityLabel).toContain(
        '52 units.ms'
      );
      expect(view.getByTestId('summary-card-rhr-row').props.accessibilityLabel).toContain(
        '46 units.bpm'
      );
    });

    vaultIt('draws one row when there is no resting heart rate', async () => {
      const view = await render(<SummaryCardHRVSparkline hrvData={HRV} width={320} />);

      expect(view.getByTestId('summary-card-hrv-row-range', HIDDEN)).toBeTruthy();
      expect(view.queryByTestId('summary-card-rhr-row-range', HIDDEN)).toBeNull();
    });
  });
});
