import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { router } from 'expo-router';
import { fitness, settings } from 'veloqrs';
import {
  SummaryCard,
  SummaryCardSkeleton,
  type SummaryCardProps,
} from '@/features/home/components/SummaryCard';
import { SummaryCardSparkline } from '@/features/home/components/SummaryCardSparkline';
import { dotDisks } from '@/shared/charts';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { formatSignedChange } from '@/features/home/lib/fitnessChange';
import { summaryCardTarget } from '@/features/home/lib/summaryCardTargets';
import { SummaryCardSection } from '@/features/settings/components/SummaryCardSection';
import {
  initialiseDashboardPreferences,
  stepSummaryCardPeriod,
  useDashboardPreferences,
  type MetricId,
} from '@/features/settings/stores/summaryCardPreferences';
import { ABSENT } from '@/shared/format/absent';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { summaryCardBundle } from '@/__tests__/__shared__/summaryCardBundle';
import { initialiseI18n } from '@/i18n';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) =>
          options ? `${key} ${JSON.stringify(options)}` : key,
      }),
    }),
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => ({
      i18n: { t: (key: string) => key },
      getCurrentLanguage: () => 'en-GB',
    }),
    () => jest.requireActual('@/i18n'),
  ])
);

jest.mock('@/shared/app/ThemeProvider', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/ThemeProvider', [
    () => ({
      ...jest.requireActual('@/shared/app/ThemeProvider'),
      useResolvedColorScheme: () => mockScheme.current,
    }),
    () => jest.requireActual('@/shared/app/ThemeProvider'),
  ])
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));

jest.mock('@/features/stats', () => ({
  usePaceCurve: () => ({ data: undefined }),
  BEST_EFFORTS_DEFAULT_PERIOD: '6m',
  bestEffortsHref: (period: string) => `/best-efforts?period=${period}`,
  bestEffortsPeriodFromDays: (days: number) => ({ 7: '7d', 0: 'all' })[days as 7 | 0],
}));

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

jest.mock('@/features/home/lib/formBar', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/home/lib/formBar', [
    () => {
      const actual = jest.requireActual('@/features/home/lib/formBar');
      return {
        formBarLayout: (...args: unknown[]) => {
          mockFormBar(...args);
          return actual.formBarLayout(...args);
        },
      };
    },
    () => jest.requireActual('@/features/home/lib/formBar'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-safe-area-context',
    [
      () => jest.requireActual('react-native-safe-area-context'),
      () => ({
        ...jest.requireActual('react-native-safe-area-context'),
        useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
      }),
    ],
    1
  )
);

const mockScheme = { current: 'light' as 'light' | 'dark' };

const mockFormBar = jest.fn();

const DEFAULTS = useDashboardPreferences.getState().summaryCard;

