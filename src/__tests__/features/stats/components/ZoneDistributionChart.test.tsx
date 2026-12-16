import React from 'react';
import { render, within } from '@testing-library/react-native';
import { FfiSourceKind, RangeCoverage } from 'veloqrs';
import { holdSources } from '../../../__shared__/librarySources';
import { ZoneDistributionChart } from '@/features/stats/components/ZoneDistributionChart';
import type { ZoneDistribution } from '@/types';
import { ZoneTimeCard } from '@/features/activity/components/ZoneTimeCard';

const ZONES: ZoneDistribution[] = [
  { zone: 1, name: 'Recovery', seconds: 600, share: 50 },
  { zone: 2, name: 'Endurance', seconds: 600, share: 50 },
];

const THIRDS = [
  { seconds: 1200, share: 34 },
  { seconds: 1200, share: 33 },
  { seconds: 1200, share: 33 },
];

const printedShares = (texts: string[]) =>
  texts.filter((text) => /^\d+%$/.test(text)).map((text) => Number(text.slice(0, -1)));

function allText(view: Awaited<ReturnType<typeof render>>): string[] {
  return view
    .UNSAFE_queryAllByType(require('react-native').Text)
    .map((node: { props: { children?: unknown } }) => node.props.children)
    .filter((child: unknown): child is string => typeof child === 'string');
}

/**
 * Scenario: the Training Zones card on a device that has downloaded ninety days
 * of an account with years of rides. Picking a longer range shows "no zone
 * data", or totals that stop where the download did, and says nothing.
 *
 * Expected behaviour: with no zone time and a range never downloaded the card
 * says it is not downloaded, and with zone time over a range partly downloaded
 * it carries a quiet line under the bars.
 */

describe('ZoneDistributionChart over a range never downloaded', () => {
  beforeEach(() => holdSources(FfiSourceKind.Intervals));

  it('says the range is not downloaded rather than holding no zone data', async () => {
    const view = await render(
      <ZoneDistributionChart data={undefined} coverage={RangeCoverage.NotFetched} />
    );

    expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy();
    expect(view.queryByText('stats.noZoneData')).toBeNull();
  });

  it('keeps the empty state for a range the census says is empty', async () => {
    const view = await render(<ZoneDistributionChart data={[]} coverage={RangeCoverage.Empty} />);

    expect(view.getByText('stats.noZoneData')).toBeTruthy();
    expect(view.queryByText('stats.rangeNotDownloaded')).toBeNull();
  });

  vaultIt('adds a quiet line under zone time from a range partly downloaded', async () => {
    const view = await render(
      <ZoneDistributionChart data={ZONES} coverage={RangeCoverage.NotFetched} />
    );

    expect(view.getByTestId('zone-distribution-partial')).toBeTruthy();
  });

  vaultIt('carries no line when the range is downloaded', async () => {
    const view = await render(
      <ZoneDistributionChart data={ZONES} coverage={RangeCoverage.Loaded} />
    );

    expect(view.queryByTestId('zone-distribution-partial')).toBeNull();
  });
});

/**
 * Scenario: three zones each hold a third of the time. Each share rounded on
 * its own prints 33%, 33% and 33%, which totals 99.
 *
 * Expected behaviour: the cards print the engine's whole shares, which total
 * 100, and do no rounding of their own.
 */

describe('zone shares', () => {
  it('the period card prints the shares the engine gave, totalling 100', async () => {
    const data: ZoneDistribution[] = THIRDS.map((band, i) => ({
      zone: i + 1,
      name: `Band ${i + 1}`,
      ...band,
    }));

    const view = await render(<ZoneDistributionChart data={data} type="hr" />);

    const shares = printedShares(allText(view));
    expect(shares).toEqual([34, 33, 33]);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(100);
  });

  it('the activity card prints the shares the engine gave, totalling 100', async () => {
    const view = await render(
      <ZoneTimeCard
        blockId="zones"
        title="Zones"
        zoneTotalLabel={(duration) => duration}
        bands={THIRDS.map((band, i) => ({ zone: i + 1, min: i * 10, max: i * 10 + 10, ...band }))}
        formatRange={(min, max) => `${min}-${max}`}
        chartName="Zones"
      />
    );

    expect(printedShares(allText(view))).toEqual([34, 33, 33]);
    expect(view.getByTestId('zones-header-title')).toBeTruthy();
  });
});

describe('ZoneDistributionChart Show data placement', () => {
  vaultIt('puts Show data in the chart header beside the period, not under the bars', async () => {
    const view = await render(
      <ZoneDistributionChart testID="zones-hr" type="hr" data={ZONES} periodLabel="Last 7 days" />
    );

    const header = view.getByTestId('zones-hr-header');
    expect(within(header).getByRole('button', { name: 'charts.showData' })).toBeTruthy();
    expect(view.getAllByRole('button', { name: 'charts.showData' })).toHaveLength(1);
  });
});
