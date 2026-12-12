import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RangeCoverage } from '@/__tests__/__shared__/veloqrsStub';
import { PowerCurveChart, powerCurveAxisLabels } from '@/features/stats/components/PowerCurveChart';
import { PaceCurveChart } from '@/features/stats/components/PaceCurveChart';
import { SwimPaceCurveChart } from '@/features/stats/components/SwimPaceCurveChart';
import type { PowerCurve } from '@/types';
import { layout } from '@/theme';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { bestEffortsOf, climbBestsOf } from '@/features/stats/hooks/useSeasonBests';
import { i18n, initialiseI18n } from '@/i18n';
import { FfiBestEffortKind, type BestEffortsData } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/features/stats/hooks/usePowerCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/usePowerCurve',
    [
      () => ({
        usePowerCurve: () => ({
          data: { type: 'power', sport: 'Ride', secs: [], watts: [] },
          isLoading: false,
          error: readError.current,
          refetch: mockRefetch,
          coverage: coverage.current,
          bodyStatus: bodyStatus.current,
          retryBody: mockRetryBody,
        }),
      }),
      () => ({
        usePowerCurve: () => ({ data: mockCurve.current, isLoading: false, error: null }),
      }),
      () => ({
        usePowerCurve: () => ({
          data: mockCurvePowerCurvePerKg.current,
          isLoading: false,
          error: null,
        }),
      }),
      () => ({
        usePowerCurve: () => ({ data: curve, isLoading: false, error: null }),
      }),
      () => jest.requireActual('@/features/stats/hooks/usePowerCurve'),
    ]
  )
);

jest.mock('@/features/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity', [
    () => ({
      useActivities: () => ({ data: [] }),
    }),
    () => jest.requireActual('@/features/activity'),
  ])
);

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => ({
      usePaceCurve: () => ({
        data: { type: 'pace', sport: 'Run', distances: [], times: [], pace: [] },
        isLoading: false,
        error: readError.current,
        refetch: mockRefetch,
        coverage: coverage.current,
        bodyStatus: bodyStatus.current,
        retryBody: mockRetryBody,
      }),
    }),
    () => jest.requireActual('@/features/stats/hooks/usePaceCurve'),
  ])
);

jest.mock('@/shared/charts', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/charts', [
    () => jest.requireActual('@/shared/charts'),
    () => {
      const actual = jest.requireActual('@/shared/charts');
      const { Pressable } = jest.requireActual('react-native');
      return {
        ...actual,
        CurveChart: ({
          data,
          onSelect,
        }: {
          data: { secs: number }[];
          onSelect: (point: unknown) => void;
        }) =>
          data.map((point) => (
            <Pressable
              key={point.secs}
              testID={`select-${point.secs}`}
              onPress={() => onSelect(point)}
            />
          )),
      };
    },
  ])
);

const NOT_DOWNLOADED = 'stats.rangeNotDownloaded';

const coverage: { current: RangeCoverage } = { current: RangeCoverage.Empty };

const bodyStatus: { current: string } = { current: 'idle' };

const mockRetryBody = jest.fn();

const readError: { current: unknown } = { current: null };

const mockRefetch = jest.fn();

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const FITS = [
  { type: 'MS_2P', criticalPower: 119, wPrime: 12799, ftp: 119 },
  { type: 'MORTON_3P', criticalPower: 110, wPrime: 19655, ftp: 110, pMax: 568 },
  { type: 'FFT_CURVES', criticalPower: 137, wPrime: 9720, ftp: 139, pMax: 568 },
  { type: 'ECP', criticalPower: 137, wPrime: 10440, ftp: 137, pMax: 568 },
];

const baseCurve: PowerCurve = {
  type: 'power',
  sport: 'Ride',
  secs: [5, 60, 300, 1200, 3600],
  watts: [800, 500, 350, 300, 260],
  watts_per_kg: [10, 6.25, 4.375, 3.75, 3.25],
  weight: 78.949,
  models: FITS,
};

const mockCurve: { current: PowerCurve } = { current: baseCurve };

const mockCurvePowerCurvePerKg: { current: PowerCurve } = {
  current: {
    type: 'power',
    sport: 'Ride',
    secs: [5, 60, 300, 1200, 3600],
    watts: [800, 500, 350, 300, 260],
    watts_per_kg: [10, 6.25, 4.375, 3.75, 3.25],
    weight: 80,
  },
};

