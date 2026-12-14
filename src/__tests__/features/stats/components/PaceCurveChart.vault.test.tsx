import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import { CurveChart } from '@/shared/charts';
import { PaceCurveChart } from '@/features/stats/components/PaceCurveChart';
import { PowerCurveChart } from '@/features/stats/components/PowerCurveChart';
import type { PaceCurve, PowerCurve } from '@/types';
import { initialiseI18n } from '@/i18n';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/stats/hooks/usePowerCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/usePowerCurve',
    [
      () => ({
        usePowerCurve: () => ({ data: power.current, isLoading: false, error: null }),
      }),
      () => jest.requireActual('@/features/stats/hooks/usePowerCurve'),
    ]
  )
);

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => ({
      usePaceCurve: () => ({ data: pace.current, isLoading: false, error: null }),
    }),
    () => ({
      usePaceCurve: () => ({
        data: {
          distances: [400, 1000, 5000, 10000],
          times: [80, 220, 1200, 2500],
          pace: [5, 4.55, 4.17, 4],
          criticalSpeed: 3.3333,
          days: 42,
        },
        isLoading: false,
        error: null,
      }),
    }),
  ])
);

jest.mock('@/features/activity/hooks/useActivities', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/hooks/useActivities',
    [
      () => jest.requireActual('@/features/activity/hooks/useActivities'),
      () => ({
        useActivities: () => ({ data: [], isLoading: false }),
      }),
    ]
  )
);

const power: { current: PowerCurve } = {
  current: {
    type: 'power',
    sport: 'Ride',
    secs: [5, 60, 300, 1200],
    watts: [800, 500, 350, 300],
    source: 'veloq',
  },
};

const pace: { current: PaceCurve } = {
  current: {
    type: 'pace',
    sport: 'Run',
    distances: [400, 1000, 5000],
    times: [80, 220, 1200],
    pace: [5, 4.55, 4.17],
    source: 'veloq',
  },
};

afterAll(settleVariants);

describe('curveWorkedOutOnPhone', () => {
  beforeAll(() => {
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/activity/hooks/useActivities', 0);
  });

  /**
   * Scenario: a library read from Garmin files has no server to draw its power
   * and pace curves, so the phone works them out and writes them in the server
   * body's shape.
   *
   * Expected behaviour: a curve the phone worked out says so above the plot and
   * a curve the server sent says nothing, on the power chart and on the pace
   * chart alike.
   */

  describe('a curve worked out on the phone', () => {
    it("is labelled as the phone's on the power chart", async () => {
      await render(<PowerCurveChart ftp={300} />);

      expect(screen.getByTestId('power-curve-source')).toBeTruthy();
    });

    it("is labelled as the phone's on the pace chart", async () => {
      await render(<PaceCurveChart />);

      expect(screen.getByTestId('pace-curve-source')).toBeTruthy();
    });

    it('carries no label when the server sent it', async () => {
      power.current = { ...power.current, source: 'intervals' };
      pace.current = { ...pace.current, source: 'intervals' };

      await render(
        <>
          <PowerCurveChart ftp={300} />
          <PaceCurveChart />
        </>
      );

      expect(screen.queryByTestId('power-curve-source')).toBeNull();
      expect(screen.queryByTestId('pace-curve-source')).toBeNull();
    });

    it('carries no label when the curve names no source', async () => {
      const { source: _power, ...plainPower } = power.current;
      const { source: _pace, ...plainPace } = pace.current;
      power.current = plainPower;
      pace.current = plainPace;

      await render(<PowerCurveChart ftp={300} />);

      expect(screen.queryByTestId('power-curve-source')).toBeNull();
    });
  });
});

describe('paceCurveGapSwitch', () => {
  beforeAll(() => {
    useVariant('@/features/stats/hooks/usePowerCurve', 1);
    useVariant('@/features/stats/hooks/usePaceCurve', 1);
    useVariant('@/features/activity/hooks/useActivities', 1);
  });

  /**
   * Scenario: the running pace curve's grade adjusted pace switch carried the abbreviation as its
   * accessible name, so a screen reader announced the word "gap".
   *
   * Expected behaviour: the switch is one shared switch row named, and labelled beside it, by the
   * expanded name.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  it('announces the grade adjusted pace switch by its full name', async () => {
    await render(<PaceCurveChart sport="Run" />);

    expect(screen.getByText('Grade adjusted pace')).toBeTruthy();
    expect(screen.queryByText('GAP')).toBeNull();
    expect(screen.getAllByRole('switch')[0]?.props.accessibilityLabel).toBe('Grade adjusted pace');
  });
});

describe('swim pace curve readout', () => {
  beforeAll(async () => {
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/activity/hooks/useActivities', 0);
    await initialiseI18n('en-GB');
  });

  /**
   * Scenario: a swimmer scrubs the swim pace curve, lets go, then the range changes so a
   * different curve is drawn.
   *
   * Expected behaviour: the readout keeps the scrubbed point after release, and falls back to
   * the new curve's longest effort rather than showing a point the new curve does not draw.
   */
  const swimCurve = (distances: number[]): PaceCurve => ({
    type: 'pace',
    sport: 'Swim',
    distances,
    times: distances.map((d) => d * 1.5),
    pace: distances.map(() => 0.67),
    source: 'veloq',
  });

  it('keeps a released point, and drops it once another curve is drawn', async () => {
    pace.current = swimCurve([100, 200, 400]);
    const tree = await render(<PaceCurveChart sport="Swim" days={30} />);
    const plot = () => tree.UNSAFE_getByType(CurveChart);

    expect(screen.getByTestId('swim-pace-curve-distance')).toHaveTextContent(/^400 m/);

    await act(async () => plot().props.onSelect((plot().props.data as unknown[])[0]));
    await act(async () => plot().props.onInteractionChange(false));
    expect(screen.getByTestId('swim-pace-curve-distance')).toHaveTextContent(/^100 m/);

    pace.current = swimCurve([100, 200, 800]);
    await tree.rerender(<PaceCurveChart sport="Swim" days={60} />);

    expect(screen.getByTestId('swim-pace-curve-distance')).toHaveTextContent(/^800 m/);
  });
});
