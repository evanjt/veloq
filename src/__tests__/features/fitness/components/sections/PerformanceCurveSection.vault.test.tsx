import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSharedValue } from 'react-native-reanimated';
import { RangeCoverage } from 'veloqrs';
import { initialiseI18n } from '@/i18n';
import { PerformanceCurveSection } from '@/features/fitness/components/sections/PerformanceCurveSection';
import { FitnessChartCard } from '@/features/fitness/components/sections/FitnessChartCard';
import type { PrimarySport } from '@/features/fitness/stores';
import { statedForm } from '@/__tests__/__shared__/statedForm';
import { PowerZonesChart } from '@/features/activity/components/PowerZonesChart';
import { PowerCurveChart } from '@/features/stats/components/PowerCurveChart';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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
          data: { type: 'power', sport: 'Ride', secs: [5, 60, 1200], watts: [800, 500, 300] },
          isLoading: false,
          isError: false,
          error: null,
        }),
      }),
      () => ({
        usePowerCurve: () => ({
          data: { type: 'power', sport: 'Ride', secs: [5, 60, 1200], watts: [800, 500, 300] },
          isLoading: false,
          error: null,
        }),
      }),
      () => jest.requireActual('@/features/stats/hooks/usePowerCurve'),
    ]
  )
);

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => ({
      usePaceCurve: () => ({
        data: {
          type: 'pace',
          sport: 'Run',
          distances: [100, 400, 1000],
          times: [20, 90, 240],
          pace: [5, 4.4, 4.2],
          activity_ids: ['quarry-a', 'quarry-b', 'quarry-c'],
        },
        isLoading: false,
        isError: false,
        error: null,
      }),
    }),
    () => jest.requireActual('@/features/stats/hooks/usePaceCurve'),
  ])
);

