import React from 'react';
import { render, within } from '@testing-library/react-native';
import { RangeCoverage } from 'veloqrs';
import { FTPTrendChart } from '@/features/stats/components/FTPTrendChart';
import { DecouplingChart } from '@/features/stats/components/DecouplingChart';
import { WellnessTrendsChart } from '@/features/wellness/components/WellnessTrendsChart';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';
import type { ZoneDistribution } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

const powerZones: ZoneDistribution[] = [
  { zone: 1, name: 'Recovery', seconds: 600, share: 10 },
  { zone: 2, name: 'Endurance', seconds: 2400, share: 45 },
  { zone: 3, name: 'Tempo', seconds: 1200, share: 25 },
];

function renderCycling({ zones }: { zones?: ZoneDistribution[] } = {}) {
  return render(
    <FitnessTrendSections
      sportMode="Cycling"
      timeRange="1m"
      powerZones={zones}
      hrZones={undefined}
      thresholdPace={undefined}
      runLthr={undefined}
      periodCoverage={RangeCoverage.Loaded}
      eftpTrend={{
        series: [
          { date: '2026-09-01', eftp: 295 },
          { date: '2026-09-02', eftp: 305 },
        ],
        latest: 305,
        previous: 295,
        change: 10,
        glyph: '↑',
        changePercent: 3.4,
        lookbackDays: 30,
      }}
      eftpCoverage={RangeCoverage.Loaded}
      decouplingSource={null}
    />
  );
}

afterAll(settleVariants);

describe('fitnessTrendCoverage', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the eFTP trend, decoupling, wellness trends and fitness charts each
   * told the athlete to complete activities or log wellness whenever they had
   * nothing to draw, including on a device that never downloaded the range.
   *
   * Expected behaviour: given a range the engine says was never downloaded, each
   * says so and gives no instruction; given a range the engine says is empty,
   * each keeps its own empty state.
   */

  describe('the eFTP trend chart', () => {
    it('says a range never downloaded is not downloaded, with no instruction', async () => {
      const view = await render(<FTPTrendChart data={[]} coverage={RangeCoverage.NotFetched} />);

      expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy();
      expect(view.queryByText('stats.completePowerActivities')).toBeNull();
    });

    it('keeps its hint when the range is downloaded and holds no estimate', async () => {
      const view = await render(<FTPTrendChart data={[]} coverage={RangeCoverage.Empty} />);

      expect(view.getByText('stats.noFtpData')).toBeTruthy();
      expect(view.getByText('stats.completePowerActivities')).toBeTruthy();
      expect(view.queryByText('stats.rangeNotDownloaded')).toBeNull();
    });
  });

  describe('the decoupling chart', () => {
    it('says a range never downloaded is not downloaded, with no instruction', async () => {
      const view = await render(
        <DecouplingChart source={null} coverage={RangeCoverage.NotFetched} />
      );

      expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy();
      expect(view.queryByText('stats.completeDecouplingHint')).toBeNull();
    });

    it('keeps its hint for a range the census says is empty', async () => {
      const view = await render(<DecouplingChart source={null} coverage={RangeCoverage.Empty} />);

      expect(view.getByText('stats.noDecouplingData')).toBeTruthy();
      expect(view.getByText('stats.completeDecouplingHint')).toBeTruthy();
    });
  });

  describe('the wellness trends chart', () => {
    it('says wellness never downloaded is not downloaded, with no instruction', async () => {
      const view = await render(
        <WellnessTrendsChart data={[]} timeRange="1m" coverage={RangeCoverage.NotFetched} />
      );

      expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy();
      expect(view.queryByText('wellness.trendHint')).toBeNull();
    });

    it('keeps its hint when wellness is downloaded and carries no metric', async () => {
      const view = await render(
        <WellnessTrendsChart
          data={[{ id: '2026-06-01', ctl: 40, atl: 30 }]}
          timeRange="1m"
          coverage={RangeCoverage.Loaded}
        />
      );

      expect(view.getByText('wellness.trendHint')).toBeTruthy();
      expect(view.queryByText('stats.rangeNotDownloaded')).toBeNull();
    });
  });

  describe('the fitness chart', () => {
    it('says wellness never downloaded is not downloaded', async () => {
      const view = await render(<FitnessChart data={[]} coverage={RangeCoverage.NotFetched} />);

      expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy();
      expect(view.queryByText('fitness.noData')).toBeNull();
    });

    it('keeps its empty state for a range with no stored wellness', async () => {
      const view = await render(<FitnessChart data={[]} coverage={RangeCoverage.Empty} />);

      expect(view.getByText('fitness.noData')).toBeTruthy();
    });
  });

  describe('the fitness trend sections', () => {
    function sections(eftpCoverage: RangeCoverage, periodCoverage: RangeCoverage) {
      return render(
        <FitnessTrendSections
          sportMode="Cycling"
          timeRange="1m"
          powerZones={undefined}
          hrZones={undefined}
          periodCoverage={periodCoverage}
          eftpTrend={undefined}
          eftpCoverage={eftpCoverage}
          thresholdPace={undefined}
          runLthr={undefined}
          decouplingSource={null}
        />
      );
    }

    it('hands each chart the coverage of the range it draws', async () => {
      const view = await sections(RangeCoverage.NotFetched, RangeCoverage.Empty);

      expect(view.getByTestId('ftp-trend-not-downloaded')).toBeTruthy();
      expect(view.queryByText('stats.completePowerActivities')).toBeNull();
      expect(view.queryByTestId('decoupling-not-downloaded')).toBeNull();
      expect(view.getByText('stats.completeDecouplingHint')).toBeTruthy();
    });

    it('says the decoupling period is not downloaded when the census owes it', async () => {
      const view = await sections(RangeCoverage.Loaded, RangeCoverage.NotFetched);

      expect(view.getByTestId('decoupling-not-downloaded')).toBeTruthy();
      expect(view.queryByText('stats.completeDecouplingHint')).toBeNull();
      expect(view.getByText('stats.completePowerActivities')).toBeTruthy();
    });
  });
});