async function renderCardWithSeries(props: Partial<SummaryCardProps>) {
  const tree = await render(
    <SummaryCard
      heroValue={0}
      heroLabel="metrics.fitness"
      showSparkline
      supportingMetrics={[]}
      fitnessData={[52, 55, 61]}
      fatigueData={[50, 56, 60]}
      formData={[2, -1, 1]}
      {...props}
    />
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return tree;
}

async function renderCard(props: Partial<SummaryCardProps>) {
  const tree = await render(
    <SummaryCard
      heroValue={0}
      heroLabel="metrics.fitness"
      showSparkline
      supportingMetrics={[]}
      {...props}
    />
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return tree;
}

const ARROWS = /[↑↓→▲▼]/;

async function cardData(card: Parameters<typeof useSummaryCardData>[0]) {
  const { result } = await renderHook(() => useSummaryCardData(card, { awaitPrecomputed: true }));
  return result.current;
}

afterAll(settleVariants);

describe('SummaryCard', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/i18n', 0);
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('@/features/home/lib/formBar', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-safe-area-context', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('SummaryCard', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/i18n', 0);
      useVariant('@/shared/app/ThemeProvider', 0);
      useVariant('@/features/home/lib/formBar', 0);
    });

    afterEach(() => {
      useDashboardPreferences.setState({ summaryCard: DEFAULTS });
      mockScheme.current = 'light';
    });

    /** The card defers its sparklines until the first frame's interactions finish. */

    /** Fitness change beside the hero value and the days fitness rose. */

    describe('SummaryCard fitness change', () => {
      describe('formatSignedChange', () => {
        it('signs a rise and a fall and leaves zero bare', () => {
          expect(formatSignedChange(9)).toBe('+9');
          expect(formatSignedChange(-11)).toBe('-11');
          expect(formatSignedChange(0)).toBe('0');
        });
      });

      describe('the hero change', () => {
        it('prints a rise beside the hero value', async () => {
          const tree = await renderCardWithSeries({ fitnessDelta: 9 });
          expect(tree.getByTestId('summary-card-fitness-change').props.children).toContain('+9');
        });

        it("says a whole period in the period's words", async () => {
          const quarter = Array.from({ length: 90 }, (_, i) => 40 + i / 10);
          const tree = await renderCardWithSeries({
            fitnessDelta: 9,
            fitnessData: quarter,
            fatigueData: quarter,
            formData: quarter.map(() => 0),
            period: '3m',
          });
          expect(tree.getByTestId('summary-card-fitness-change').props.children).toBe(
            'summaryCardChange.period.3m {"change":"+9"}'
          );
        });

        it('says the days it has where the library is shorter than the period', async () => {
          const tree = await renderCardWithSeries({ fitnessDelta: 9, period: '3m' });
          expect(tree.getByTestId('summary-card-fitness-change').props.children).toBe(
            'summaryCardChange.window {"change":"+9","count":3}'
          );
        });
      });
    });

    describe('the period button', () => {
      const PERIOD_BUTTON = 'summary-card-period-button';

      beforeEach(() => {
        (settings.setSummaryCardChoice as jest.Mock).mockClear();
      });

      it('steps the stored period from 1M to 3M and from 1Y back to 1W', async () => {
        const tree = await renderCardWithSeries({ onPeriodPress: stepSummaryCardPeriod });
        await fireEvent.press(tree.getByTestId(PERIOD_BUTTON));
        expect(useDashboardPreferences.getState().summaryCard.period).toBe('3m');
        expect(settings.setSummaryCardChoice).toHaveBeenLastCalledWith(
          expect.objectContaining({ period: '3m' })
        );

        useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, period: '1y' } });
        await fireEvent.press(tree.getByTestId(PERIOD_BUTTON));
        expect(useDashboardPreferences.getState().summaryCard.period).toBe('7d');
      });

      it('reads 90 days at 3M and names the period alone on the button', async () => {
        useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, period: '3m' } });
        (fitness.getWellnessSparklines as jest.Mock).mockClear();
        const { result } = await renderHook(() => useSummaryCardData());
        expect(fitness.getWellnessSparklines).toHaveBeenCalledWith(90);
        expect(result.current.period).toBe('3m');

        const tree = await renderCardWithSeries({
          period: '3m',
          fitnessScale: { low: 40, high: 61 },
          onPeriodPress: jest.fn(),
        });
        expect(tree.getByTestId(PERIOD_BUTTON)).toHaveTextContent(/^period\.short\.3m$/);
        expect(tree.getByTestId(PERIOD_BUTTON).props.accessibilityLabel).toBe('period.long.3m');
        expect(tree.getByTestId(PERIOD_BUTTON).props.accessibilityRole).toBe('button');
      });

      it('does not fire the hero press', async () => {
        const onHeroPress = jest.fn();
        const onPeriodPress = jest.fn();
        const tree = await renderCardWithSeries({ onHeroPress, onPeriodPress });
        await fireEvent.press(tree.getByTestId(PERIOD_BUTTON));
        expect(onPeriodPress).toHaveBeenCalledTimes(1);
        expect(onHeroPress).not.toHaveBeenCalled();
      });

      it('is a label and not a button in the settings preview', async () => {
        const tree = await renderCardWithSeries({
          settingsPreview: true,
          onPeriodPress: jest.fn(),
        });
        expect(tree.queryByTestId(PERIOD_BUTTON)).toBeNull();
        expect(tree.getByTestId('summary-card-fitness-period')).toBeTruthy();
      });
    });

    describe('SummaryCard best efforts trophy', () => {
      it('draws the outline trophy when nothing is new', async () => {
        const tree = await renderCardWithSeries({ newBestEffortsDays: undefined });
        expect(tree.getByTestId('summary-card-best-efforts-button')).toBeTruthy();
        expect(tree.queryByTestId('summary-card-best-efforts-trophy')).toBeNull();
      });

      it('draws the trophy gold inside the shine when a best is new', async () => {
        const tree = await renderCardWithSeries({ newBestEffortsDays: 7 });
        expect(
          tree.getByTestId('summary-card-best-efforts-trophy', { includeHiddenElements: true })
        ).toBeTruthy();
        expect(tree.getByLabelText('bestEffortsScreen.titleNew')).toBeTruthy();
      });

      it('opens Best efforts on the period holding what is new, not the default', async () => {
        (router.push as jest.Mock).mockClear();
        const tree = await renderCardWithSeries({ newBestEffortsDays: 7 });
        await fireEvent.press(tree.getByTestId('summary-card-best-efforts-button'));
        expect(router.push).toHaveBeenLastCalledWith('/best-efforts?period=7d');
      });

      it('opens Best efforts on its default period without firing the hero press', async () => {
        const onHeroPress = jest.fn();
        (router.push as jest.Mock).mockClear();
        const tree = await renderCardWithSeries({ onHeroPress });
        await fireEvent.press(tree.getByTestId('summary-card-best-efforts-button'));
        expect(router.push).toHaveBeenLastCalledWith('/best-efforts?period=6m');
        expect(onHeroPress).not.toHaveBeenCalled();
      });

      it('draws no button in the settings preview', async () => {
        const tree = await renderCardWithSeries({ settingsPreview: true });
        expect(tree.queryByTestId('summary-card-best-efforts-button')).toBeNull();
      });
    });

    describe('SummaryCard Form hero', () => {
      it('offers Form as a hero in the summary card settings', async () => {
        const tree = await render(<SummaryCardSection />);
        const formButtons = tree.getAllByRole('button', { name: 'metrics.form' });
        await fireEvent.press(formButtons[formButtons.length - 1]);
        expect(useDashboardPreferences.getState().summaryCard.heroMetric).toBe('form');
      });

      it('keeps a stored Form hero and draws its value and zone', async () => {
        (settings.getSummaryCardChoice as jest.Mock).mockReturnValueOnce({
          ...DEFAULTS,
          heroMetric: 'form',
        });
        await initialiseDashboardPreferences();
        const card = summaryCardBundle({
          wellness: { fitness: 40, form: 8, formZone: 'greyZone', formText: '+8' },
        });
        const sparklines = {
          fitness: [39, 40],
          fatigue: [32, 32],
          form: [7, 8],
          formZone: ['greyZone', 'greyZone'],
          formText: ['+7', '+8'],
          hrv: [],
          rhr: [],
          hrvRead: [],
          rhrRead: [],
        };
        const { result } = await renderHook(() =>
          useSummaryCardData(card, { awaitPrecomputed: true, precomputedSparklines: sparklines })
        );
        const tree = await render(<SummaryCard {...result.current} />);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        expect(result.current.heroMetric).toBe('form');
        expect(tree.getByText('metrics.form')).toBeTruthy();
        expect(tree.getByText('+8')).toBeTruthy();
        expect(tree.getByText(/^formZones\./)).toBeTruthy();
        expect(tree.getByTestId('summary-card-sparkline')).toBeTruthy();

        const scrub = tree.UNSAFE_root.findAll(
          (node) => typeof node.props.onScrub === 'function'
        )[0].props.onScrub;
        await act(() => {
          scrub({
            fitness: 39,
            fatigue: 32,
            form: 7,
            formZone: 'greyZone',
            formText: '+7',
            dateLabel: 'Earlier day',
          });
        });
        expect(tree.getByText('+7')).toBeTruthy();
        expect(tree.queryByText('+8')).toBeNull();

        await act(() => scrub(null));
        await tree.rerender(<SummaryCard {...result.current} showSparkline={false} />);
        expect(tree.getByText('+8')).toBeTruthy();
        expect(tree.getByText(/^formZones\./)).toBeTruthy();
      });
    });

    describe('SummaryCard HRV values on filled days', () => {
      type Handlers = Record<string, (event?: Record<string, number>) => void>;

      function capturePans() {
        const built: ReturnType<typeof Gesture.Pan>[] = [];
        const pan = Gesture.Pan.bind(Gesture);
        jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
          const gesture = pan();
          built.push(gesture);
          return gesture;
        });
        return built;
      }

      async function settle(run: () => void = () => {}) {
        await act(async () => {
          run();
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }

      afterEach(() => jest.restoreAllMocks());

      async function mount() {
        const pans = capturePans();
        const tree = await render(
          <SummaryCard
            heroMetric="hrv"
            heroValue={62}
            heroLabel="metrics.hrv"
            hrvData={[50, 50, 62]}
            hrvRead={[true, false, true]}
            rhrData={[48, 46, 46]}
            rhrRead={[true, true, false]}
            showSparkline
            supportingMetrics={[]}
          />
        );
        await settle();
        await layoutViews(tree, 360, 300);
        // The sparkline's own surface, which the scrub maps a finger across.
        const surface = tree.UNSAFE_getByType(GestureDetector).props.children;
        const { width } = StyleSheet.flatten(surface.props.style) as { width: number };
        const handlers = (pans[pans.length - 1] as unknown as { handlers: Handlers }).handlers;
        const scrubTo = (index: number) =>
          settle(() => handlers.onStart?.({ x: (index / 2) * width }));
        return { tree, handlers, scrubTo };
      }

      describe('scrubbing the HRV sparkline', () => {
        it('reads the absent mark on a day carried forward and the reading on a day with one', async () => {
          const { tree, scrubTo } = await mount();

          await scrubTo(1);
          expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent(ABSENT, {
            exact: true,
          });
          expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent('46 units.bpm');

          await scrubTo(0);
          expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent('50 units.ms');
        });

        it('reads the absent mark for resting heart rate on its own filled day', async () => {
          const { tree, scrubTo } = await mount();

          await scrubTo(2);

          expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent('62 units.ms');
          expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent(ABSENT, {
            exact: true,
          });
        });

        it('reads today again on release', async () => {
          const { tree, handlers, scrubTo } = await mount();
          await scrubTo(1);

          await settle(() => handlers.onFinalize?.());

          expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent('62 units.ms');
        });
      });

      describe('the HRV hero at rest', () => {
        async function mountAtRest(props: {
          hrvData: number[];
          hrvRead?: boolean[];
          rhrData?: number[];
          rhrRead?: boolean[];
        }) {
          const tree = await render(
            <SummaryCard
              heroMetric="hrv"
              heroValue={ABSENT}
              heroLabel="metrics.hrv"
              showSparkline
              supportingMetrics={[]}
              {...props}
            />
          );
          await settle();
          await layoutViews(tree, 360, 300);
          return tree;
        }

        it('reads the absent mark when today has no reading of its own', async () => {
          const tree = await mountAtRest({
            hrvData: [48, 52, 52],
            hrvRead: [true, true, false],
            rhrData: [47, 45, 45],
            rhrRead: [true, true, false],
          });

          expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent(ABSENT, {
            exact: true,
          });
          expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent(ABSENT, {
            exact: true,
          });
        });

        it("reads today's own readings when today has them", async () => {
          const tree = await mountAtRest({
            hrvData: [48, 52, 55],
            hrvRead: [true, false, true],
            rhrData: [47, 45, 44],
            rhrRead: [true, false, true],
          });

          expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent('55 units.ms');
          expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent('44 units.bpm');
        });

        it('reads the last resting heart rate when its series is shorter than the HRV one', async () => {
          const tree = await mountAtRest({
            hrvData: [48, 52, 55],
            hrvRead: [true, true, true],
            rhrData: [47, 44],
            rhrRead: [true, true],
          });

          expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent('44 units.bpm');
        });
      });
    });

    describe('SummaryCard loading', () => {
      it('draws the skeleton and no dash while loading', async () => {
        const { queryByTestId, queryAllByText } = await render(
          <SummaryCardSkeleton heroMetric="fitness" showSparkline supportingCount={2} />
        );
        expect(queryByTestId('summary-card-skeleton')).toBeTruthy();
        expect(queryAllByText('-', { includeHiddenElements: true })).toHaveLength(0);
      });
    });

    describe('SummaryCard rendering', () => {
      describe('the form bar under the fitness sparkline', () => {
        it('draws each day in the zone the engine judged for it', async () => {
          mockFormBar.mockClear();

          await render(
            <SummaryCardSparkline
              fitnessData={[40, 100]}
              formData={[-8, -8]}
              formZoneData={['optimal', 'greyZone']}
              formTextData={['-20%', '-8%']}
              width={300}
            />
          );

          expect(mockFormBar).toHaveBeenLastCalledWith(
            ['optimal', 'greyZone'],
            300 - 2 * dotDisks().ring,
            { joined: false }
          );
        });
      });

      describe('form on a half-unit day', () => {
        // What the engine answers for each day's loads: one rounded form, with its
        // zone and text, for the hero, the supporting row and the sparkline. The
        // card prints those and derives none of them.
        it.each([
          ['ctl 50.5, atl 40.4', { fitness: 51, fatigue: 40, form: 11 }],
          ['ctl 40.5, atl 30.5', { fitness: 41, fatigue: 31, form: 10 }],
        ])('prints one form for %s in the hero and the supporting row', async (_day, day) => {
          useDashboardPreferences.setState({
            summaryCard: { ...DEFAULTS, heroMetric: 'fitness', supportingMetrics: ['form'] },
          });
          const printed = `+${day.form}`;
          const card = summaryCardBundle({
            wellness: {
              fitness: day.fitness,
              form: day.form,
              formZone: 'fresh',
              formText: printed,
            },
          });
          const sparklines = {
            fitness: [day.fitness - 1, day.fitness],
            fatigue: [day.fatigue, day.fatigue],
            form: [day.fitness - 1 - day.fatigue, day.form],
            formZone: ['fresh', 'fresh'],
            formText: [`+${day.fitness - 1 - day.fatigue}`, printed],
            hrv: [],
            rhr: [],
            hrvRead: [],
            rhrRead: [],
          };
          const { result } = await renderHook(() =>
            useSummaryCardData(card, { awaitPrecomputed: true, precomputedSparklines: sparklines })
          );

          const tree = await renderCard(result.current);

          expect(tree.getByText(new RegExp(`^\\${printed} formZones\\.`))).toBeTruthy();
          expect(tree.getByTestId('summary-card-metric-0')).toHaveTextContent(
            `metrics.form${printed}`
          );
        });
      });

      describe('form as the engine states it for the athlete', () => {
        async function supportingForm(formText: string | undefined) {
          useDashboardPreferences.setState({
            summaryCard: { ...DEFAULTS, heroMetric: 'fitness', supportingMetrics: ['form'] },
          });
          const card = summaryCardBundle({
            wellness: { fitness: 40, form: -8, ...(formText === undefined ? {} : { formText }) },
          });
          const sparklines = {
            fitness: [40, 40],
            fatigue: [48, 48],
            form: [-8, -8],
            formZone: [undefined, undefined],
            formText: [undefined, undefined],
            hrv: [],
            rhr: [],
            hrvRead: [],
            rhrRead: [],
          };
          return (
            await renderHook(() =>
              useSummaryCardData(card, {
                awaitPrecomputed: true,
                precomputedSparklines: sparklines,
              })
            )
          ).result.current.supportingMetrics[0].value;
        }

        it('prints the supporting form as the engine wrote it', async () => {
          expect(await supportingForm('-20%')).toBe('-20%');
          expect(await supportingForm('-8')).toBe('-8');
        });

        it('prints no number when the engine stated none', async () => {
          expect(await supportingForm(undefined)).toBe(ABSENT);
        });
      });

      describe('the hero metric in the supporting row', () => {
        it('is left out, so the card prints the hero figure once', async () => {
          useDashboardPreferences.setState({
            summaryCard: {
              ...DEFAULTS,
              heroMetric: 'fitness',
              supportingMetrics: ['fitness', 'ftp'],
            },
          });
          const { result } = await renderHook(() => useSummaryCardData());
          const tree = await renderCard(result.current);

          expect(result.current.supportingMetrics.map((metric) => metric.id)).toEqual(['ftp']);
          expect(tree.queryByTestId('summary-card-metric-1')).toBeNull();
        });
      });

      describe('a tap on a supporting metric', () => {
        const EVERY: MetricId[] = ['fitness', 'ftp', 'weekHours', 'weekCount'];

        it.each(EVERY)('opens the chart %s summarises', async (metric) => {
          useDashboardPreferences.setState({
            summaryCard: { ...DEFAULTS, heroMetric: 'hrv', supportingMetrics: [metric] },
          });
          const { result } = await renderHook(() => useSummaryCardData());
          const tree = await renderCard({ supportingMetrics: result.current.supportingMetrics });

          await fireEvent.press(tree.getByTestId('summary-card-metric-0'));

          expect(router.push).toHaveBeenLastCalledWith(summaryCardTarget(metric));
        });
      });
    });
  });

  describe('SummaryCardRealI18n', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@/i18n', 1);
      useVariant('@/shared/app/ThemeProvider', 1);
      useVariant('@/features/home/lib/formBar', 1);
    });

    // Mock split: @/i18n is the real instance, where the main file mocks it to return keys

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    afterEach(() => useDashboardPreferences.setState({ summaryCard: DEFAULTS }));

    /** The card defers its sparklines until the first frame's interactions finish. */

    /** Screen reader names: the judgement in words, no arrow. */

    describe('SummaryCard spoken trend', () => {
      /** Midnight UTC on 8 October 2026, the way the engine dates a wellness day. */
      const OCT_8 = 1_791_417_600;
      /** The bundle the engine hands the card, with the trend glyphs it judged and their baselines. */
      function bundle(overrides: Record<string, unknown> = {}) {
        return {
          wellness: {
            fitness: 42,
            fitnessTrend: '↑',
            fitnessPrevious: 40,
            fitnessPreviousDate: OCT_8,
            form: -3,
            hrv: 61,
            hrvTrend: '↓',
            hrvPrevious: 66,
            hrvPreviousDate: OCT_8,
            rhr: 52,
            rhrTrend: '↓',
            rhrPrevious: 49,
            rhrPreviousDate: OCT_8,
          },
          currentWeek: { count: 4, totalDuration: 4 * 3600 + 6 * 60 },
          prevWeek: { count: 4, totalDuration: 4 * 3600 },
          weekHoursTrend: '→',
          weekCountTrend: '→',
          ftpTrend: { latestFtp: null, previousFtp: null },
          // 3.57 m/s is 4:40 per kilometre, faster than the 3.45 m/s before, so the
          // engine drew '↑'.
          runPaceTrend: {
            latestPace: 3.57,
            previousPace: 3.45,
            previousDate: OCT_8,
            glyph: '↑',
            latestPaceMetricText: '4:40',
            latestPaceImperialText: '7:30',
            latestPaceMetricParts: { minutes: 4, seconds: 40 },
            latestPaceImperialParts: { minutes: 7, seconds: 30 },
            previousPaceMetricParts: { minutes: 4, seconds: 55 },
            previousPaceImperialParts: { minutes: 7, seconds: 55 },
          },
          swimPaceTrend: {},
          ...overrides,
        };
      }

      async function renderFromHook(
        heroMetric: 'fitness' | 'hrv',
        supportingMetrics: MetricId[],
        extra: Partial<SummaryCardProps> = {}
      ) {
        useDashboardPreferences.setState({
          summaryCard: { ...DEFAULTS, heroMetric, supportingMetrics, showSparkline: false },
        });
        const { result } = await renderHook(() =>
          useSummaryCardData(bundle() as never, { awaitPrecomputed: true })
        );
        const tree = await render(
          <SummaryCard {...result.current} showSparkline={false} {...extra} />
        );
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        return tree;
      }

      function metricLabel(index: number): string {
        return screen.getByTestId(`summary-card-metric-${index}`).props.accessibilityLabel;
      }

      describe('the summary card trend for a screen reader', () => {
        it('names a faster threshold pace as improved, in words, with no arrow', async () => {
          await renderFromHook('fitness', ['thresholdPace']);

          const label = metricLabel(0);
          expect(label).toContain('improved');
          expect(label).toContain('4 minutes 40 seconds per kilometre');
          expect(label).toContain('4 minutes 55 seconds per kilometre');
          expect(label).not.toMatch(ARROWS);
          expect(label).not.toMatch(/\d:\d\d/);
        });
      });
    });

    describe('SummaryCard trend baseline', () => {
      const DAY = 86_400;
      /** Midnight UTC on 8 October 2026, the way the engine dates a wellness day. */
      const OCT_8 = 1_791_417_600;
      const CARD = summaryCardBundle({
        wellness: {
          fitness: 62,
          fitnessTrend: '↑',
          fitnessPrevious: 60,
          fitnessPreviousDate: OCT_8,
          form: 10,
          formText: '+10',
          formPreviousText: '+14',
          formTrend: '↓',
          formPrevious: 14,
          formPreviousDate: OCT_8,
          hrv: 52,
          hrvTrend: '↑',
          hrvPrevious: 48,
          hrvPreviousDate: OCT_8,
          rhr: 47,
          // Resting heart rate fell, which the engine judged an improvement.
          rhrTrend: '↑',
          rhrPrevious: 50,
          rhrPreviousDate: OCT_8,
          weight: 71.2,
          weightTrend: '↓',
          weightPrevious: 72,
          weightPreviousDate: OCT_8 - 6 * DAY,
        },
        currentWeek: { count: 4, totalDuration: 7200 },
        prevWeek: { count: 2, totalDuration: 3600 },
        weekHoursTrend: '↑',
        weekCountTrend: '↑',
        ftpTrend: { latestFtp: 250, previousFtp: 240, previousDate: OCT_8 - 30 * DAY, glyph: '↑' },
        runPaceTrend: {},
        swimPaceTrend: {},
      });
      type Card = typeof CARD;

      function showing(heroMetric: 'fitness' | 'form' | 'hrv', supportingMetrics: MetricId[]) {
        useDashboardPreferences.setState({
          summaryCard: { ...DEFAULTS, heroMetric, showSparkline: false, supportingMetrics },
        });
      }

      describe('the arrows the card draws', () => {
        it('are the week and FTP arrows the engine judged, not a second judgement', async () => {
          showing('fitness', ['weekHours', 'weekCount', 'ftp']);
          // Each of these moves is past its deadband on the raw numbers, so an arrow
          // re-judged here would differ from the one the engine sent.
          const card = { ...CARD, weekHoursTrend: '→', weekCountTrend: '↓' } as Card;
          card.ftpTrend = { ...CARD.ftpTrend, glyph: '→' };

          const trends = (await cardData(card)).supportingMetrics.map((m) => m.trend);

          expect(trends).toEqual(['→', '↓', '→']);
        });

        it('draws no week or FTP arrow the engine did not send', async () => {
          showing('fitness', ['weekHours', 'weekCount', 'ftp']);
          const card = {
            ...CARD,
            weekHoursTrend: undefined,
            weekCountTrend: undefined,
            ftpTrend: { latestFtp: 250 },
          } as unknown as Card;

          const trends = (await cardData(card)).supportingMetrics.map((m) => m.trend);

          expect(trends).toEqual([undefined, undefined, undefined]);
        });
      });
    });
  });
});