jest.mock('@/features/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity', [
    () => ({
      useActivities: () => ({ data: [] }),
    }),
    () => jest.requireActual('@/features/activity'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

jest.mock('@/features/stats', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats', [
    () => jest.requireActual('@/features/stats'),
    () => ({
      usePowerCurve: () => ({ data: { secs: [5, 60, 1200] }, isLoading: false, isError: false }),
      usePaceCurve: () => ({ data: { distances: [] }, isLoading: false, isError: false }),
      PowerCurveChart: () => null,
      PaceCurveChart: () => null,
      SwimPaceCurveChart: () => null,
      CurveFreshnessLine: () => null,
      curveFreshness: () => null,
    }),
    () => {
      const { View } = require('react-native');
      return {
        usePowerCurve: () => ({ data: { secs: [5, 60] }, isLoading: false, isError: false }),
        usePaceCurve: () => ({ data: { distances: [1000] }, isLoading: false, isError: false }),
        PowerCurveChart: () => <View testID="power-curve-chart" />,
        PaceCurveChart: () => <View testID="pace-curve-chart" />,
        SwimPaceCurveChart: () => <View testID="swim-curve-chart" />,
        CurveFreshnessLine: () => null,
        curveFreshness: () => null,
      };
    },
  ])
);

async function layOut(tree: Awaited<ReturnType<typeof render>>) {
  const measured = tree.UNSAFE_root.findAll(
    (node) => typeof node.type === 'string' && typeof node.props.onLayout === 'function'
  );
  for (const node of measured) {
    await fireEvent(node, 'layout', { nativeEvent: { layout: { width: 320, height: 200 } } });
  }
}

const DAYS = statedForm([
  { id: '2026-09-11', ctl: 39, atl: 41 },
  { id: '2026-09-12', ctl: 40, atl: 43 },
]);

function Card() {
  const shared = useSharedValue(-1);
  return (
    <FitnessChartCard
      timeRange="1m"
      wellness={DAYS}
      wellnessCoverage={RangeCoverage.Loaded}
      loadDots={[]}
      dailyLoads={[]}
      eftpChanges={[]}
      selectedDate={null}
      sharedSelectedIdx={shared}
      onDateSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

function renderCyclingSection(currentFTP: number | null) {
  render(<PerformanceCurveSection sportMode="Cycling" days={90} currentFTP={currentFTP} />);
}

afterAll(settleVariants);

describe('fitnessReadoutsNamedOnce', () => {
  beforeAll(() => {
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/activity', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/stats', 0);
  });

  /**
   * Scenario: the Fitness tab's performance section titles its curve, and the curve chart inside it
   * titled itself the same way, so "Power curve" read twice, one under the other. The form chart
   * under the fitness plot printed its own day, form value and zone, a second readout of the form
   * the fitness readout already shows.
   *
   * Expected behaviour: each curve is named once, by its section, and keeps its scrub readout. The
   * fitness card prints the form value once, in the fitness readout, with the zone named beside it.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  /** A chart draws its reference label once its box is measured. */

  describe('the performance curve section', () => {
    it.each([
      ['Cycling', 'Power curve'],
      ['Running', 'Pace curve'],
      ['Swimming', 'Swim pace curve'],
    ] as const)('names the %s curve once', async (sport, title) => {
      await render(
        <PerformanceCurveSection sportMode={sport as PrimarySport} days={30} currentFTP={300} />
      );

      expect(screen.getAllByText(title, { exact: true })).toHaveLength(1);
    });

    vaultIt('prints the FTP setting once, on its curve line', async () => {
      const tree = await render(
        <PerformanceCurveSection sportMode="Cycling" days={30} currentFTP={300} />
      );
      await layOut(tree);

      expect(screen.getAllByText('FTP setting 300 W', { exact: true })).toHaveLength(1);
    });
  });

  /** Form -3 on fitness 40 sits in the grey zone. */

  describe('the fitness chart card', () => {
    it('prints the form value once, in the fitness readout', async () => {
      await render(<Card />);

      expect(screen.getAllByText('-3', { exact: true })).toHaveLength(1);
      expect(screen.getByTestId('fitness-form-value')).toHaveTextContent('-3', { exact: true });
    });

    it('names the zone once, in the readout beside form', async () => {
      await render(<Card />);

      expect(screen.getByTestId('fitness-form-zone')).toHaveTextContent('Grey zone', {
        exact: true,
      });
      expect(screen.queryByTestId('form-chart-zone')).toBeNull();
    });
  });
});

describe('ftpSettingLabels', () => {
  beforeAll(() => {
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 1);
    useVariant('@/features/stats/hooks/usePaceCurve', 1);
    useVariant('@/features/activity', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/stats', 1);
  });

  /**
   * Scenario: the Power Curve header, its reference line and the activity's
   * power zone chart print the FTP setting, while the home card prints the daily
   * eFTP. With a 280 W setting and a 251 W estimate the header read a bare
   * "280 W" one row above "eFTP 251 W", naming neither source.
   *
   * Expected behaviour: each surface that prints the setting labels it as the
   * setting, with the value as a formatted power. The Power Curve header names
   * no figure at all, because its reference line already labels the setting once.
   */

  describe('the FTP setting is labelled as the setting', () => {
    it('not in the Power Curve header, which the reference line labels', () => {
      renderCyclingSection(280);

      expect(screen.queryByText('statsScreen.ftpLabel:{"value":"280 W"}')).toBeNull();
    });

    it('not in the Power Curve header without a setting', () => {
      renderCyclingSection(null);

      expect(screen.queryByText(/statsScreen\.ftpLabel|units\.watts/)).toBeNull();
    });

    it("in the power curve's reference line", async () => {
      const tree = await render(<PowerCurveChart ftp={280} />);
      await layoutViews(tree, 300, 200);

      expect(screen.getByTestId('power-curve-ftp-label')).toHaveTextContent(
        'statsScreen.ftpLabel:{"value":"280 W"}'
      );
    });

    it("in the activity's power zone chart", () => {
      const bands = [
        { zone: 1, minWatts: 0, maxWatts: 150, seconds: 100, percent: 50, share: 50 },
        { zone: 2, minWatts: 150, maxWatts: 200, seconds: 100, percent: 50, share: 50 },
      ];

      render(<PowerZonesChart powerZones={bands} ftp={280} />);

      expect(screen.getByText('activity.ftp:{"value":"280 W"}')).toBeTruthy();
    });
  });
});

describe('performanceCurveCard', () => {
  beforeAll(() => {
    useVariant('react-native-iap', 0);
    useVariant('@/features/stats/hooks/usePowerCurve', 2);
    useVariant('@/features/stats/hooks/usePaceCurve', 1);
    useVariant('@/features/activity', 1);
    useVariant('react-i18next', 0);
    useVariant('@/features/stats', 2);
  });

  /**
   * Scenario: the Performance page opens on its curve, and best efforts live
   * on their own screen behind the header button.
   *
   * Expected behaviour: the curve is a plain card with its title, no collapsed
   * header holds it and no best efforts section sits beneath it.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  describe('the performance curve card', () => {
    it.each([
      ['Cycling', 'power-curve-chart', 'Power curve'],
      ['Running', 'pace-curve-chart', 'Pace curve'],
      ['Swimming', 'swim-curve-chart', 'Swim pace curve'],
    ] as const)('draws the %s chart with nothing to expand', async (sportMode, chart, title) => {
      await render(<PerformanceCurveSection sportMode={sportMode} days={30} currentFTP={250} />);

      expect(screen.getByTestId(chart)).toBeTruthy();
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.queryByTestId('fitness-section-performance')).toBeNull();
      expect(screen.queryByTestId('fitness-section-bests')).toBeNull();
      expect(screen.queryByText('Best efforts')).toBeNull();
    });

    it('titles the card through the shared card header and prints no pace figure beside it', async () => {
      await render(
        <PerformanceCurveSection sportMode="Running" days={30} currentFTP={undefined} />
      );

      const title = screen.getByTestId('fitness-performance-curve-header-title');
      expect(title.props.accessibilityRole).toBe('header');
      expect(
        screen.queryByTestId('fitness-performance-curve-header-value', {
          includeHiddenElements: true,
        })
      ).toBeNull();
    });
  });
});
