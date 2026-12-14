import React from 'react';
import { StyleSheet, View, Text } from 'react-native';
import {
  act,
  fireEvent,
  render,
  waitFor,
  screen,
  renderHook,
  within,
} from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { formZoneColor } from '@/features/fitness/lib';
import type { EftpChange } from '@/features/fitness/lib/eftpChanges';
import { ChartDot, TriangleMark } from '@/shared/charts/ChartMarks';
import { ABSENT } from '@/shared/format/absent';
import { formatShortDate } from '@/shared/format/format';
import {
  colors,
  darkColors,
  colourTokens,
  chartStyles,
  typography,
  zoneColour,
  chartStreamColors,
} from '@/theme';
import type { WellnessData } from '@/types';
import { statedForm } from '@/__tests__/__shared__/statedForm';
import { FormZoneChart } from '@/features/fitness/components/FormZoneChart';
import { AttemptHistogramChart } from '@/features/routes/components/section/AttemptHistogramChart';
import { Y_LABEL_BOX, ChartCrosshair, useChartColors } from '@/shared/charts';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { Circle, Path, RoundedRect, Skia } from '@shopify/react-native-skia';
import { CurveChart } from '@/shared/charts/CurveChart';
import { CurveLine } from '@/shared/charts/CurvePaths';
import { RankRing } from '@/shared/charts/RankRing';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RangeCoverage, type FfiAttemptHistogram } from 'veloqrs';
import { WellnessTrendsChart } from '@/features/wellness/components/WellnessTrendsChart';
import { ActivityHeatmap } from '@/features/stats/components/ActivityHeatmap';
import { ZoneHistogram } from '@/shared/charts/ZoneHistogram';
import { TextLink } from '@/shared/ui/TextLink';
import { initialiseI18n, changeLanguage } from '@/i18n';
import { getEngine } from '@/shared/native/engine';
import { fitnessScreenRead } from '@/__tests__/__shared__/fitnessScreenRead';
import { WithScreenRead } from '@/__tests__/__shared__/withScreenRead';
import { formZoneLabel } from '@/features/fitness/lib/fitness';
import { SummaryCardHRVSparkline } from '@/features/home/components/SummaryCardHRVSparkline';
import { SummaryCardSparkline } from '@/features/home/components/SummaryCardSparkline';
import { chartStroke } from '@/shared/charts/chartMarks';

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => ({
      ...jest.requireActual('@/i18n'),
      i18n: { t: (key: string) => key },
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
    () => ({
      ...jest.requireActual('@/shared/app/ThemeProvider'),
      useResolvedColorScheme: () => mockSchemeFormReadoutPercent,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: mockDark }),
    }),
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      useTheme: () => ({ colors: { textSecondary: '#888', text: '#000' } }),
    }),
    () => ({
      ...jest.requireActual('@/shared/app'),
      useTheme: () => ({ isDark: mockSchemeFormReadoutPercent === 'dark' }),
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        // The ramp is one translation carrying its value, as the bundle's `{{value}} /wk` does.
        useTranslation: () => ({
          i18n: { language: 'en-GB' },
          t: (key: string, values?: { value?: string }) =>
            key === 'fitnessScreen.rampRateValue' ? `${values?.value} fitnessScreen.perWeek` : key,
        }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/source/useLibraryOrigin', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/source/useLibraryOrigin',
    [
      () => jest.requireActual('@/shared/app/source/useLibraryOrigin'),
      () => ({
        useLibraryOrigin: () => mockOrigin,
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => {
        const getEngine = jest.fn();
        return { getEngine, isEngineReady: () => getEngine() != null };
      },
    ],
    1
  )
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

const mockScheme = { current: 'light' as 'light' | 'dark' };

const CORNER_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48, rampRate: -1.25, formZone: 'greyZone', formText: '-8' },
  { id: '2026-04-02', ctl: 41, atl: 49, formZone: 'greyZone', formText: '-8' },
  { id: '2026-04-04', ctl: 50.5, atl: 40.4, rampRate: 6.2, formZone: 'fresh', formText: '+11' },
] as WellnessData[];

const CORNER_PERCENT_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48, formZone: 'optimal', formText: '-20%' },
] as WellnessData[];

function colourOf(node: ReactTestInstance) {
  return StyleSheet.flatten(node.props.style).color;
}

function fillOf(node: ReactTestInstance) {
  return StyleSheet.flatten(node.props.style).backgroundColor;
}

const PINNED_DAYS: WellnessData[] = [
  {
    id: '2026-03-01',
    ctl: 40,
    atl: 50,
    fitnessText: '40',
    fatigueText: '50',
    formZone: 'greyZone',
    formText: '-10',
  },
  {
    id: '2026-03-02',
    ctl: 41,
    atl: 49,
    fitnessText: '41',
    fatigueText: '49',
    formZone: 'greyZone',
    formText: '-8',
  },
  {
    id: '2026-03-04',
    ctl: 60,
    atl: 40,
    fitnessText: '60',
    fatigueText: '40',
    formZone: 'fresh',
    formText: '+20',
  },
] as WellnessData[];

const PINNED_PERCENT_DAYS: WellnessData[] = [
  {
    id: '2026-03-01',
    ctl: 40,
    atl: 50,
    fitnessText: '40',
    fatigueText: '50',
    formZone: 'optimal',
    formText: '-25%',
  },
  {
    id: '2026-03-02',
    ctl: 41,
    atl: 49,
    fitnessText: '41',
    fatigueText: '49',
    formZone: 'optimal',
    formText: '-20%',
  },
  {
    id: '2026-03-04',
    ctl: 60,
    atl: 40,
    fitnessText: '60',
    fatigueText: '40',
    formZone: 'transition',
    formText: '+33%',
  },
  // No fitness to divide by: the engine states no form for the day.
  { id: '2026-03-05', ctl: 0, atl: 12, fitnessText: '0', fatigueText: '12' },
] as WellnessData[];

const MISSING = '2026-03-03';

const EFTP_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-03', ctl: 42, atl: 47 },
] as WellnessData[];

const MARKS: EftpChange[] = [
  { date: '2026-04-02', eftp: 251, delta: 6, activityId: 'a1', activityName: 'Hill repeats' },
];

const LEGEND_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
] as WellnessData[];

const STEPPING_DAYS = statedForm([
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-03', ctl: 43, atl: 55 },
]);

const step = (el: Parameters<typeof fireEvent>[0], actionName: string) =>
  fireEvent(el, 'accessibilityAction', { nativeEvent: { actionName } });

let mockDark = false;

const DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-04', ctl: 50.5, atl: 40.4 },
] as WellnessData[];

