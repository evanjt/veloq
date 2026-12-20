import React from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Text } from 'react-native-paper';
import { router } from 'expo-router';
import { settings } from 'veloqrs';
import {
  SummaryCard,
  SummaryCardSkeleton,
  type SummaryCardProps,
} from '@/features/home/components/SummaryCard';
import { SummaryCardSparkline } from '@/features/home/components/SummaryCardSparkline';
import { formZoneColor } from '@/features/fitness';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { formatSignedChange, riseDayPoints } from '@/features/home/lib/fitnessChange';
import { summarySeriesColor } from '@/features/home/lib/summaryMetricColour';
import { summaryCardTarget } from '@/features/home/lib/summaryCardTargets';
import { SummaryCardSection } from '@/features/settings/components/SummaryCardSection';
import {
  initialiseDashboardPreferences,
  useDashboardPreferences,
  type MetricId,
} from '@/features/settings/stores/summaryCardPreferences';
import { ABSENT } from '@/shared/format/absent';
import { Card } from '@/shared/ui/Card';
import {
  colors,
  controlHeight,
  darkColors,
  typography,
  verdictColor,
  type VerdictRung,
} from '@/theme';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { summaryCardBundle } from '@/__tests__/__shared__/summaryCardBundle';
import { initialiseI18n } from '@/i18n';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { Icon } from '@/shared/ui/Icon';
import { NoticeBanner } from '@/shared/ui/NoticeBanner';
import { TextSeparator } from '@/shared/ui/TextSeparator';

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

function flat(style: unknown) {
  return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style) as
    Record<string, unknown> | undefined;
}

type Node = { props: { style?: unknown }; parent: Node | null } | null | undefined;

function rowAround(node: Node) {
  for (let at = node?.parent; at; at = at.parent) {
    const style = flat(at.props.style);
    if (style?.flexDirection === 'row') return style;
  }
  throw new Error('no row around the node');
}

const metrics = [
  { id: 'ftp' as const, label: 'FTP', value: '-', navigationTarget: '/fitness' as const },
  { id: 'weekHours' as const, label: 'Week', value: '-', navigationTarget: '/insights' as const },
];

const ARROWS = /[↑↓→▲▼]/;

async function cardData(card: Parameters<typeof useSummaryCardData>[0]) {
  const { result } = await renderHook(() => useSummaryCardData(card, { awaitPrecomputed: true }));
  return result.current;
}

