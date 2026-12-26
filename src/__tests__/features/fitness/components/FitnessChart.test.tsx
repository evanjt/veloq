import { I18nManager, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { formZoneColor } from '@/features/fitness/lib';
import { ChartDot } from '@/shared/charts/ChartMarks';
import { ABSENT } from '@/shared/format/absent';
import { chartHeight, typography } from '@/theme';
import type { WellnessData } from '@/types';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

let mockDark = false;

const DAYS = [
  { id: '2026-04-01', ctl: 40, atl: 48 },
  { id: '2026-04-02', ctl: 41, atl: 49 },
  { id: '2026-04-04', ctl: 50.5, atl: 40.4 },
] as WellnessData[];

const HEIGHT = 200;

function gutterLabels(tree: Awaited<ReturnType<typeof render>>, testID: string) {
  return tree.queryAllByTestId(new RegExp(`^${testID}-\\d+$`));
}

const mockOrigin = { intervals: true, garmin: false };

let mockSchemeFormReadoutPercent: 'light' | 'dark' = 'light';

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

      describe('the fitness chart on days with no fitness or fatigue', () => {
        /**
         * Scenario: a range holds wellness days with HRV and no fitness or fatigue, and the
         * chart drew a flat line at zero with dashes beside it.
         *
         * Expected behaviour: the no-data state shows and no line or readout is drawn.
         */
        it('shows the no-data state rather than a line at zero', async () => {
          const days = [
            { id: '2026-04-01', hrv: 60 },
            { id: '2026-04-02', hrv: 62 },
          ] as WellnessData[];
          const tree = await render(<FitnessChart data={days} />);

          expect(tree.queryByTestId('fitness-ctl-value')).toBeNull();
          expect(tree.getByText('fitness.noData')).toBeTruthy();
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

      describe('the readout form under a right-to-left layout', () => {
        it('keeps a negative form figure signed beside its digits', async () => {
          const wasRtl = I18nManager.isRTL;
          I18nManager.isRTL = true;
          try {
            const tree = await render(
              <FitnessChart data={CORNER_DAYS} selectedDate="2026-04-01" />
            );

            expect(tree.getByTestId('fitness-form-value')).toHaveTextContent('\u2068-8\u2069', {
              exact: true,
            });
          } finally {
            I18nManager.isRTL = wasRtl;
          }
        });
      });

      afterEach(() => {
        mockScheme.current = 'light';
      });

      describe('the fitness chart legend', () => {
        it('names no Veloq figures and marks no day, whatever a day records as its source', async () => {
          const days = [
            { id: '2026-04-01', ctl: 40, atl: 48, source: 'intervals' },
            { id: '2026-04-02', ctl: 41, atl: 49, source: 'intervals+veloq' },
            { id: '2026-04-03', ctl: 42, atl: 50, source: 'veloq' },
          ] as WellnessData[];
          const tree = await render(<FitnessChart data={days} />);
          const canvas = tree
            .getByTestId('fitness-chart-surface')
            .findAll((node) => node.type === View && Boolean(node.props.onLayout))[0];
          await act(() =>
            fireEvent(canvas, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } })
          );

          expect(tree.queryByTestId('fitness-legend-veloq')).toBeNull();
          expect(tree.UNSAFE_queryAllByType(ChartDot)).toHaveLength(0);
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

        it('labels the rounded top of the fitness domain in the gutter', async () => {
          const tree = await render(<FitnessChart data={DAYS} />);
          await layoutViews(tree, 300, HEIGHT);

          const labels = gutterLabels(tree, 'fitness-chart-y-axis').map((n) => n.props.children);
          expect(labels).toEqual(['35', '40', '45', '50', '55']);
        });

        it('overlays fitness and fatigue on one plot with one axis fitted to both', async () => {
          const days = [
            { id: '2026-04-01', ctl: 30, atl: 17 },
            { id: '2026-04-02', ctl: 33, atl: 61 },
            { id: '2026-04-03', ctl: 36, atl: 40 },
          ] as WellnessData[];
          const tree = await render(<FitnessChart data={days} />);
          await layoutViews(tree, 300, HEIGHT);

          expect(tree.queryByTestId('fitness-chart-fatigue-row')).toBeNull();
          expect(tree.queryByTestId('fitness-chart-fatigue-y-axis-0')).toBeNull();
          expect(tree.queryAllByTestId('fitness-chart-plot-row')).toHaveLength(1);
          const axis = gutterLabels(tree, 'fitness-chart-y-axis').map((n) =>
            Number(n.props.children)
          );
          expect(Math.min(...axis)).toBeLessThanOrEqual(17);
          expect(Math.max(...axis)).toBeGreaterThanOrEqual(61);

          const style = StyleSheet.flatten(tree.getByTestId('fitness-chart-plot-row').props.style);
          expect(style.height).toBe(chartHeight.trend + typography.caption.lineHeight);
        });
      });
    });
  });
});