const FORM_DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 60 },
  { id: '2026-04-02', ctl: 50, atl: 40 },
] as WellnessData[];

const HISTOGRAM: FfiAttemptHistogram = {
  startSecs: 300,
  binWidthSecs: 30,
  counts: [3, 2, 4],
  binned: 9,
  unbinnedOutsideBand: 0,
};

const HEIGHT = 200;

function colourOfChartValueAxis(node: ReactTestInstance) {
  const text = node.props.style === undefined ? node.findByType(Text) : node;
  return StyleSheet.flatten(text.props.style).color;
}

function topOf(node: ReactTestInstance) {
  return StyleSheet.flatten(node.props.style).top as number;
}

function gutterLabels(tree: Awaited<ReturnType<typeof render>>, testID: string) {
  return tree.queryAllByTestId(new RegExp(`^${testID}-\\d+$`));
}

const mockOrigin = { intervals: true, garmin: false };

type Tree = Awaited<ReturnType<typeof render>>;

const DAYSFitnessChart2 = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-03', ctl: 43, atl: 55 },
] as WellnessData[];

const light = colourTokens.light;

async function layOut(tree: Tree) {
  for (const node of tree.UNSAFE_getAllByType(View).filter((n) => n.props.onLayout)) {
    await act(async () => {
      await fireEvent(node, 'layout', { nativeEvent: { layout: { width: 360, height: 240 } } });
    });
  }
}

const circles = (tree: Tree) => tree.UNSAFE_queryAllByType(Circle).map((c) => c.props);

let pathSpy: jest.SpyInstance;

const NEUTRAL_TEXT = new Set(
  [colors, darkColors].flatMap((palette) =>
    Object.entries(palette)
      .filter(([key]) => key.startsWith('text'))
      .map(([, value]) => String(value).toUpperCase())
  )
);

const SERIES_TONES = new Set(
  [
    ...[colors, darkColors].flatMap((palette) =>
      Object.entries(palette)
        .filter(([key]) => /^(chart|fitness|fatigue|form|zone|mark|sport)/.test(key))
        .map(([, value]) => value)
    ),
    ...[1, 2, 3, 4, 5, 6, 7].flatMap((zone) => [false, true].map((dark) => zoneColour(zone, dark))),
  ]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.toUpperCase())
    .filter((value) => !NEUTRAL_TEXT.has(value))
);

function textStyles(tree: Tree) {
  const links = new Set(
    tree.UNSAFE_queryAllByType(TextLink).flatMap((link) => link.findAllByType(Text))
  );
  return tree
    .UNSAFE_getAllByType(Text)
    .filter((node) => !links.has(node))
    .map((node) => ({
      text: [node.props.children].flat(Infinity).join(''),
      style: StyleSheet.flatten(node.props.style) ?? {},
    }));
}

function expectChartText(tree: Tree) {
  const texts = textStyles(tree);
  expect(texts.length).toBeGreaterThan(0);
  const small = texts.filter(({ style }) => (style.fontSize ?? 14) < 12);
  expect(small.map(({ text, style }) => `${text}: ${style.fontSize}`)).toEqual([]);
  const tinted = texts.filter(
    ({ style }) => typeof style.color === 'string' && SERIES_TONES.has(style.color.toUpperCase())
  );
  expect(tinted.map(({ text, style }) => `${text}: ${style.color}`)).toEqual([]);
}

const LOAD_DAYS = statedForm(
  Array.from({ length: 14 }, (_, i) => ({
    id: `2026-04-${String(i + 1).padStart(2, '0')}`,
    ctl: 40 + i,
    atl: 48 - (i % 6) * 3,
    rampRate: i % 2 ? 1.4 : -0.8,
    hrv: 60 + (i % 5),
    restingHR: 50,
    weight: 71.5,
  }))
);

const DAYSFitnessChartZoneLabels = statedForm([{ id: '2026-09-12', ctl: 40, atl: 43 }]);

async function cornerForm(day: Record<string, unknown>) {
  await render(<FitnessChart data={[{ id: '2026-09-12', ...day }] as never} />);
  return screen.getByTestId('fitness-form-value');
}

let mockSchemeFormReadoutPercent: 'light' | 'dark' = 'light';

const SERIES_DAYS = [40, 41, 43, 42, 44, 45, 46];

afterAll(settleVariants);

