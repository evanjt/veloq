import { act, fireEvent, render } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  FITNESS_SPARKLINE_HEIGHT,
  fitnessSparklineHeight,
  SummaryCardSparkline,
} from '@/features/home/components/SummaryCardSparkline';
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
  });
});

describe('summaryCardFitnessLanes', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the feed card drew fitness and fatigue on one padded scale, so
   * fitness moving 30 to 36 beside fatigue at 17 to 61 spanned a seventh of the
   * plot, and neither limit was printed.
   *
   * Expected behaviour: fitness draws alone on the engine's scale with both
   * limits printed. Fatigue, when asked for, draws in a lane of its own on its
   * own scale and leaves fitness's path as it was.
   */

  const FITNESS = [30, 31, 33, 32, 34, 35, 36];
  const FATIGUE = [17, 40, 25, 61, 33, 50, 44];
  const PLOT_HEIGHT = 40;

  let drawn: string[];

  beforeEach(() => {
    drawn = [];
    jest.spyOn(Skia.Path, 'MakeFromSVGString').mockImplementation((svg: string) => {
      drawn.push(svg);
      return {} as ReturnType<typeof Skia.Path.MakeFromSVGString>;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  /** The vertical extent a drawn path covers, from the y of every coordinate pair in it. */
  function spanOf(svg: string): number {
    const numbers = svg.match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number);
    const ys = numbers.filter((_, i) => i % 2 === 1);
    return Math.max(...ys) - Math.min(...ys);
  }

  /** Gives an axis overlay its box, which the labels wait for before they place. */
  function layOut(view: ReturnType<typeof render>, testID: string) {
    fireEvent(view.getByTestId(testID), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 44 } },
    });
  }

  function renderCard(
    fitness: number[],
    props: Partial<React.ComponentProps<typeof SummaryCardSparkline>> = {}
  ) {
    return render(
      <SummaryCardSparkline
        fitnessData={fitness}
        fatigueData={FATIGUE.slice(0, fitness.length)}
        formData={fitness.map(() => 5)}
        formZoneData={fitness.map(() => 'greyZone')}
        formTextData={fitness.map(() => '5')}
        width={300}
        {...props}
      />
    );
  }

  it('draws fitness across the plot on the engine scale with both limits, and no fatigue', async () => {
    const view = await renderCard(FITNESS, { fitnessScale: { low: 29, high: 37 } });

    expect(drawn).toHaveLength(1);
    expect(spanOf(drawn[0]!) / PLOT_HEIGHT).toBeGreaterThan(0.6);
    await settle(() => layOut(view, 'summary-card-fitness-axis'));
    expect(view.getByTestId('summary-card-fitness-axis-0')).toHaveTextContent('37');
    expect(view.getByTestId('summary-card-fitness-axis-1')).toHaveTextContent('29');
    expect(view.queryByTestId('summary-card-fatigue-axis')).toBeNull();
  });

  it('draws fatigue in a second lane and leaves the fitness path as it was', async () => {
    await renderCard(FITNESS, { fitnessScale: { low: 29, high: 37 } });
    const alone = drawn[0];
    drawn = [];

    const view = await renderCard(FITNESS, {
      fitnessScale: { low: 29, high: 37 },
      fatigueScale: { low: 15, high: 65 },
      showFatigueLane: true,
    });

    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toBe(alone);
    await settle(() => layOut(view, 'summary-card-fatigue-axis'));
    expect(view.getByTestId('summary-card-fatigue-axis-0')).toHaveTextContent('65');
    expect(view.getByTestId('summary-card-fatigue-axis-1')).toHaveTextContent('15');
    expect(view.queryByText(/–/)).toBeNull();
    expect(view.queryByText(/units\.daysShort/)).toBeNull();
  });

  it.each([1, 1.3])(
    'prints the two fatigue limits clear of each other at text scale %s',
    async (fontScale) => {
      const saved = Dimensions.get('window');
      Dimensions.set({ window: { ...saved, fontScale } });
      try {
        const view = await renderCard(FITNESS, {
          fitnessScale: { low: 29, high: 37 },
          fatigueScale: { low: 15, high: 65 },
          showFatigueLane: true,
        });
        // The overlay's box is its wrapper's, which the card gives its caption line and the lane.
        const overlay = view.getByTestId('summary-card-fatigue-axis');
        // The overlay's parent can be a mocked wrapper with no height: walk up to one that has it.
        let box: { height: number } | undefined;
        for (let node = overlay.parent; node && !box; node = node.parent) {
          const flat = StyleSheet.flatten<{ height?: number }>(node.props.style);
          if (typeof flat?.height === 'number') box = { height: flat.height };
        }
        expect(box).toBeDefined();
        await settle(() =>
          fireEvent(overlay, 'layout', {
            nativeEvent: { layout: { x: 0, y: 0, width: 300, height: box!.height } },
          })
        );
        const label = (i: number) =>
          StyleSheet.flatten<{ top: number; height: number }>(
            view.getByTestId(`summary-card-fatigue-axis-${i}`).props.style
          )!;
        const high = label(0);
        const low = label(1);

        expect(high.top).toBeGreaterThanOrEqual(0);
        expect(low.top + low.height).toBeLessThanOrEqual(box!.height);
        expect(Math.abs(low.top - high.top)).toBeGreaterThanOrEqual(high.height);
      } finally {
        Dimensions.set({ window: saved });
      }
    }
  );

  it('keeps a steady month inside a fifth of the plot', async () => {
    const steady = [61.4, 61.6, 61.9, 62.1, 62.4, 62.7, 62.9];
    await renderCard(steady, { fitnessScale: { low: 57, high: 67 } });

    expect(spanOf(drawn[0]!) / PLOT_HEIGHT).toBeLessThan(0.2);
  });

  it('holds the row at one height for each state', async () => {
    expect(fitnessSparklineHeight(true)).toBeGreaterThan(fitnessSparklineHeight(false));
    expect(fitnessSparklineHeight(false)).toBe(FITNESS_SPARKLINE_HEIGHT);
  });
});