describe('fitnessTrendSections', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the Trends sections were cards folded shut by default, so the page opened on three
   * header rows and the eFTP trend and the zone distribution sat behind a press.
   *
   * Expected behaviour: each section's chart is drawn on the first frame of the page, with no press,
   * and each figure is printed once, in the body of its section.
   */

  describe('the Trends sections on the first frame', () => {
    it('states the latest estimate of the series its chart and arrow read', async () => {
      const tree = await renderCycling();

      expect(tree.getAllByText(/305/).length).toBeGreaterThan(0);
    });

    vaultIt('draws the eFTP trend chart with no press on its header', async () => {
      const tree = await renderCycling();

      expect(tree.getByTestId('fitness-section-trends')).toBeTruthy();
      expect(tree.getByTestId('ftp-trend-value')).toHaveTextContent(/305/);
    });

    vaultIt('draws the zone distribution with no press on its header', async () => {
      const tree = await renderCycling({ zones: powerZones });

      expect(tree.getByTestId('fitness-section-zones')).toBeTruthy();
      expect(tree.getByTestId('zone-bar-2')).toBeTruthy();
    });

    vaultIt('puts the eFTP trend Show data in its section header, not under the plot', async () => {
      const tree = await renderCycling();

      expect(
        within(tree.getByTestId('fitness-section-trends-header')).getByRole('button', {
          name: 'charts.showData',
        })
      ).toBeTruthy();
      expect(tree.getAllByRole('button', { name: 'charts.showData' })).toHaveLength(1);
    });

    vaultIt('prints the eFTP figure once, in the chart body', async () => {
      const tree = await renderCycling();

      expect(tree.queryByTestId('fitness-trends-value')).toBeNull();
    });
  });
});
