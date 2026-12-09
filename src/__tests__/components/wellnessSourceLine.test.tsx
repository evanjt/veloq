/**
 * Scenario: the wellness trend chart is drawn for a library whose wellness
 * comes from Garmin, and for one whose wellness comes from intervals.icu.
 *
 * Expected behaviour: the chart carries a source line naming the source, the
 * HRV row of a Garmin library is labelled as Garmin's overnight average, no
 * text on a Garmin library names intervals.icu, and an empty chart says its
 * history is still arriving while the first download has not landed.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { FfiSourceKind, RangeCoverage } from 'veloqrs';

import { WellnessTrendsChart } from '@/features/wellness/components/WellnessTrendsChart';
import { initialiseI18n } from '@/i18n';
import type { WellnessData } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

const DAYS: WellnessData[] = [41, 44, 43, 46].map((hrv, i) => ({
  id: `2026-05-0${i + 1}`,
  hrv,
  restingHR: 50 + i,
  sleepSecs: 7 * 3600 + i * 600,
}));

const GARMIN = { available: true, kind: FfiSourceKind.Garmin, selfReport: false };
const INTERVALS = { available: true, kind: FfiSourceKind.Intervals, selfReport: true };

function everyText(): string {
  return JSON.stringify(screen.toJSON());
}

beforeAll(async () => {
  await initialiseI18n();
});

describe('wellness trend chart source line', () => {
  it('names Garmin on a Garmin library, labels HRV as its overnight average and never names intervals.icu', async () => {
    await render(<WellnessTrendsChart data={DAYS} timeRange="1m" source={GARMIN} />);

    expect(screen.getByTestId('wellness-source-line')).toHaveTextContent(/Garmin/);
    expect(screen.getByText('HRV, overnight average')).toBeTruthy();
    expect(screen.getByTestId('wellness-row-rhr')).toBeTruthy();
    expect(screen.getByTestId('wellness-row-sleep')).toBeTruthy();
    expect(everyText()).not.toContain('intervals.icu');
  });

  it('names intervals.icu on an intervals.icu library and keeps the plain HRV label', async () => {
    await render(<WellnessTrendsChart data={DAYS} timeRange="1m" source={INTERVALS} />);

    expect(screen.getByTestId('wellness-source-line')).toHaveTextContent(/intervals.icu/);
    expect(screen.queryByText('HRV, overnight average')).toBeNull();
  });

  it('names no source when the engine has not said which one', async () => {
    await render(<WellnessTrendsChart data={DAYS} timeRange="1m" />);

    expect(screen.queryByTestId('wellness-source-line')).toBeNull();
  });

  it('says the history is still arriving on an empty Garmin chart that was not downloaded', async () => {
    await render(
      <WellnessTrendsChart
        data={[]}
        timeRange="1m"
        coverage={RangeCoverage.NotFetched}
        source={GARMIN}
      />
    );

    expect(screen.getByTestId('wellness-trends-arriving')).toBeTruthy();
    expect(everyText()).not.toContain('intervals.icu');
  });

  it('describes an empty Garmin chart without naming intervals.icu', async () => {
    await render(
      <WellnessTrendsChart
        data={[]}
        timeRange="1m"
        coverage={RangeCoverage.Empty}
        source={GARMIN}
      />
    );

    expect(everyText()).not.toContain('intervals.icu');
    expect(everyText()).toContain('Garmin');
  });
});
