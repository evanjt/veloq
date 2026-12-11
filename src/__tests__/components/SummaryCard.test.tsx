import React from 'react';
import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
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
import { colors, darkColors, typography, verdictColor, type VerdictRung } from '@/theme';
import { layoutViews } from '../__shared__/layoutViews';
import { summaryCardBundle } from '../__shared__/summaryCardBundle';

const mockScheme = { current: 'light' as 'light' | 'dark' };
const mockFormBar = jest.fn();

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  }),
}));
jest.mock('@/i18n', () => ({
  i18n: { t: (key: string) => key },
  getCurrentLanguage: () => 'en-GB',
}));
jest.mock('@/shared/app/ThemeProvider', () => ({
  ...jest.requireActual('@/shared/app/ThemeProvider'),
  useResolvedColorScheme: () => mockScheme.current,
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
jest.mock('@/features/stats', () => ({ usePaceCurve: () => ({ data: undefined }) }));
jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));
jest.mock('@/features/home/lib/formBar', () => {
  const actual = jest.requireActual('@/features/home/lib/formBar');
  return {
    formBarLayout: (...args: unknown[]) => {
      mockFormBar(...args);
      return actual.formBarLayout(...args);
    },
  };
});

const DEFAULTS = useDashboardPreferences.getState().summaryCard;
afterEach(() => {
  useDashboardPreferences.setState({ summaryCard: DEFAULTS });
  mockScheme.current = 'light';
});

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

/** The card defers its sparklines until the first frame's interactions finish. */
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

describe('SummaryCard Form hero', () => {
  it('offers Form as a hero in the summary card settings', async () => {
    const tree = await render(<SummaryCardSection />);
    await fireEvent.press(tree.getByRole('button', { name: 'metrics.form' }));
    expect(useDashboardPreferences.getState().summaryCard.heroMetric).toBe('form');
  });

  vaultIt('greys the hero metric out of the supporting picker', async () => {
    useDashboardPreferences.setState({
      summaryCard: { ...DEFAULTS, heroMetric: 'form', supportingMetrics: ['form', 'ftp'] },
    });
    const tree = await render(<SummaryCardSection />);

    expect(
      tree.getByRole('switch', { name: 'metrics.form' }).props.accessibilityState
    ).toMatchObject({ checked: false, disabled: true });
    expect(
      tree.getByRole('switch', { name: 'metrics.eftp' }).props.accessibilityState
    ).toMatchObject({ checked: true, disabled: false });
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

    const scrub = tree.UNSAFE_root.findAll((node) => typeof node.props.onScrub === 'function')[0]
      .props.onScrub;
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
    const scrubTo = (index: number) => settle(() => handlers.onStart?.({ x: (index / 2) * width }));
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
      expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent(ABSENT, { exact: true });
      expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent('46 units.bpm');

      await scrubTo(0);
      expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent('50 units.ms');
    });

    it('reads the absent mark for resting heart rate on its own filled day', async () => {
      const { tree, scrubTo } = await mount();

      await scrubTo(2);

      expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent('62 units.ms');
      expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent(ABSENT, { exact: true });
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

      expect(tree.getByTestId('summary-card-hrv-value')).toHaveTextContent(ABSENT, { exact: true });
      expect(tree.getByTestId('summary-card-rhr-value')).toHaveTextContent(ABSENT, { exact: true });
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

const metrics = [
  { id: 'ftp' as const, label: 'FTP', value: '-', navigationTarget: '/a' },
  { id: 'weekHours' as const, label: 'Week', value: '-', navigationTarget: '/b' },
];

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

      expect(card.getByTestId('summary-card-hrv-value')).toHaveStyle({ color: colors.textPrimary });
      expect(card.getByTestId('summary-card-rhr-value')).toHaveStyle({ color: colors.textPrimary });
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
      expect(tree.getByTestId('summary-card-metric-0')).toHaveTextContent(`metrics.form${printed}`);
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
          useSummaryCardData(card, { awaitPrecomputed: true, precomputedSparklines: sparklines })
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
        summaryCard: { ...DEFAULTS, heroMetric: 'fitness', supportingMetrics: ['fitness', 'ftp'] },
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
      expect(label.textTransform).toBe(typography.statsLabel.textTransform);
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
          // A supporting metric opens its detail, so its label is the link ink, its unit is the
          // tertiary text, and its change glyph is drawn in the verdict rung of its direction.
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