const curve: PowerCurve = {
  type: 'power',
  sport: 'Ride',
  secs: [5, 60, 300, 1200, 3600],
  watts: [800, 500, 350, 300, 260],
};

const read = {
  sports: [
    {
      sport: 'Ride',
      efforts: [
        { label: '5s', kind: FfiBestEffortKind.Duration, checkpoint: 5, value: 900 },
        { label: '5m', kind: FfiBestEffortKind.Duration, checkpoint: 300, value: 320 },
        { label: '1h', kind: FfiBestEffortKind.Duration, checkpoint: 3600, value: 250 },
      ],
    },
    {
      sport: 'Swim',
      efforts: [{ label: '400m', kind: FfiBestEffortKind.Distance, checkpoint: 400, value: 1.2 }],
    },
  ],
  climbing: [
    {
      sport: 'Ride',
      owed: 0,
      sourceExcluded: 0,
      bests: [{ label: '10m', windowS: 600, vam: 900, wattsPerKg: 2.45 }],
    },
  ],
} as unknown as BestEffortsData;

const METRE_MINUTE = /\dm$/;

afterAll(settleVariants);

/** The clock the best-effort rows are read against, fixed so a time since a start is stable. */
const NOW_MS = Date.UTC(2026, 8, 20, 12);

describe('PowerCurveChart', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/activity', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/shared/charts', 0);
  });

  describe('curveRangeNotDownloaded', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/usePowerCurve', 0);
      useVariant('@/features/activity', 0);
      useVariant('@/features/stats/hooks/usePaceCurve', 0);
      useVariant('@/shared/charts', 0);
    });

    /**
     * Scenario: a curve chart with nothing to draw said "No power data yet" for
     * both an athlete who rested through the window and a device that never pulled
     * it. Offline the second is the common one, and it reads as an empty history.
     *
     * Expected behaviour: the chart says the range was not downloaded when the
     * engine's census says the download is still owed, and keeps the old line for
     * a range the census has and finds empty.
     */

    // `t` answers with the key under test, so the assertions name keys rather than
    // the en-AU copy.

    // The pace chart looks activity names up for its labels, and that hook reaches
    // the network context and the engine. Neither is what is under test here.

    beforeEach(() => {
      mockRetryBody.mockClear();
      mockRefetch.mockClear();
      readError.current = null;
      coverage.current = RangeCoverage.Empty;
      bodyStatus.current = 'idle';
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    });

    afterEach(() => {
      client.clear();
    });

    describe('a curve chart with nothing to draw', () => {
      it('says the range was never downloaded when the download is still owed', async () => {
        coverage.current = RangeCoverage.NotFetched;

        await render(<PowerCurveChart ftp={300} />, { wrapper });

        expect(screen.getByText(NOT_DOWNLOADED)).toBeTruthy();
        expect(screen.queryByText('stats.noPowerData')).toBeNull();
      });

      it('keeps the no-data line for a range the census has and finds empty', async () => {
        await render(<PowerCurveChart ftp={300} />, { wrapper });

        expect(screen.getByText('stats.noPowerData')).toBeTruthy();
      });

      vaultIt('says the same on the swim pace curve', async () => {
        coverage.current = RangeCoverage.NotFetched;

        await render(<SwimPaceCurveChart />, { wrapper });

        expect(screen.getByText(NOT_DOWNLOADED)).toBeTruthy();
        expect(screen.queryByText('stats.noSwimPaceData')).toBeNull();
      });

      vaultIt('says the same on the pace curve', async () => {
        coverage.current = RangeCoverage.NotFetched;

        await render(<PaceCurveChart />, { wrapper });

        expect(screen.getByText(NOT_DOWNLOADED)).toBeTruthy();
        expect(screen.queryByText('stats.noPaceData')).toBeNull();
      });
    });

    describe('a curve chart whose body the engine is fetching', () => {
      const charts: [string, () => React.ReactElement][] = [
        ['power', () => <PowerCurveChart ftp={300} />],
        ['pace', () => <PaceCurveChart />],
        ['swim pace', () => <SwimPaceCurveChart />],
      ];

      it.each(charts)(
        'moves instead of saying not downloaded on the %s curve',
        async (_, chart) => {
          coverage.current = RangeCoverage.NotFetched;
          bodyStatus.current = 'waiting';

          await render(chart(), { wrapper });

          expect(screen.getByTestId('curve-loading-placeholder')).toBeTruthy();
          expect(screen.queryByText(NOT_DOWNLOADED)).toBeNull();
        }
      );

      it.each(charts)('settles on not downloaded once the %s wait times out', async (_, chart) => {
        coverage.current = RangeCoverage.NotFetched;
        bodyStatus.current = 'timedOut';

        await render(chart(), { wrapper });

        expect(screen.getByText(NOT_DOWNLOADED)).toBeTruthy();
        expect(screen.queryByTestId('curve-loading-placeholder')).toBeNull();
      });

      it.each(charts)(
        'offers a Retry that asks again once the %s wait has ended',
        async (_, chart) => {
          coverage.current = RangeCoverage.NotFetched;

          for (const status of ['timedOut', 'refused']) {
            bodyStatus.current = status;
            const { unmount } = await render(chart(), { wrapper });

            await fireEvent.press(screen.getByText('common.retry'));
            await unmount();
          }
          expect(mockRetryBody).toHaveBeenCalledTimes(2);
        }
      );

      vaultIt.each(charts)(
        'offers no Retry for a %s range the census finds empty',
        async (_, chart) => {
          bodyStatus.current = 'timedOut';

          await render(chart(), { wrapper });

          expect(screen.queryByText('common.retry')).toBeNull();
        }
      );
    });

    describe('a curve chart whose read threw', () => {
      const charts: [string, () => React.ReactElement, string][] = [
        ['power', () => <PowerCurveChart ftp={300} />, 'stats.noPowerData'],
        ['pace', () => <PaceCurveChart />, 'stats.noPaceData'],
        ['swim pace', () => <SwimPaceCurveChart />, 'stats.noSwimPaceData'],
      ];

      it.each(charts)(
        'shows the failure and a Retry that reads again on the %s curve',
        (_, chart, noData) => {
          readError.current = { tag: 'Database', inner: { msg: 'disk' } };

          for (const census of [RangeCoverage.NotFetched, RangeCoverage.Empty]) {
            coverage.current = census;
            const { unmount } = render(chart(), { wrapper });

            expect(screen.getByText('engine.failure.database')).toBeTruthy();
            expect(screen.queryByText(NOT_DOWNLOADED)).toBeNull();
            expect(screen.queryByText(noData)).toBeNull();
            fireEvent.press(screen.getByText('common.retry'));
            unmount();
          }
          expect(mockRefetch).toHaveBeenCalledTimes(2);
          expect(mockRetryBody).not.toHaveBeenCalled();
        }
      );
    });
  });

  describe('powerCurveModels', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/usePowerCurve', 1);
      useVariant('@/features/activity', 1);
      useVariant('@/features/stats/hooks/usePaceCurve', 1);
      useVariant('@/shared/charts', 0);
    });

    /**
     * Scenario: the power curve body carries four fitted critical-power models and
     * the chart drew none of them, so a cyclist saw a list of watts where a runner
     * saw a fitted model.
     *
     * Expected behaviour: every finished fit is named under the curve with its
     * critical power and its W prime. A body with no fits draws no footer rather
     * than a row of zeroes.
     */

    // Measured on the live account 2026-09-05: the four fits of the 90-day ride
    // curve, W prime in joules.

    beforeEach(() => {
      mockCurve.current = baseCurve;
    });

    describe('the fitted critical-power models under the power curve', () => {
      it('names every fit with its critical power and W prime', async () => {
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.getByTestId('power-curve-model-MS_2P')).toHaveTextContent('2P 119 W 12.8 kJ');
        expect(screen.getByTestId('power-curve-model-MORTON_3P')).toHaveTextContent(
          '3P 110 W 19.7 kJ'
        );
        expect(screen.getByTestId('power-curve-model-FFT_CURVES')).toHaveTextContent(
          'FFT 137 W 9.7 kJ'
        );
        expect(screen.getByTestId('power-curve-model-ECP')).toHaveTextContent('ECP 137 W 10.4 kJ');
      });

      it('prints a fit the server names but this build does not know, unabbreviated', async () => {
        mockCurve.current = {
          ...baseCurve,
          models: [{ type: 'OMNI_4P', criticalPower: 150, wPrime: 11000, ftp: 150 }],
        };
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.getByTestId('power-curve-model-OMNI_4P')).toHaveTextContent(
          'OMNI_4P 150 W 11 kJ'
        );
      });

      vaultIt('draws no footer for a body carrying no models', async () => {
        mockCurve.current = { ...baseCurve, models: undefined };
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.queryByTestId('power-curve-models')).toBeNull();
      });

      vaultIt('draws no footer for a body whose models parsed to none', async () => {
        mockCurve.current = { ...baseCurve, models: [] };
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.queryByTestId('power-curve-models')).toBeNull();
      });

      it('keeps the fits in watts when the curve is read per kilogram', async () => {
        await render(<PowerCurveChart ftp={300} />);

        await fireEvent.press(screen.getByTestId('power-curve-unit-per-kg'));

        expect(screen.getByTestId('power-curve-model-ECP')).toHaveTextContent('ECP 137 W 10.4 kJ');
      });
    });
  });

  describe('powerCurvePerKg', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/usePowerCurve', 2);
      useVariant('@/features/activity', 1);
      useVariant('@/features/stats/hooks/usePaceCurve', 1);
      useVariant('@/shared/charts', 0);
    });

    /**
     * Scenario: the power curve body carries watts per kilogram and the weight
     * they were divided by, and the chart drew watts alone, so the one comparison
     * that survives a change of body weight was one field away and undrawn.
     *
     * Expected behaviour: a curve with a per-kilogram series offers a W/kg toggle
     * that switches the value, the axis and the FTP line together and names the
     * weight behind it. A curve without one offers no toggle.
     */

    // The chart reads the theme through the app barrel, which reaches the binding.

    describe('the power curve per-kilogram toggle', () => {
      vaultIt('offers the toggle and shows watts until it is pressed', async () => {
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.getByTestId('power-curve-watts-value')).toHaveTextContent('260 W');
        expect(screen.getByTestId('power-curve-unit-per-kg')).toBeTruthy();
      });

      vaultIt(
        'draws the pair as selectable buttons that each reach the tap-target minimum',
        async () => {
          await render(<PowerCurveChart ftp={300} />);

          for (const [testID, selected] of [
            ['power-curve-unit-watts', true],
            ['power-curve-unit-per-kg', false],
          ] as const) {
            const pill = screen.getByTestId(testID);
            const flat = Object.assign({}, ...[pill.props.style].flat(Infinity).filter(Boolean));
            const slop = pill.props.hitSlop ?? {};
            expect(pill.props.accessibilityRole).toBe('button');
            expect(pill.props.accessibilityState).toMatchObject({ selected });
            expect(
              Number(flat.minHeight ?? 0) + (slop.top ?? 0) + (slop.bottom ?? 0)
            ).toBeGreaterThanOrEqual(layout.minTapTarget);
          }
        }
      );

      it('switches the value, the axis and the FTP line to watts per kilogram', async () => {
        const tree = await render(<PowerCurveChart ftp={300} />);
        await layoutViews(tree, 300, 200);

        await fireEvent.press(screen.getByTestId('power-curve-unit-per-kg'));

        // Under Jest `t` answers with the key, so the unit and the weight line are
        // asserted as keys and the numbers, which sit outside `t`, as numbers.
        expect(screen.getByTestId('power-curve-watts-value')).toHaveTextContent(
          '3.25 units.wattsPerKg'
        );
        expect(screen.getByTestId('power-curve-axis-top')).toHaveTextContent(/units\.wattsPerKg/);
        expect(screen.getByTestId('power-curve-ftp-label')).toHaveTextContent(
          /statsScreen\.ftpLabelAtWeight/
        );
      });

      vaultIt('switches back to watts', async () => {
        const tree = await render(<PowerCurveChart ftp={300} />);
        await layoutViews(tree, 300, 200);

        await fireEvent.press(screen.getByTestId('power-curve-unit-per-kg'));
        await fireEvent.press(screen.getByTestId('power-curve-unit-watts'));

        expect(screen.getByTestId('power-curve-watts-value')).toHaveTextContent('260 W');
        expect(screen.getByTestId('power-curve-ftp-label')).not.toHaveTextContent(
          /stats\.atWeight/
        );
      });

      it('offers no toggle for a curve without a per-kilogram series', async () => {
        mockCurvePowerCurvePerKg.current = {
          ...mockCurvePowerCurvePerKg.current,
          watts_per_kg: undefined,
          weight: undefined,
        };
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.queryByTestId('power-curve-unit-per-kg')).toBeNull();
        expect(screen.getByTestId('power-curve-watts-value')).toHaveTextContent('260 W');
      });

      vaultIt('offers no toggle for a per-kilogram series that is all zero', async () => {
        mockCurvePowerCurvePerKg.current = {
          ...mockCurvePowerCurvePerKg.current,
          watts_per_kg: [0, 0, 0, 0, 0],
          weight: 80,
        };
        await render(<PowerCurveChart ftp={300} />);

        expect(screen.queryByTestId('power-curve-unit-per-kg')).toBeNull();
      });
    });
  });

  describe('powerCurveReadout', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/usePowerCurve', 3);
      useVariant('@/features/activity', 1);
      useVariant('@/features/stats/hooks/usePaceCurve', 1);
      useVariant('@/shared/charts', 1);
    });

    /**
     * Scenario: a point is selected on the power curve.
     *
     * Expected behaviour: the readout prints that point's duration and power, each
     * as a stat with its label, the power with its unit apart from the figure.
     */

    // The plot stands in as one control per point, which selects that point as a
    // scrub would.

    describe('the power curve readout', () => {
      it('prints the selected point as labelled stats', async () => {
        await render(<PowerCurveChart />);

        await fireEvent.press(screen.getByTestId('select-60'));

        const readout = screen.getByTestId('power-curve-readout');
        expect(within(readout).getByTestId('power-curve-watts-value')).toHaveTextContent('500 W');
        expect(within(readout).getByTestId('power-curve-watts').props.accessibilityLabel).toMatch(
          /activity\.power.*500 W/
        );
        expect(within(readout).getByTestId('power-curve-duration-value')).toHaveTextContent(
          '1 min'
        );
        expect(
          within(readout).getByTestId('power-curve-duration').props.accessibilityLabel
        ).toMatch(/stats\.time/);
      });

      it('prints the longest effort while nothing is selected', async () => {
        await render(<PowerCurveChart />);

        expect(screen.getByTestId('power-curve-watts-value')).toHaveTextContent('260 W');
      });
    });
  });
});

