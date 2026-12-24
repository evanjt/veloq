import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RangeCoverage } from '@/__tests__/__shared__/veloqrsStub';
import { PowerCurveChart } from '@/features/stats/components/PowerCurveChart';
import { PaceCurveChart } from '@/features/stats/components/PaceCurveChart';
import type { PowerCurve } from '@/types';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

afterAll(settleVariants);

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
    });

    describe('a curve chart whose body the engine is fetching', () => {
      const charts: [string, () => React.ReactElement][] = [
        ['power', () => <PowerCurveChart ftp={300} />],
        ['pace', () => <PaceCurveChart />],
        ['swim pace', () => <PaceCurveChart sport="Swim" />],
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
    });

    describe('a curve chart whose read threw', () => {
      const charts: [string, () => React.ReactElement, string][] = [
        ['power', () => <PowerCurveChart ftp={300} />, 'stats.noPowerData'],
        ['pace', () => <PaceCurveChart />, 'stats.noPaceData'],
        ['swim pace', () => <PaceCurveChart sport="Swim" />, 'stats.noSwimPaceData'],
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
    });
  });

  describe('powerCurveWorkedOutOnPhone', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/usePowerCurve', 1);
      useVariant('@/features/activity', 1);
      useVariant('@/features/stats/hooks/usePaceCurve', 1);
      useVariant('@/shared/charts', 0);
    });

    /**
     * Scenario: a week offline takes the activity that held the 42-day 5-minute best
     * out of the window. The phone refills that point from a ride intervals.icu does
     * not serve, and the server's body still carries the rest of the curve, so the
     * chart drew a power the server never measured and named no source for it.
     *
     * Expected behaviour: a curve with points the phone worked out says so under the
     * chart, in words that hold for a curve part server and part phone. A curve the
     * phone worked out whole keeps its own note, and a server curve with no such point
     * draws none.
     */

    beforeEach(() => {
      mockCurve.current = baseCurve;
    });

    it('names the points worked out on this phone in a curve the server mostly holds', async () => {
      mockCurve.current = { ...baseCurve, source: 'intervals', localPoints: 3 };
      await render(<PowerCurveChart ftp={300} />);

      expect(screen.getByTestId('power-curve-source')).toHaveTextContent(
        'stats.curveSomePointsOnPhone'
      );
    });

    it('draws no note for a server curve with no point worked out on this phone', async () => {
      mockCurve.current = { ...baseCurve, source: 'intervals', localPoints: 0 };
      await render(<PowerCurveChart ftp={300} />);

      expect(screen.queryByTestId('power-curve-source')).toBeNull();
    });

    it('keeps the whole-curve note for a curve the phone worked out', async () => {
      mockCurve.current = { ...baseCurve, source: 'veloq', localPoints: 0 };
      await render(<PowerCurveChart ftp={300} />);

      expect(screen.getByTestId('power-curve-source')).toHaveTextContent(
        'stats.curveWorkedOutOnPhone'
      );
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
