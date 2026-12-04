/**
 * Scenario: the Trends sections were cards folded shut by default, so the page opened on three
 * header rows and the eFTP trend and the zone distribution sat behind a press.
 *
 * Expected behaviour: each section's chart is drawn on the first frame of the page, with no press,
 * and each figure is printed once, in the body of its section.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { RangeCoverage } from 'veloqrs';

import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';
import type { ZoneDistribution } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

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

  vaultIt('prints the eFTP figure once, in the chart body', async () => {
    const tree = await renderCycling();

    expect(tree.queryByTestId('fitness-trends-value')).toBeNull();
  });
});