vaultDescribe('durationLabelsAreMinutes', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 4);
    useVariant('@/features/activity', 1);
    useVariant('@/features/stats/hooks/usePaceCurve', 1);
    useVariant('@/shared/charts', 0);
  });

  /**
   * Scenario: the power curve axis, the cycling Season Bests rows and the
   * climbing windows wrote five minutes as "5m", the metre symbol, in the same
   * list as a "400m" swim distance, and in English under every locale.
   *
   * Expected behaviour: a duration label is written by the duration formatter,
   * so minutes read "min" and the locale's units are used.
   */

  describe('duration labels', () => {
    beforeEach(async () => {
      await initialiseI18n('en-AU');
    });

    it('label the power curve axis in minutes, not metres', () => {
      const labels = powerCurveAxisLabels().map((l) => l.label);
      expect(labels).toEqual(['5 s', '1 min', '5 min', '20 min', '1 h']);
    });

    it('label the cycling bests and climbing windows in minutes and keep swim distances', () => {
      expect(bestEffortsOf(read, 'Cycling', i18n.t, NOW_MS).map((e) => e.label)).toEqual([
        '5 s',
        '5 min',
        '1 h',
      ]);
      expect(climbBestsOf(read, 'Cycling').map((b) => b.label)).toEqual(['10 min']);
      expect(bestEffortsOf(read, 'Swimming', i18n.t, NOW_MS).map((e) => e.label)).toEqual([
        '400 m',
      ]);
      for (const e of bestEffortsOf(read, 'Cycling', i18n.t, NOW_MS))
        expect(e.label).not.toMatch(METRE_MINUTE);
    });

    it('use the locale units under ja', async () => {
      await initialiseI18n('ja');
      expect(powerCurveAxisLabels().map((l) => l.label)).toContain('5分');
      expect(bestEffortsOf(read, 'Cycling', i18n.t, NOW_MS).map((e) => e.label)).toContain('1時間');
    });
  });
});
