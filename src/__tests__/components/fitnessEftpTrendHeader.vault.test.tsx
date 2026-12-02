/**
 * Scenario: the eFTP Trend row headlined the FTP setting beside an arrow and a chart drawn from
 * the daily estimate series.
 *
 * Expected behaviour: the headline is the latest estimate of that series, whatever the setting says.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { RangeCoverage } from 'veloqrs';

import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

function renderCycling({
  trendsExpanded = false,
  zonesExpanded = false,
  dominantZone = null,
}: {
  trendsExpanded?: boolean;
  zonesExpanded?: boolean;
  dominantZone?: { name: string; share: number } | null;
} = {}) {
  return render(
    <FitnessTrendSections
      sportMode="Cycling"
      timeRange="1m"
      powerZones={undefined}
      hrZones={undefined}
      thresholdPace={undefined}
      runLthr={undefined}
      periodCoverage={RangeCoverage.Loaded}
      eftpCoverage={RangeCoverage.Loaded}
      dominantZone={dominantZone}
      zonesExpanded={zonesExpanded}
      onZonesToggle={jest.fn()}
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
      ftpTrend="up"
      trendsExpanded={trendsExpanded}
      onTrendsToggle={jest.fn()}
      decouplingSource={null}
      efficiencyExpanded={false}
      onEfficiencyToggle={jest.fn()}
    />
  );
}

describe('the eFTP Trend row headline', () => {
  it('states the latest estimate of the series its chart and arrow read', async () => {
    const tree = await renderCycling();

    expect(tree.getAllByText(/305/).length).toBeGreaterThan(0);
  });

  vaultIt('keeps the figure in the closed header', async () => {
    const tree = await renderCycling({ trendsExpanded: false });

    expect(tree.getByTestId('fitness-trends-value')).toHaveTextContent(/305/);
  });

  vaultIt('drops the header figure while the section is open, the chart prints it', async () => {
    const tree = await renderCycling({ trendsExpanded: true });

    expect(tree.queryByTestId('fitness-trends-value')).toBeNull();
    expect(tree.getByTestId('ftp-trend-value')).toHaveTextContent(/305/);
  });
});

describe('the zone header', () => {
  const dominantZone = { name: 'Z2', share: 45 };

  vaultIt('keeps the dominant zone in the closed header', async () => {
    const tree = await renderCycling({ zonesExpanded: false, dominantZone });

    expect(tree.getByTestId('fitness-zones-value')).toHaveTextContent('Z2: 45%');
  });

  vaultIt('drops the dominant zone from the header while the section is open', async () => {
    const tree = await renderCycling({ zonesExpanded: true, dominantZone });

    expect(tree.queryByTestId('fitness-zones-value')).toBeNull();
  });
});