describe('FitnessChart', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/source/useLibraryOrigin', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('react-native-iap', 0);
  });

  describe('FitnessChart', () => {
    beforeAll(() => {
      useVariant('@/i18n', 0);
      useVariant('@/shared/app/ThemeProvider', 0);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/source/useLibraryOrigin', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('react-native-iap', 0);
    });

    describe('FitnessChart', () => {
      beforeAll(() => {
        useVariant('@/i18n', 0);
        useVariant('@/shared/app/ThemeProvider', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/app', 0);
      });

      /**
       * Scenario: the Fitness & Fatigue chart is the one readout of the day's loads on the fitness tab.
       *
       * Expected behaviour: the corner carries form and the ramp for the newest or the pinned day, a
       * pinned day with no row reads the absent mark, eFTP marks draw in the power colour, the legend
       * items are switches, and the plot steps by accessibility action.
       */

      // The same first day as the engine states it for an athlete who reads form as a share of fitness.

      describe('the fitness chart corner', () => {
        beforeAll(() => useVariant('react-i18next', 1));

        it("reads the newest day's form and ramp with nothing pinned", async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('+11', { exact: true });
          expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent(
            '+6.2 fitnessScreen.perWeek',
            {
              exact: true,
            }
          );
        });

        it("follows the pinned day's own form and ramp", async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-8', { exact: true });
          expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent(
            '-1.3 fitnessScreen.perWeek',
            {
              exact: true,
            }
          );
        });

        vaultIt('keys form to its zone by a swatch, with the number in text colour', async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />);

          expect(colourOf(tree.getByTestId('fitness-form-value'))).toBe(colors.textPrimary);
          expect(fillOf(tree.getByTestId('fitness-form-key'))).toBe(
            formZoneColor('greyZone', false)
          );
        });

        it('prints the percentage of fitness the engine stated, with its zone', async () => {
          const tree = await render(
            <FitnessChart data={CORNER_PERCENT_DAYS} selectedDate="2026-04-01" />
          );

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-20%', { exact: true });
          expect(fillOf(tree.getByTestId('fitness-form-key'))).toBe(
            formZoneColor('optimal', false)
          );
        });

        it('shows no ramp on a day that logs none', async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-02" />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-8', { exact: true });
          expect(tree.queryByTestId('fitness-ramp-value')).toBeNull();
        });

        it('reads the absent mark for form and shows no ramp on a pinned day with no row', async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-03" />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
          expect(tree.queryByTestId('fitness-form-key')).toBeNull();
          expect(tree.queryByTestId('fitness-ramp-value')).toBeNull();
        });

        vaultIt('moves with the pin and back to the newest day', async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />);
          expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent(
            '-1.3 fitnessScreen.perWeek',
            {
              exact: true,
            }
          );

          await tree.rerender(<FitnessChart data={CORNER_DAYS} selectedDate={null} />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('+11', { exact: true });
          expect(tree.getByTestId('fitness-ramp-value')).toHaveTextContent(
            '+6.2 fitnessScreen.perWeek',
            {
              exact: true,
            }
          );
        });
      });

      // The same days as the engine states them for an athlete who reads form as a share of fitness.

      /** 3 March sits between two rows and has none of its own. */

      describe('the fitness chart readout lines', () => {
        /**
         * Scenario: the readout was four stacked tiles, with the ramp wrapping onto a second line.
         *
         * Expected behaviour: two lines at the default text size whatever the day holds: the date
         * and the three values on the first, the form zone and the ramp on the second.
         */
        it('sets the date and the three values on line 1 and the zone and ramp on line 2', async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} />);

          const first = within(tree.getByTestId('fitness-readout-values'));
          for (const id of [
            'fitness-chart-day',
            'fitness-ctl-value',
            'fitness-atl-value',
            'fitness-form-value',
          ]) {
            expect(first.getByTestId(id)).toBeTruthy();
          }
          const second = within(tree.getByTestId('fitness-readout-notes'));
          expect(second.getByTestId('fitness-form-zone')).toBeTruthy();
          expect(second.getByTestId('fitness-ramp-value')).toBeTruthy();
          expect(first.queryByTestId('fitness-ramp-value')).toBeNull();
        });

        it('keeps line 2 when the day has no ramp and no zone', async () => {
          const tree = await render(<FitnessChart data={CORNER_DAYS} selectedDate="2026-04-03" />);

          expect(tree.getByTestId('fitness-readout-notes')).toBeTruthy();
          expect(tree.queryByTestId('fitness-ramp-value')).toBeNull();
          expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
        });
      });

      describe('the fitness chart header on a pinned day with no row', () => {
        it('reads the absent mark rather than the newest day', async () => {
          const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

          expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent(ABSENT, { exact: true });
          expect(tree.getByTestId('fitness-atl-value')).toHaveTextContent(ABSENT, { exact: true });
        });

        it('reads the absent mark rather than the day selected before it', async () => {
          const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-02" />);
          expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent('41');

          await tree.rerender(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

          expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent(ABSENT, { exact: true });
          expect(tree.getByTestId('fitness-atl-value')).toHaveTextContent(ABSENT, { exact: true });
        });

        it('still reads the pinned day when it has a row', async () => {
          const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-01" />);

          expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent('40');
        });
      });

      describe('the readout form on a pinned day with no row', () => {
        it("reads the absent mark and names no zone rather than the newest day's", async () => {
          const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
          expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
        });

        it('reads the absent mark rather than the day selected before it', async () => {
          const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-02" />);
          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-8');

          await tree.rerender(<FitnessChart data={PINNED_DAYS} selectedDate={MISSING} />);

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
          expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
        });
      });

      describe('the readout form zone', () => {
        // -8 on fitness 41 is about -20 per cent: optimal as a percentage, grey in
        // absolute TSB. The chart shows whichever the engine stated.
        it('follows the percentage the engine stated', async () => {
          const tree = await render(
            <FitnessChart data={PINNED_PERCENT_DAYS} selectedDate="2026-03-02" />
          );

          expect(tree.getByTestId('fitness-form-zone')).toHaveTextContent('formZones.optimal');
        });

        it('stays on absolute TSB when the engine stated that', async () => {
          const tree = await render(<FitnessChart data={PINNED_DAYS} selectedDate="2026-03-02" />);

          expect(tree.getByTestId('fitness-form-zone')).toHaveTextContent('formZones.greyZone');
        });
      });

      describe('the readout form under form as a percentage', () => {
        it('prints the percentage the zone was judged on', async () => {
          const tree = await render(
            <FitnessChart data={PINNED_PERCENT_DAYS} selectedDate="2026-03-02" />
          );

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('-20%');
          expect(tree.getByTestId('fitness-form-zone')).toHaveTextContent('formZones.optimal');
        });

        it('shows no number and no zone for a day the engine stated none for', async () => {
          const tree = await render(
            <FitnessChart data={PINNED_PERCENT_DAYS} selectedDate="2026-03-05" />
          );

          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(ABSENT, { exact: true });
          expect(tree.queryByTestId('fitness-form-zone')).toBeNull();
        });
      });

      afterEach(() => {
        mockScheme.current = 'light';
      });

      describe('the eFTP marks on the fitness chart', () => {
        vaultIt.each([
          ['light', colors.chartFtp, colors.fitness],
          ['dark', darkColors.chartFtp, darkColors.fitness],
        ] as const)('draw in the power colour in %s', async (scheme, power, fitnessLine) => {
          mockScheme.current = scheme;
          const tree = await render(<FitnessChart data={EFTP_DAYS} markers={MARKS} />);
          const plot = tree.getByTestId('fitness-chart-surface');
          const canvas = plot.findAll(
            (node) => node.type === View && Boolean(node.props.onLayout)
          )[0];
          await act(() =>
            fireEvent(canvas, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } })
          );

          const marks = tree.UNSAFE_queryAllByType(TriangleMark);
          expect(marks).toHaveLength(1);
          expect(marks[0].props.color).toBe(power);
          expect(marks[0].props.color).not.toBe(fitnessLine);
        });
      });

      describe('the fitness chart legend', () => {
        it('names Veloq when a day holds Veloq figures and says nothing otherwise', async () => {
          const marked = [
            { id: '2026-04-01', ctl: 40, atl: 48, source: 'intervals' },
            { id: '2026-04-02', ctl: 41, atl: 49, source: 'intervals+veloq' },
          ] as WellnessData[];

          const withShare = await render(<FitnessChart data={marked} />);
          expect(withShare.getByTestId('fitness-legend-veloq')).toBeTruthy();

          const served = await render(<FitnessChart data={LEGEND_DAYS} />);
          expect(served.queryByTestId('fitness-legend-veloq')).toBeNull();
        });

        it('marks every day holding Veloq figures on the plot, and no served day', async () => {
          const days = [
            { id: '2026-04-01', ctl: 40, atl: 48, source: 'intervals' },
            { id: '2026-04-02', ctl: 41, atl: 49, source: 'intervals+veloq' },
            { id: '2026-04-03', ctl: 42, atl: 50, source: 'veloq' },
            { id: '2026-04-04', ctl: 43, atl: 51, source: 'intervals+veloq' },
          ] as WellnessData[];
          const sized = async (data: WellnessData[]) => {
            const tree = await render(<FitnessChart data={data} />);
            const canvas = tree
              .getByTestId('fitness-chart-surface')
              .findAll((node) => node.type === View && Boolean(node.props.onLayout))[0];
            await act(() =>
              fireEvent(canvas, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } })
            );
            return tree;
          };

          const marked = await sized(days);
          expect(marked.UNSAFE_queryAllByType(ChartDot)).toHaveLength(3);

          const served = await sized(LEGEND_DAYS);
          expect(served.UNSAFE_queryAllByType(ChartDot)).toHaveLength(0);
        });

        vaultIt.each(['fitness.fitnessCTL', 'fitness.fatigueATL'])(
          'exposes %s as a switch',
          async (name) => {
            const tree = await render(<FitnessChart data={LEGEND_DAYS} />);
            const item = () => tree.getByRole('switch', { name });

            expect(item().props.accessibilityState).toMatchObject({ checked: true });
            expect(item().props.accessibilityState.selected).toBeUndefined();
            await fireEvent.press(item());
            expect(item().props.accessibilityState).toMatchObject({ checked: false });
            await fireEvent.press(item());
            expect(item().props.accessibilityState).toMatchObject({ checked: true });
          }
        );
      });

      describe('stepping the fitness chart', () => {
        vaultIt(
          'is one adjustable element whose value names the stepped day and its values',
          async () => {
            const onDateSelect = jest.fn();
            const tree = await render(
              <FitnessChart data={STEPPING_DAYS} onDateSelect={onDateSelect} />
            );
            const surface = tree.getByTestId('fitness-chart-surface');

            expect(surface.props.accessibilityRole).toBe('adjustable');
            expect(surface.props.accessible).toBe(true);

            await step(surface, 'increment');
            await step(surface, 'increment');

            const value = tree.getByTestId('fitness-chart-surface').props.accessibilityValue.text;
            expect(value).toContain(formatShortDate('2026-04-02'));
            expect(value).toContain('metrics.fitness 41');
            expect(value).toContain('metrics.fatigue 49');
            expect(value).toContain('metrics.form -8');
            expect(onDateSelect).toHaveBeenLastCalledWith('2026-04-02');
            expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent('41');
          }
        );

        vaultIt('names the newest day when stepped back from rest', async () => {
          const tree = await render(<FitnessChart data={STEPPING_DAYS} />);

          await step(tree.getByTestId('fitness-chart-surface'), 'decrement');

          const value = tree.getByTestId('fitness-chart-surface').props.accessibilityValue.text;
          expect(value).toContain(formatShortDate('2026-04-03'));
          expect(value).toContain('metrics.fitness 43');
        });
      });
    });

    describe('chartValueAxis', () => {
      beforeAll(() => {
        useVariant('@/i18n', 1);
        useVariant('@/shared/app/ThemeProvider', 1);
        useVariant('veloqrs', 0);
        useVariant('@/shared/app', 1);
      });

      /**
       * Scenario: a chart's value axis sits in a gutter beside its plot, one label per
       * tick centred on the tick's value, in the one axis label style.
       *
       * Expected behaviour: the fitness chart's gutter labels the rounded top of its
       * domain; the form chart puts its zero label on the zero line; every axis label
       * reads the shared style's dark colour in dark mode.
       */

      afterEach(() => {
        mockDark = false;
      });

      /** Form runs from -20 to +10, inside the chart's fixed -35 to +30 floor. */

      /** The colour a label draws in, read off the text it renders when the label is a component. */

      /** The positioned labels of a gutter, top tick first. */

      describe('the chart value axis', () => {
        it('draws the plot at the plot height whatever the readout holds', async () => {
          const tree = await render(<FitnessChart data={DAYS} plotHeight={140} />);

          // The box holds the plot and half a caption line of label padding above and below it.
          const style = StyleSheet.flatten(tree.getByTestId('fitness-chart-plot-row').props.style);
          expect(style.height).toBe(140 + typography.caption.lineHeight);
        });

        vaultIt('draws the form plot at its height, with its padding around it', async () => {
          const tree = await render(<FormZoneChart data={FORM_DAYS} height={96} />);

          // Half a caption line of padding above the plot, and below it half a line plus the date row.
          const style = StyleSheet.flatten(tree.getByTestId('form-chart-surface').props.style);
          expect(style.height).toBe(96 + 2 * typography.caption.lineHeight);
        });

        it('labels the rounded top of the fitness domain in the gutter', async () => {
          const tree = await render(<FitnessChart data={DAYS} />);
          await layoutViews(tree, 300, HEIGHT);

          const labels = gutterLabels(tree, 'fitness-chart-y-axis').map((n) => n.props.children);
          expect(labels).toEqual(['0', '20', '40', '60']);
        });

        vaultIt('ends the form chart zero label on the zero line', async () => {
          const tree = await render(<FormZoneChart data={FORM_DAYS} height={HEIGHT} />);
          await layoutViews(tree, 300, HEIGHT);

          const labels = gutterLabels(tree, 'form-chart-y-axis');
          const zero = labels.find((n) => n.props.children === '0');
          expect(zero).toBeDefined();
          // The days state no form, so the domain is the fixed -30 to +30, over the plot inside half a label line of padding,
          // above the card's date row, one label line, under the plot.
          const plotTop = Y_LABEL_BOX / 2;
          const plotBottom = HEIGHT - Y_LABEL_BOX / 2 - Y_LABEL_BOX;
          const zeroY = plotTop + (30 / 60) * (plotBottom - plotTop);
          // The label's box grows with the text scale, and its bottom edge sits on the line.
          const boxHeight = StyleSheet.flatten(zero!.props.style).height as number;
          expect(boxHeight).toBeGreaterThanOrEqual(Y_LABEL_BOX);
          expect(topOf(zero!) + boxHeight).toBeCloseTo(zeroY, 5);
        });

        vaultIt('reads the shared secondary colour on every axis label in dark mode', async () => {
          mockDark = true;
          const fitness = await render(<FitnessChart data={DAYS} />);
          await layoutViews(fitness, 300, HEIGHT);
          const form = await render(<FormZoneChart data={FORM_DAYS} height={HEIGHT} />);
          await layoutViews(form, 300, HEIGHT);
          const histogram = await render(
            <AttemptHistogramChart histogram={HISTOGRAM} activityType="Ride" isDark />
          );

          const labels = [
            ...gutterLabels(fitness, 'fitness-chart-y-axis'),
            ...gutterLabels(form, 'form-chart-y-axis'),
            ...histogram.getByTestId('attempt-histogram-x-axis').children,
          ] as ReactTestInstance[];
          expect(labels.length).toBeGreaterThan(6);
          for (const label of labels)
            expect(colourOfChartValueAxis(label)).toBe(darkColors.textSecondary);
        });
      });
    });
  });

  vaultDescribe('FitnessChart', () => {
    beforeAll(() => {
      useVariant('@/i18n', 1);
      useVariant('@/shared/app/ThemeProvider', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/app', 2);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/source/useLibraryOrigin', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('react-native-iap', 0);
    });

    describe('FitnessChartEmptyCause', () => {
      beforeAll(() => {
        useVariant('veloqrs', 1);
        useVariant('@/shared/app', 2);
        useVariant('react-i18next', 1);
        useVariant('@/shared/app/source/useLibraryOrigin', 1);
        useVariant('@/shared/native/engine', 0);
        useVariant('react-native-iap', 0);
      });

      // Mock split: @/shared/app is only useTheme and useLibraryOrigin is mocked
      /**
       * Scenario: the fitness chart has no wellness days to draw for the range.
       *
       * Expected behaviour: it says where fitness, fatigue and form come from, so the
       * empty chart names what is missing rather than only that something is.
       */

      it('blames intervals.icu beside the empty line when that account feeds the library', () => {
        mockOrigin.intervals = true;
        const tree = render(<FitnessChart data={[]} />);

        expect(tree.getByText('fitness.noData')).toBeTruthy();
        expect(tree.getByText('fitness.noDataCause')).toBeTruthy();
      });

      it('names the switch beside the empty line when it withholds the only figures there are', () => {
        mockOrigin.intervals = false;
        const tree = render(<FitnessChart data={[]} figuresWithheld />);

        expect(tree.getByText('fitness.noData')).toBeTruthy();
        expect(tree.getByText('fitness.noDataCauseFiguresOff')).toBeTruthy();
        expect(tree.queryByText('fitness.noDataCauseOwnLoad')).toBeNull();
      });

      it('blames the own load beside the empty line when no intervals.icu account feeds the library', () => {
        mockOrigin.intervals = false;
        const tree = render(<FitnessChart data={[]} />);

        expect(tree.getByText('fitness.noData')).toBeTruthy();
        expect(tree.getByText('fitness.noDataCauseOwnLoad')).toBeTruthy();
      });
    });

    describe('chartMarkSet', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/shared/app', 0);
        useVariant('react-i18next', 0);
        useVariant('@/shared/app/source/useLibraryOrigin', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: each chart drew its lines, dots and bars at its own sizes. Lines
       * ran from 0.75 to 2.5px with mitred joins, a scrub drew a dot on the series in
       * one chart and nothing in the rest, bars ran square and as wide as the gap,
       * and a record was a halo of whatever colour the caller passed.
       *
       * Expected behaviour: one mark set. A 2px round-joined line, an 8px dot in a
       * 2px surface ring on every scrubbed line, bars capped at 24px with rounded
       * ends, and the record a gold ring.
       */

      beforeEach(() => {
        // The mock parses no path, so a line would draw nothing to inspect.
        pathSpy = jest
          .spyOn(Skia.Path, 'MakeFromSVGString')
          .mockImplementation(((d: string) => ({ d })) as never);
      });

      afterEach(() => pathSpy.mockRestore());

      describe('a chart line', () => {
        it('is drawn at 2px with round joins and caps', async () => {
          const tree = await render(
            <CurveLine
              points={[
                { x: 0, y: 0 },
                { x: 10, y: 20 },
                { x: 20, y: 0 },
              ]}
              color={colors.fitness}
            />
          );
          const path = tree.UNSAFE_getByType(Path).props;
          expect(path.strokeWidth).toBe(2);
          expect(path.strokeJoin).toBe('round');
          expect(path.strokeCap).toBe('round');
        });
      });

      describe('the fitness chart after a scrub', () => {
        it('marks the scrubbed day with a ringed dot on both lines', async () => {
          const tree = await render(<FitnessChart data={DAYSFitnessChart2} />);
          await layOut(tree);
          const fills = () => circles(tree).filter((c) => c.r === 4);
          expect(fills()).toHaveLength(0);

          const surface = tree.getByTestId('fitness-chart-surface');
          await act(async () => {
            await fireEvent(surface, 'accessibilityAction', {
              nativeEvent: { actionName: 'increment' },
            });
          });

          const dots = fills();
          expect(dots.map((d) => d.color).sort()).toEqual([colors.fatigue, colors.fitness].sort());
          expect(dots[0].cx).toBe(dots[1].cx);
          const rings = circles(tree).filter((c) => c.r === 6);
          expect(rings).toHaveLength(2);
          for (const ring of rings) expect(ring.color).toBe(light.surface);
        });
      });

      describe('a curve chart', () => {
        const data = [
          { x: 0, y: 10 },
          { x: 1, y: 30 },
          { x: 2, y: 20 },
        ];
        const reading = {
          title: 'Watts',
          xHeader: 'Day',
          formatX: String,
          shape: 'series' as const,
        };
        const props = {
          data,
          yDomain: [0, 40] as [number, number],
          color: colors.fitness,
          xLabels: [],
          formatY: String,
          reading,
        };

        it('rings a record in gold, in place of a halo in the series colour', async () => {
          const tree = await render(
            <CurveChart {...props} marker={{ index: 1, kind: 'record' }} />
          );
          await layOut(tree);
          const ring = circles(tree).find((c) => c.style === 'stroke');
          expect(ring).toBeDefined();
          expect(ring!.color).toBe(light.achievement);
          expect(ring!.strokeWidth).toBe(2);
          expect(circles(tree).some((c) => c.color === colors.fitness && c.r > 4)).toBe(false);
        });

        it('draws sparse bars no wider than 24px, with rounded ends', async () => {
          const tree = await render(<CurveChart {...props} bars />);
          await layOut(tree);
          const bars = tree.UNSAFE_queryAllByType(RoundedRect).map((b) => b.props);
          expect(bars).toHaveLength(3);
          for (const bar of bars) {
            expect(bar.width).toBe(24);
            expect(bar.r).toBe(4);
          }
        });
      });

      describe('second and third place', () => {
        it('is a ring in the reference colour with its place beside it, never a medal tone', async () => {
          for (const isDark of [false, true]) {
            const tree = await render(<RankRing rank={2} isDark={isDark} testID="place" />);
            const ring = StyleSheet.flatten(tree.getByTestId('place-ring').props.style);
            expect(ring.borderColor).toBe(
              colourTokens[isDark ? 'dark' : 'light']['chart-reference']
            );
            expect(ring.borderWidth).toBe(2);
            expect(tree.getByText('2')).toBeTruthy();
          }
        });
      });
    });

    describe('chartTextRole', () => {
      beforeAll(() => {
        useVariant('veloqrs', 2);
        useVariant('@/shared/app', 0);
        useVariant('react-i18next', 0);
        useVariant('@/shared/app/source/useLibraryOrigin', 0);
        useVariant('@/shared/native/engine', 1);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: chart text was set at 9, 10 and 11px from a different style in each chart, and
       * several readouts and labels were drawn in the colour of the line or zone they named, which
       * fails contrast on half the fills and leaves the colour as the only key.
       *
       * Expected behaviour: every text a chart renders is at least the 12px chart label, and none
       * wears a series or zone colour: the series is keyed by a dot, swatch or fill beside the text.
       */

      /**
       * Every series, zone and mark tone in both themes, less any that happens to
       * equal a neutral text token.
       */

      /** Every Text the chart draws, less its Show data link, which is a control in the link colour. */

      beforeAll(async () => {
        await initialiseI18n();
      });

      describe('the chart label role', () => {
        it('is the 12px caption in tabular figures and the secondary text colour', () => {
          const label = StyleSheet.flatten(chartStyles.chartLabel);
          expect(label).toMatchObject({ ...typography.caption, color: colors.textSecondary });
          expect(label?.fontVariant).toEqual(['tabular-nums']);
          expect(
            StyleSheet.flatten([chartStyles.chartLabel, chartStyles.chartLabelDark])?.color
          ).toBe(darkColors.textSecondary);
        });

        it('has a strong twin in the primary text colour, for lane titles and direct labels', () => {
          const strong = StyleSheet.flatten(chartStyles.chartLabelStrong);
          expect(strong).toMatchObject({ ...typography.caption, color: colors.textPrimary });
          expect(
            StyleSheet.flatten([chartStyles.chartLabelStrong, chartStyles.chartLabelStrongDark])
              ?.color
          ).toBe(darkColors.textPrimary);
        });
      });

      describe('chart text', () => {
        it('is never below 12px nor in a series colour on the fitness chart, pinned on a marked day', async () => {
          const markers = [
            {
              date: '2026-04-05',
              eftp: 260,
              delta: 10,
              activityId: 'a1',
              activityName: 'Hill repeats',
            },
          ];
          expectChartText(
            await render(
              <FitnessChart data={LOAD_DAYS} markers={markers} selectedDate="2026-04-05" />
            )
          );
          expectChartText(await render(<FitnessChart data={LOAD_DAYS} />));
        });

        it('keys the fitness readout values by a dot in the series colour rather than by the text', async () => {
          const tree = await render(<FitnessChart data={LOAD_DAYS} />);
          expect(tree.getByTestId('fitness-ctl-key')).toBeTruthy();
          expect(tree.getByTestId('fitness-atl-key')).toBeTruthy();
          expect(tree.getByTestId('fitness-form-key')).toBeTruthy();
          for (const id of ['fitness-ctl-value', 'fitness-atl-value', 'fitness-form-value']) {
            expect(StyleSheet.flatten(tree.getByTestId(id).props.style).fontVariant).toEqual([
              'tabular-nums',
            ]);
          }
        });

        it('is never below 12px nor in a zone colour on the form chart', async () => {
          (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
            subscribe: () => () => {},
            getWellnessDays: jest.fn(() => ({
              days: [],
              coverage: RangeCoverage.NotFetched,
              formAsPercent: false,
              formZoneEdges: [],
            })),
          } as unknown as ReturnType<typeof getEngine>);
          expectChartText(await render(<FormZoneChart data={LOAD_DAYS} />));
        });

        it('is never below 12px nor in a zone colour on a zone histogram, compact and full', async () => {
          for (const count of [5, 7]) {
            const bands = Array.from({ length: count }, (_, i) => ({
              key: i,
              label: `Z${i + 1}`,
              zone: i + 1,
              seconds: 720,
              share: 20,
              primary: '12m',
              secondary: '140-150',
            }));
            expectChartText(await render(<ZoneHistogram title="Heart rate zones" bands={bands} />));
          }
        });

        it('is never below 12px on the wellness lanes, and the readout keeps one width per digit', async () => {
          const tree = await render(<WellnessTrendsChart data={LOAD_DAYS} timeRange="1m" />);
          const container = tree.UNSAFE_getAllByType(View).find((node) => node.props.onLayout);
          await act(async () => {
            await fireEvent(container!, 'layout', {
              nativeEvent: { layout: { width: 360, height: 300 } },
            });
          });
          expectChartText(tree);
          const readouts = tree.getAllByTestId(/^wellness-reading-.+-value$/);
          expect(readouts.length).toBe(3);
          for (const readout of readouts) {
            expect(StyleSheet.flatten(readout.props.style).fontVariant).toEqual(['tabular-nums']);
          }
        });

        it('is never below 12px on a curve chart', async () => {
          // The value and time labels are placed from the plot's measured box, so it is laid out first.
          const tree = await render(
            <CurveChart
              data={[
                { x: 1, y: 300 },
                { x: 60, y: 250 },
                { x: 600, y: 210 },
              ]}
              yDomain={[200, 320]}
              color={colors.chartFtp}
              xLabels={[
                { label: '1s', value: 1 },
                { label: '10m', value: 600 },
              ]}
              formatY={(v) => String(Math.round(v))}
              reading={{
                title: 'Power',
                xHeader: 'Duration',
                formatX: (x) => `${x}s`,
                shape: 'curve',
              }}
            />
          );
          await layoutViews(tree, 300, HEIGHT);
          expectChartText(tree);
        });

        it('is never below 12px on the activity calendar', async () => {
          const day = '2026-06-15';
          (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
            subscribe: () => () => {},
            getFitnessScreenData: fitnessScreenRead({
              heatmap: () => [
                {
                  date: day,
                  intensity: 2,
                  maxDuration: 3900,
                  totalDuration: 3900,
                  activityCount: 1,
                },
              ],
            }),
            getFeedCards: jest.fn(() => []),
            rangeCoverage: jest.fn(() => RangeCoverage.NotFetched),
          } as unknown as ReturnType<typeof getEngine>);
          const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
          const tree = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            {
              wrapper: ({ children }) => (
                <QueryClientProvider client={client}>{children}</QueryClientProvider>
              ),
            }
          );
          await waitFor(() => expect(tree.getByTestId('activity-heatmap-count')).toBeTruthy());
          expectChartText(tree);
        });
      });
    });

    describe('fitnessChartZoneLabels', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/shared/app', 0);
        useVariant('react-i18next', 0);
        useVariant('@/shared/app/source/useLibraryOrigin', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('react-native-iap', 0);
      });

      /**
       * Scenario: the form zone label is drawn on the summary card, the today
       * banner and the fitness chart readout, and the widget draws the
       * same zone from the same catalogue of names.
       *
       * Expected behaviour: every one of them reads the athlete's language. The
       * labels lived in a hardcoded English map beside a translated key set the
       * widget was already using, so a German athlete read "Grey Zone" on the
       * screen and "Grauzone" on the widget.
       */

      /** Form -3 on fitness 40 sits in the grey zone. */

      describe('the form zone label', () => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        afterEach(async () => {
          await changeLanguage('en-AU');
        });

        it('reads the athlete language on the fitness chart readout', async () => {
          await changeLanguage('de-DE');

          await render(<FitnessChart data={DAYSFitnessChartZoneLabels} />);

          expect(screen.getByTestId('fitness-form-zone')).toHaveTextContent('Grauzone', {
            exact: true,
          });
          expect(screen.queryByText('Grey zone')).toBeNull();
        });

        it('answers in English when that is the language', async () => {
          await changeLanguage('en-AU');

          await render(<FitnessChart data={DAYSFitnessChartZoneLabels} />);

          expect(screen.getByTestId('fitness-form-zone')).toHaveTextContent('Grey zone', {
            exact: true,
          });
        });

        it('names every zone in the athlete language, not just the one on screen', async () => {
          await changeLanguage('de-DE');

          expect(formZoneLabel('highRisk')).toBe('Hohes Risiko');
          expect(formZoneLabel('optimal')).toBe('Optimal');
          expect(formZoneLabel('greyZone')).toBe('Grauzone');
          expect(formZoneLabel('fresh')).toBe('Erholt');
          expect(formZoneLabel('transition')).toBe('Übergang');
        });

        it('falls back to the key rather than an empty label for an unknown locale', async () => {
          await changeLanguage('en-AU');

          expect(formZoneLabel('highRisk')).toBe('High risk');
        });
      });
    });
  });
});