async function renderCardSummaryCardRealI18n(props: SummaryCardProps) {
  const tree = await render(<SummaryCard {...props} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return tree;
}

const hidden = { includeHiddenElements: true } as const;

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

        vaultIt('prints nothing for a missing change', () => {
          expect(formatSignedChange(null)).toBeNull();
          expect(formatSignedChange(undefined)).toBeNull();
        });
      });

      describe('riseDayPoints', () => {
        vaultIt('places each marked day on the line at its index', () => {
          const points = riseDayPoints([40, 50, 60], [1], {
            width: 100,
            top: 0,
            height: 10,
            min: 40,
            max: 60,
          });
          expect(points).toEqual([{ x: 50, y: 5 }]);
        });

        vaultIt('drops an index outside the series', () => {
          expect(
            riseDayPoints([40, 50], [5], { width: 100, top: 0, height: 10, min: 40, max: 50 })
          ).toEqual([]);
        });
      });

      describe('the hero change', () => {
        it('prints a rise beside the hero value', async () => {
          const tree = await renderCardWithSeries({ fitnessDelta: 9 });
          expect(tree.getByTestId('summary-card-fitness-change').props.children).toContain('+9');
        });

        vaultIt('prints a fall', async () => {
          const tree = await renderCardWithSeries({ fitnessDelta: -4 });
          expect(tree.getByTestId('summary-card-fitness-change').props.children).toContain('-4');
        });

        vaultIt('prints nothing without a delta', async () => {
          const tree = await renderCardWithSeries({ fitnessDelta: undefined });
          expect(tree.queryByTestId('summary-card-fitness-change')).toBeNull();
        });
      });
    });

    describe('SummaryCard best efforts trophy', () => {
      it('draws the outline trophy when nothing is new', async () => {
        const tree = await renderCardWithSeries({ hasNewBestEfforts: false });
        expect(tree.getByTestId('summary-card-best-efforts-button')).toBeTruthy();
        expect(tree.queryByTestId('summary-card-best-efforts-trophy')).toBeNull();
      });

      it('draws the trophy gold inside the shine when a best is new', async () => {
        const tree = await renderCardWithSeries({ hasNewBestEfforts: true });
        expect(tree.getByTestId('summary-card-best-efforts-trophy')).toBeTruthy();
        expect(tree.getByLabelText('bestEffortsScreen.titleNew')).toBeTruthy();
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

      vaultIt('draws the trophy in the compact square, as small as the card row', async () => {
        const tree = await renderCardWithSeries({ hasNewBestEfforts: false });
        expect(tree.getByTestId('summary-card-best-efforts-button')).toHaveStyle({
          minWidth: controlHeight.buttonSm,
          minHeight: controlHeight.buttonSm,
        });
      });

      vaultIt('reserves the compact square for the trophy while the card loads', async () => {
        const tree = await render(
          <SummaryCardSkeleton heroMetric="fitness" showSparkline supportingCount={2} />
        );
        expect(
          tree.getByTestId('summary-card-best-efforts-placeholder', { includeHiddenElements: true })
        ).toHaveStyle({
          width: controlHeight.buttonSm,
          height: controlHeight.buttonSm,
        });
      });
    });

    describe('SummaryCard settings preview labels', () => {
      vaultIt('names the latest form zone beside a dot the zone bar draws', async () => {
        const tree = await renderCardWithSeries({
          settingsPreview: true,
          fitnessData: [40, 41, 42, 43],
          fatigueData: [40, 41, 42, 43],
          formData: [-2, -2, -2, 6],
          formZoneData: ['optimal', 'optimal', 'optimal', 'fresh'],
          formTextData: ['-2', '-2', '-2', '+6'],
        });
        const zoneColor = formZoneColor('fresh', false);
        expect(flat(tree.getByTestId('summary-card-key-form').props.style)?.backgroundColor).toBe(
          zoneColor
        );
        expect(tree.getByText(/formZones\.fresh/)).toBeTruthy();
        expect(mockFormBar).toHaveBeenLastCalledWith(
          ['optimal', 'optimal', 'optimal', 'fresh'],
          expect.any(Number)
        );
      });
    });

    describe('SummaryCard Form hero', () => {
      it('offers Form as a hero in the summary card settings', async () => {
        const tree = await render(<SummaryCardSection />);
        const formButtons = tree.getAllByRole('button', { name: 'metrics.form' });
        await fireEvent.press(formButtons[formButtons.length - 1]);
        expect(useDashboardPreferences.getState().summaryCard.heroMetric).toBe('form');
      });

      vaultIt('leaves the hero out of the supporting picker', async () => {
        useDashboardPreferences.setState({
          summaryCard: { ...DEFAULTS, heroMetric: 'form', supportingMetrics: ['form', 'ftp'] },
        });
        const tree = await render(<SummaryCardSection />);

        expect(tree.queryByTestId('settings-summary-card-metric-form')).toBeNull();
        expect(
          tree.getByTestId('settings-summary-card-metric-ftp').props.accessibilityState
        ).toMatchObject({ selected: true, disabled: false });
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

    /** The hero's rows wrap at large text. */

    vaultDescribe('the summary card hero at large text', () => {
      it('lets the fitness value row wrap the change line below the value', async () => {
        const tree = await renderCardWithSeries({ fitnessDelta: 3 });
        expect(rowAround(tree.getByTestId('summary-card-fitness-change')).flexWrap).toBe('wrap');
      });

      it('lets the fatigue and form line wrap', async () => {
        const tree = await renderCardWithSeries({ fitnessDelta: 3 });
        expect(rowAround(tree.getByText(/metrics\.fatigue/)).flexWrap).toBe('wrap');
      });

      it('gives the hero the width beside the profile button', async () => {
        const tree = await renderCardWithSeries({ fitnessDelta: 3 });
        expect(flat(tree.getByTestId('summary-card-hero').props.style)?.flex).toBe(1);
      });

      it('lets the HRV value row wrap the resting heart rate below', async () => {
        const tree = await renderCardWithSeries({
          heroMetric: 'hrv',
          heroLabel: 'metrics.hrv',
          hrvData: [50, 50, 62],
          rhrData: [48, 49, 47],
        });
        expect(rowAround(tree.getByTestId('summary-card-hrv-value')).flexWrap).toBe('wrap');
      });

      it('lets the plain hero row wrap its label', async () => {
        const tree = await renderCardWithSeries({ showSparkline: false, heroValue: 54 });
        expect(flat(tree.getByTestId('summary-card-hero').props.style)?.flex).toBe(1);
        expect(rowAround(tree.getByText('metrics.fitness')).flexWrap).toBe('wrap');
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
        vaultIt('uses the shared raised surface', async () => {
          const { tree } = await mount();
          expect(tree.UNSAFE_getByType(Card).props.variant).toBe('raised');
        });

        vaultIt('leaves horizontal spacing to the home stack', async () => {
          const { tree } = await mount();
          const frame = tree.UNSAFE_getByType(Card).parent;
          const style = StyleSheet.flatten(frame?.props.style) ?? {};

          expect(style).not.toHaveProperty('marginHorizontal');
          expect(style).not.toHaveProperty('marginBottom');
        });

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

      vaultIt('draws the settled values when not loading', async () => {
        const { queryByTestId, queryAllByText } = await render(
          <SummaryCard
            heroValue="-"
            heroLabel="Fitness"
            showSparkline={false}
            supportingMetrics={metrics}
          />
        );
        expect(queryByTestId('summary-card-skeleton')).toBeNull();
        expect(queryAllByText('-').length).toBeGreaterThan(0);
      });
    });

    describe('SummaryCard rendering', () => {
      describe('the way into settings', () => {
        vaultIt('is not on the card, since Settings is a tab of its own', async () => {
          const tree = await renderCard({
            fitnessData: [40, 41],
            fatigueData: [42, 43],
            formData: [-2, -2],
            formZoneData: ['greyZone', 'greyZone'],
            formTextData: ['-2', '-2'],
          });
          expect(tree.queryByLabelText('common.openSettings')).toBeNull();
        });
      });

      describe('the fitness sparkline', () => {
        vaultIt('mounts no row on a single day, as the HRV one does not', async () => {
          const one = await renderCard({
            fitnessData: [40],
            fatigueData: [42],
            formData: [-2],
            formZoneData: ['greyZone'],
            formTextData: ['-2'],
          });
          expect(one.queryByTestId('summary-card-sparkline')).toBeNull();

          const hrv = await renderCard({ heroMetric: 'hrv', hrvData: [55], rhrData: [48] });
          expect(hrv.queryByTestId('summary-card-hrv-sparkline')).toBeNull();
        });

        vaultIt('draws nothing of its own on a single day, whoever mounts it', async () => {
          const tree = await render(
            <SummaryCardSparkline
              fitnessData={[40]}
              fatigueData={[42]}
              formData={[-2]}
              formZoneData={['greyZone']}
              formTextData={['-2']}
              width={300}
            />
          );

          expect(tree.UNSAFE_queryAllByType(GestureDetector)).toHaveLength(0);
        });

        vaultIt('mounts on two days', async () => {
          const two = await renderCard({
            fitnessData: [40, 41],
            fatigueData: [42, 41],
            formData: [-2, 0],
            formZoneData: ['greyZone', 'greyZone'],
            formTextData: ['-2', '0'],
          });
          expect(two.getByTestId('summary-card-sparkline')).toBeTruthy();

          const hrv = await renderCard({ heroMetric: 'hrv', hrvData: [55, 57], rhrData: [48, 47] });
          expect(hrv.getByTestId('summary-card-hrv-sparkline')).toBeTruthy();
        });
      });

      describe('the HRV hero', () => {
        vaultIt('prints HRV and resting HR in primary ink, keyed by their series', async () => {
          const card = await renderCard({
            heroMetric: 'hrv',
            hrvData: [55, 58, 61],
            rhrData: [48, 47, 46],
          });

          expect(card.getByTestId('summary-card-hrv-value')).toHaveStyle({
            color: colors.textPrimary,
          });
          expect(card.getByTestId('summary-card-rhr-value')).toHaveStyle({
            color: colors.textPrimary,
          });
          expect(card.getByTestId('summary-card-key-hrv')).toHaveStyle({
            backgroundColor: colors.chartHrv,
          });
          expect(card.getByTestId('summary-card-key-rhr')).toHaveStyle({
            backgroundColor: colors.chartRhr,
          });
        });
      });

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

          expect(mockFormBar).toHaveBeenLastCalledWith(['optimal', 'greyZone'], 300);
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

      describe('a supporting metric tile', () => {
        vaultIt('sets the name first in the stats label role and the value after it', async () => {
          const tree = await renderCard({
            supportingMetrics: [
              {
                id: 'ftp',
                label: 'Lantern',
                value: 250,
                unit: 'W',
                trend: '↑',
                accessibilityLabel: 'Lantern 250 W, improved',
                navigationTarget: '/fitness',
              },
            ],
          });

          expect(tree.getByTestId('summary-card-metric-0-value')).toHaveTextContent('250 W');
          expect(tree.getByTestId('summary-card-metric-0-delta')).toHaveTextContent('↑');
          const label = StyleSheet.flatten(tree.getByText('Lantern').props.style);
          expect(label.textTransform).toBe(typography.label.textTransform);
          expect(tree.getByTestId('summary-card-metric-0')).toHaveTextContent('Lantern250 W↑');
          expect(tree.getByTestId('summary-card-metric-0').props.accessibilityLabel).toBe(
            'Lantern 250 W, improved'
          );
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

    vaultDescribe('SummaryCard text ink', () => {
      const CARD = summaryCardBundle({
        wellness: {
          fitness: 62,
          fatigue: 70,
          form: -8,
          hrv: 58,
          rhr: 47,
          fitnessTrend: '↑',
          hrvTrend: '↓',
        },
        currentWeek: { count: 3, totalDuration: 9000 },
        prevWeek: { count: 2, totalDuration: 7200 },
        ftpTrend: { latestFtp: 250, previousFtp: 245 },
        runPaceTrend: {},
        swimPaceTrend: {},
      });

      const SPARKLINES = {
        fitness: [58, 60, 62],
        fitnessDelta: 4,
        fitnessRiseDays: [1, 2],
        fatigue: [64, 68, 70],
        form: [-6, -8, -8],
        formZone: Array(3).fill('greyZone'),
        formText: Array(3).fill('0'),
        hrv: [55, 57, 58],
        rhr: [48, 47, 47],
        hrvRead: [true, true, true],
        rhrRead: [true, true, true],
      };

      async function renderInkCard(heroMetric: 'fitness' | 'form' | 'hrv', showSparkline: boolean) {
        useDashboardPreferences.setState({
          summaryCard: {
            ...DEFAULTS,
            heroMetric,
            showSparkline,
            supportingMetrics: ['fitness', 'hrv', 'ftp', 'form'],
          },
        });
        const { result } = await renderHook(() =>
          useSummaryCardData(CARD, { awaitPrecomputed: true, precomputedSparklines: SPARKLINES })
        );
        const tree = await render(<SummaryCard {...result.current} />);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        return tree;
      }

      function textColours(tree: Awaited<ReturnType<typeof renderInkCard>>): string[] {
        return tree.UNSAFE_root.findAll((node) => node.type === Text)
          .map((node) => StyleSheet.flatten(node.props.style)?.color)
          .filter((c): c is string => typeof c === 'string');
      }

      const VERDICT_RUNGS: VerdictRung[] = ['negative', 'caution', 'positive', 'neutral', 'record'];

      const CASES = (['light', 'dark'] as const).flatMap((scheme) =>
        (['fitness', 'form', 'hrv'] as const).flatMap((hero) =>
          [true, false].map((sparkline) => [scheme, hero, sparkline] as const)
        )
      );

      describe('the summary card text', () => {
        it.each(CASES)(
          'is primary or secondary ink in %s with a %s hero, sparkline %s',
          async (scheme, hero, sparkline) => {
            mockScheme.current = scheme;
            const palette = scheme === 'dark' ? darkColors : colors;
            const tree = await renderInkCard(hero, sparkline);

            const colours = textColours(tree);
            expect(colours.length).toBeGreaterThan(0);
            for (const colour of colours) {
              // A supporting metric's label is the secondary ink whether or not it opens a detail, its
              // unit is the tertiary text, and its change glyph is drawn in the verdict rung of its direction.
              expect([
                palette.textPrimary,
                palette.textSecondary,
                palette.textTertiary,
                palette.actionLink,
                ...VERDICT_RUNGS.map((rung) => verdictColor(rung, scheme === 'dark')),
              ]).toContain(colour);
            }
          }
        );

        it.each(['light', 'dark'] as const)(
          'keys the fitness value with a dot in its series colour in %s',
          async (scheme) => {
            mockScheme.current = scheme;
            const tree = await renderInkCard('fitness', true);

            expect(tree.getByTestId('summary-card-key-fitness')).toHaveStyle({
              backgroundColor: summarySeriesColor('fitness', scheme === 'dark'),
            });
            expect(tree.getByTestId('summary-card-key-fatigue')).toHaveStyle({
              backgroundColor: summarySeriesColor('fatigue', scheme === 'dark'),
            });
          }
        );

        it('keys HRV and resting heart rate with dots in their series colours', async () => {
          const tree = await renderInkCard('hrv', true);

          expect(tree.getByTestId('summary-card-key-hrv')).toHaveStyle({
            backgroundColor: summarySeriesColor('hrv', false),
          });
          expect(tree.getByTestId('summary-card-key-rhr')).toHaveStyle({
            backgroundColor: summarySeriesColor('rhr', false),
          });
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

        vaultIt(
          'names a resting heart rate that rose as declined, by its spoken name',
          async () => {
            await renderFromHook('fitness', ['rhr']);

            const label = metricLabel(0);
            expect(label).toBe('Resting heart rate 52, declined. Compared with 49 on 8 Oct');
          }
        );

        vaultIt(
          'says the week hours and the week before in words, and a flat week as steady',
          async () => {
            await renderFromHook('fitness', ['weekHours', 'weekCount']);

            expect(metricLabel(0)).toBe(
              'Week 4 hours 6 minutes, steady. Compared with 4 hours at this point last week'
            );
            expect(metricLabel(1)).not.toContain('#');
          }
        );

        vaultIt('names the hero trend with its judgement', async () => {
          await renderFromHook('fitness', [], { onHeroPress: () => {} });

          const hero = screen.getByLabelText(/^Fitness/);
          expect(hero.props.accessibilityLabel).toBe(
            'Fitness 42, improved. Compared with 40 on 8 Oct'
          );
        });

        vaultIt('names the HRV hero by its spoken name', async () => {
          await renderFromHook('hrv', []);

          const hero = screen.getByLabelText(/^Heart rate variability/);
          expect(hero.props.accessibilityLabel).toBe(
            'Heart rate variability 61, declined. Compared with 66 on 8 Oct'
          );
        });
      });
    });

    vaultDescribe('SummaryCard supporting row keys', () => {
      afterAll(() => {
        jest.restoreAllMocks();
      });

      const DAY = 86_400;
      const OCT_8 = 1_791_417_600;
      const CARD = summaryCardBundle({
        wellness: {
          fitness: 62,
          fitnessTrend: '↑',
          fitnessPrevious: 60,
          fitnessPreviousDate: OCT_8,
          form: 10,
          formTrend: '↓',
          formPrevious: 14,
          formPreviousDate: OCT_8,
          hrv: 52,
          hrvTrend: '↑',
          hrvPrevious: 48,
          hrvPreviousDate: OCT_8,
          rhr: 47,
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
      describe('the supporting row', () => {
        it('renders two tiles with one label and no duplicate-key warning', async () => {
          useDashboardPreferences.setState({
            summaryCard: {
              ...DEFAULTS,
              heroMetric: 'fitness',
              showSparkline: false,
              supportingMetrics: ['form', 'ftp'],
            },
          });
          const data = await cardData(CARD);
          const sameLabel = data.supportingMetrics.map((metric) => ({
            ...metric,
            label: 'Shared label',
          }));

          const error = jest.spyOn(console, 'error').mockImplementation(() => {});
          let tree: Awaited<ReturnType<typeof renderCardSummaryCardRealI18n>>;
          let keyWarnings: unknown[][];
          try {
            tree = await renderCardSummaryCardRealI18n({ ...data, supportingMetrics: sameLabel });
            keyWarnings = error.mock.calls.filter((args) => String(args[0]).includes('same key'));
          } finally {
            error.mockRestore();
          }

          expect(keyWarnings).toEqual([]);
          expect(tree.getByTestId('summary-card-metric-1')).toBeTruthy();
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
      describe('a supporting metric label', () => {
        vaultIt('names the earlier HRV reading and the day it was read', async () => {
          showing('fitness', ['hrv']);

          const tree = await renderCardSummaryCardRealI18n(await cardData(CARD));

          expect(tree.getByTestId('summary-card-metric-0').props.accessibilityLabel).toBe(
            'Heart rate variability 52, improved. Compared with 48 on 8 Oct'
          );
        });

        vaultIt('says improved for a resting heart rate that fell', async () => {
          showing('fitness', ['rhr']);

          expect((await cardData(CARD)).supportingMetrics[0].accessibilityLabel).toBe(
            'Resting heart rate 47, improved. Compared with 50 on 8 Oct'
          );
        });

        vaultIt(
          'says which way weight went, in the athlete units, against the week before',
          async () => {
            showing('fitness', ['weight']);

            expect((await cardData(CARD)).supportingMetrics[0].accessibilityLabel).toBe(
              'Weight 71.2kg, falling. Compared with 72kg on 2 Oct'
            );
          }
        );

        vaultIt('compares the week with the same part of the week before', async () => {
          showing('fitness', ['weekHours', 'weekCount']);

          const [hours, count] = (await cardData(CARD)).supportingMetrics;

          expect(hours.accessibilityLabel).toBe(
            'Week 2 hours, improved. Compared with 1 hour at this point last week'
          );
          expect(count.accessibilityLabel).toBe(
            'Activities 4, improved. Compared with 2 at this point last week'
          );
        });

        vaultIt('names the eFTP estimate the step was measured from', async () => {
          showing('fitness', ['ftp']);

          expect((await cardData(CARD)).supportingMetrics[0].accessibilityLabel).toBe(
            'eFTP 250, improved. Compared with 240 on 8 Sept'
          );
        });

        vaultIt('states only the value when the engine named no baseline', async () => {
          showing('fitness', ['hrv']);
          const card = {
            ...CARD,
            wellness: { ...CARD.wellness, hrvPrevious: undefined, hrvPreviousDate: undefined },
          } as unknown as Card;

          expect((await cardData(card)).supportingMetrics[0].accessibilityLabel).toBe(
            'Heart rate variability 52'
          );
        });

        vaultIt('states only the value when there is no arrow to explain', async () => {
          showing('fitness', ['hrv']);
          const card = {
            ...CARD,
            wellness: { ...CARD.wellness, hrvTrend: undefined },
          } as unknown as Card;

          expect((await cardData(card)).supportingMetrics[0].accessibilityLabel).toBe(
            'Heart rate variability 52'
          );
        });

        vaultIt('speaks the name alone, never the dash, for a metric with no reading', async () => {
          showing('fitness', ['ftp']);
          const card = { ...CARD, ftpTrend: {} } as unknown as Card;

          const tree = await renderCardSummaryCardRealI18n(await cardData(card));

          expect(tree.getByTestId('summary-card-metric-0').props.accessibilityLabel).toBe('eFTP');
        });
      });

      describe('the hero label', () => {
        vaultIt('names the earlier reading when the hero is a number and its arrow', async () => {
          showing('form', []);

          const tree = await renderCardSummaryCardRealI18n(await cardData(CARD));

          expect(tree.getByLabelText('Form +10, falling. Compared with +14 on 8 Oct')).toBeTruthy();
        });
      });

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

vaultDescribe('decorativeGlyphs', () => {
  beforeAll(() => {
    useVariant('react-i18next', 2);
    useVariant('@/i18n', 0);
    useVariant('@/shared/app/ThemeProvider', 1);
    useVariant('@/features/home/lib/formBar', 1);
    useVariant('veloqrs', 0);
    useVariant('react-native-safe-area-context', 1);
  });

  /**
   * Scenario: an icon glyph or a text separator drawn outside a control is a
   * stop of its own for a screen reader, which reads a private-use codepoint or
   * a lone dot, at the top of every screen that shows a banner.
   *
   * Expected behaviour: a glyph is hidden from screen readers unless it is given
   * a label, and then it is an image with that name; a separator is hidden and
   * still drawn; the summary card's supporting row is its metric buttons and
   * nothing between them.
   */

  describe('the shared icon', () => {
    it('is hidden from screen readers and still drawn when it carries no label', async () => {
      await render(<Icon testID="glyph" name="dog" size={16} color="#000000" />);

      expect(screen.queryByTestId('glyph')).toBeNull();
      expect(screen.getByTestId('glyph', hidden)).toBeTruthy();
    });

    it('is an image with that name when it carries a label', async () => {
      await render(<Icon name="dog" size={16} color="#000000" accessibilityLabel="Kennel open" />);

      expect(screen.getByRole('image', { name: 'Kennel open' })).toBeTruthy();
    });
  });

  describe('the text separator', () => {
    it('is drawn and not read', async () => {
      await render(<TextSeparator />);

      expect(screen.queryByText('·')).toBeNull();
      expect(screen.getByText('·', hidden)).toBeTruthy();
    });

    it('draws a bar when asked for one', async () => {
      await render(<TextSeparator mark="bar" />);

      expect(screen.getByText('|', hidden)).toBeTruthy();
    });
  });

  describe('the top banner', () => {
    it('draws its tone icon outside the screen reader order', async () => {
      await render(
        <NoticeBanner
          slot="syncError"
          tone="info"
          icon="dog"
          title="The kennel is open"
          testID="kennel-banner"
        />
      );

      expect(screen.getByText('The kennel is open')).toBeTruthy();
      expect(screen.queryAllByTestId('icon')).toHaveLength(0);
      expect(screen.getAllByTestId('icon', hidden)).toHaveLength(1);
    });
  });

  describe('the summary card supporting row', () => {
    const metric = (n: number) => ({
      id: (['hrv', 'rhr', 'weekHours', 'weekCount'] as const)[n - 1],
      label: `metric.${n}`,
      value: n,
      accessibilityLabel: `metric ${n}`,
      navigationTarget: '/fitness' as const,
    });

    it('is the four metric buttons and no separator between them', async () => {
      await render(
        <SummaryCard
          heroValue={0}
          heroLabel="metrics.fitness"
          showSparkline={false}
          supportingMetrics={[metric(1), metric(2), metric(3), metric(4)]}
        />
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      const row = screen.getByTestId('summary-card-supporting');
      expect(
        within(row)
          .getAllByRole('button')
          .map((b) => b.props.accessibilityLabel)
      ).toEqual(['metric 1', 'metric 2', 'metric 3', 'metric 4']);
      expect(within(row).queryAllByText('·')).toHaveLength(0);
      expect(within(row).getAllByText('·', hidden)).toHaveLength(3);
    });
  });
});