vaultDescribe('formReadoutPercent', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
    useVariant('@/shared/app/ThemeProvider', 2);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 3);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/source/useLibraryOrigin', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-iap', 0);
  });

  describe('formReadoutPercent', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 3);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app/ThemeProvider', 1);
    });

    /**
     * Scenario: the fitness chart's corner prints the Form number the engine
     * stated, which is a percentage of fitness under the percentage preference.
     *
     * Expected behaviour: the corner prints the engine's text as it was stated, a
     * day the engine states no form for prints no number. The
     * form chart with no days says so under its title rather than drawing nothing.
     */

    describe('the fitness chart corner form', () => {
      it('prints a signed percentage of fitness', async () => {
        expect(
          await cornerForm({ ctl: 40, atl: 48, formZone: 'optimal', formText: '-20%' })
        ).toHaveTextContent('-20%', { exact: true });
      });

      it('prints no number when fitness is zero', async () => {
        expect(await cornerForm({ ctl: 0, atl: 8 })).toHaveTextContent(ABSENT, { exact: true });
      });

      it('prints the absolute number when the engine stated that', async () => {
        expect(
          await cornerForm({ ctl: 40, atl: 48, formZone: 'greyZone', formText: '-8' })
        ).toHaveTextContent('-8', { exact: true });
      });
    });

    describe('the form chart with no days', () => {
      it('draws the shared inline empty state', () => {
        render(<FormZoneChart data={[]} />);
        expect(screen.getByTestId('empty-state-title')).toHaveTextContent('fitness.noData');
        expect(screen.queryByTestId('empty-state-icon')).toBeNull();
      });
    });
  });

  describe('chartSeriesColours', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 4);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app/ThemeProvider', 2);
    });

    /**
     * Scenario: a series is read by its colour, so two series in one hue cannot be
     * told apart on the canvas, and one series drawn in two hues reads as two
     * things. Cadence and W'bal plotted in the same orange, the curve charts drew
     * power and pace in a sport hue rather than the hue of the measurement, and
     * the feed card drew HRV and resting HR in a pink and a verdict red
     * the wellness charts do not use.
     *
     * Expected behaviour: every measurement stream has a hue no other stream has,
     * speed and pace being one measurement and elevation and temperature grey
     * context, the
     * curve charts draw in the power and speed stream colours, and the feed card draws HRV and
     * resting HR in the wellness series colours of the theme it is in, naming each
     * line in text colour rather than its own.
     */

    afterEach(() => {
      mockSchemeFormReadoutPercent = 'light';
      jest.restoreAllMocks();
    });

    describe.each(['light', 'dark'] as const)('activity stream hues, %s', (theme) => {
      const streams = chartStreamColors[theme];

      it('gives no two measurements the same hue', () => {
        const measurements = [
          'power',
          'heartrate',
          'cadence',
          'speed',
          'gap',
          'wbal',
          'elevation',
          'grade',
        ] as const;
        const owners = new Map<string, string>();
        const shared: string[] = [];
        for (const stream of measurements) {
          const hue = streams[stream].toUpperCase();
          const first = owners.get(hue);
          if (first) shared.push(`${stream} repeats ${first}`);
          else owners.set(hue, stream);
        }

        expect(shared).toEqual([]);
      });

      it('draws pace in the speed hue, one measurement in two units', () => {
        expect(streams.pace).toBe(streams.speed);
      });
    });

    describe('curve charts', () => {
      it.each(['light', 'dark'] as const)(
        'draw each curve in the colour of what it measures, %s',
        async (scheme) => {
          mockSchemeFormReadoutPercent = scheme;
          const { result } = await renderHook(() => useChartColors());
          const tokens = colourTokens[scheme];

          expect(result.current.powerCurve).toBe(tokens['stream-power']);
          expect(result.current.paceCurve).toBe(tokens['stream-speed']);
          expect(result.current.swimCurve).toBe(tokens['stream-speed']);
        }
      );
    });

    describe('the feed card HRV sparkline', () => {
      async function strokeColours(scheme: 'light' | 'dark') {
        mockSchemeFormReadoutPercent = scheme;
        jest
          .spyOn(Skia.Path, 'MakeFromSVGString')
          .mockReturnValue({} as ReturnType<typeof Skia.Path.MakeFromSVGString>);
        const view = await render(
          <SummaryCardHRVSparkline
            hrvData={[52, 58, 61, 55, 60]}
            rhrData={[50, 48, 47, 49, 46]}
            width={300}
          />
        );
        const paths = view.UNSAFE_queryAllByProps({ style: 'stroke' });
        return { view, colours: paths.map((p) => p.props.color as string) };
      }

      it('draws HRV and resting HR in the dark wellness series colours', async () => {
        const { colours } = await strokeColours('dark');

        expect(colours).toContain(darkColors.chartHrv);
        expect(colours).toContain(darkColors.chartRhr);
      });

      it('labels HRV and resting HR in text colour, never in the colour of their lines', async () => {
        const dark = (await strokeColours('dark')).view;
        expect(dark.getByText('metrics.hrv')).toHaveStyle({ color: darkColors.textPrimary });
        expect(dark.getByText('metrics.rhr')).toHaveStyle({ color: darkColors.textPrimary });
        await dark.unmount();

        const light = (await strokeColours('light')).view;
        expect(light.getByText('metrics.hrv')).toHaveStyle({ color: colors.textPrimary });
        expect(light.getByText('metrics.rhr')).toHaveStyle({ color: colors.textPrimary });
      });
    });

    describe('fitness and fatigue', () => {
      const DAYS = [
        { id: '2026-04-01', ctl: 40, atl: 48 },
        { id: '2026-04-02', ctl: 41, atl: 49 },
        { id: '2026-04-03', ctl: 43, atl: 52 },
      ] as WellnessData[];
      const SERIES = [40, 41, 43, 42, 44, 45, 46];

      function strokes(view: Awaited<ReturnType<typeof render>>) {
        return view
          .UNSAFE_queryAllByProps({ style: 'stroke' })
          .map((p) => p.props.color as string)
          .filter(Boolean);
      }

      it.each(['light', 'dark'] as const)(
        'draw in one hue each on the home sparkline and the Fitness chart, %s',
        async (scheme) => {
          mockSchemeFormReadoutPercent = scheme;
          jest
            .spyOn(Skia.Path, 'MakeFromSVGString')
            .mockReturnValue({} as ReturnType<typeof Skia.Path.MakeFromSVGString>);
          const tokens = colourTokens[scheme];

          const sparkline = await render(
            <SummaryCardSparkline
              fitnessData={SERIES}
              fatigueData={SERIES.map((v) => v + 5)}
              formData={SERIES.map((v) => -v / 4)}
              formZoneData={SERIES.map(() => 'greyZone')}
              formTextData={SERIES.map((v) => String(-v / 4))}
              width={300}
            />
          );
          const sparklineStrokes = strokes(sparkline);
          await sparkline.unmount();
          const chart = await render(<FitnessChart data={DAYS} />);
          await layoutViews(chart, 300, 200);
          const chartStrokes = strokes(chart);

          expect(sparklineStrokes).toContain(tokens['fatigue-atl']);
          expect(sparklineStrokes).toContain(tokens['fitness-ctl']);
          expect(chartStrokes).toContain(tokens['fatigue-atl']);
          expect(chartStrokes).toContain(tokens['fitness-ctl']);
          // A line is 2px and holds 3:1 on its own, so nothing is drawn under it.
          expect(sparklineStrokes.sort()).toEqual(
            [tokens['fatigue-atl'], tokens['fitness-ctl']].sort()
          );
          expect(chartStrokes.sort()).toEqual(
            [tokens['fatigue-atl'], tokens['fitness-ctl']].sort()
          );
        }
      );
    });

    describe('the chart colour owner', () => {
      it.each(['light', 'dark'] as const)(
        'returns the guide token for each piece of chart furniture, %s',
        async (scheme) => {
          mockSchemeFormReadoutPercent = scheme;
          const tokens = colourTokens[scheme];
          const { result } = await renderHook(() => useChartColors());

          expect(result.current).toMatchObject({
            grid: tokens['chart-grid'],
            axis: tokens['chart-axis'],
            reference: tokens['chart-reference'],
            crosshair: tokens['chart-crosshair'],
            series: tokens['chart-series'],
            muted: tokens['chart-muted'],
            fitness: tokens['fitness-ctl'],
            fatigue: tokens['fatigue-atl'],
          });
          for (const gone of [
            'casing',
            'primary',
            'secondary',
            'gridFaint',
            'zeroLine',
            'zeroLineSolid',
            'mutedBar',
            'dotMuted',
            'baseline',
          ]) {
            expect(result.current).not.toHaveProperty(gone);
          }
        }
      );

      it.each(['light', 'dark'] as const)(
        'gives the scrub line its colour and width, %s',
        async (scheme) => {
          mockSchemeFormReadoutPercent = scheme;
          const view = await render(<ChartCrosshair style={{}} />);
          const line = view.UNSAFE_getByProps({ pointerEvents: 'none' });

          expect(line.props.style).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                backgroundColor: colourTokens[scheme]['chart-crosshair'],
                width: chartStroke.crosshair,
              }),
            ])
          );
        }
      );

      it.each(['light', 'dark'] as const)(
        'draws the home sparklines scrub line as the one scrub line, %s',
        async (scheme) => {
          mockSchemeFormReadoutPercent = scheme;
          jest
            .spyOn(Skia.Path, 'MakeFromSVGString')
            .mockReturnValue({} as ReturnType<typeof Skia.Path.MakeFromSVGString>);
          const scrubLines = (view: Awaited<ReturnType<typeof render>>) =>
            view
              .UNSAFE_queryAllByProps({ pointerEvents: 'none' })
              .filter((node) => typeof node.type === 'string')
              .map((node) => StyleSheet.flatten(node.props.style))
              .filter((style) => style?.position === 'absolute' && style.backgroundColor);
          const scrubLine = {
            backgroundColor: colourTokens[scheme]['chart-crosshair'],
            width: chartStroke.crosshair,
          };

          const fitness = await render(
            <SummaryCardSparkline
              fitnessData={SERIES_DAYS}
              fatigueData={SERIES_DAYS}
              formData={SERIES_DAYS}
              formZoneData={SERIES_DAYS.map(() => 'greyZone')}
              formTextData={SERIES_DAYS.map(String)}
              width={300}
            />
          );
          expect(scrubLines(fitness)).toEqual([expect.objectContaining(scrubLine)]);
          await fitness.unmount();
          const hrv = await render(
            <SummaryCardHRVSparkline hrvData={SERIES_DAYS} rhrData={SERIES_DAYS} width={300} />
          );
          expect(scrubLines(hrv)).toEqual([expect.objectContaining(scrubLine)]);
        }
      );
    });
  });
});
