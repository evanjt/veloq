/**
 * Scenario: a library whose only sources are files or recordings holds no wellness, and the
 * surfaces that read wellness would draw dashes or stale figures.
 *
 * Expected behaviour: with no wellness source the section correlation card, the activity's
 * wellness figures and the feed card's wellness metrics are absent; with a source they render.
 */

import React from 'react';
import { render, renderHook } from '@testing-library/react-native';
import { settings } from 'veloqrs';

import { InsightfulStats } from '@/features/activity/components/stats/InsightfulStats';
import { SectionCorrelationCard } from '@/features/routes/components/section/SectionCorrelationCard';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { useDashboardPreferences } from '@/features/settings/stores/summaryCardPreferences';
import type { WellnessData } from '@/types';

import { activityRecord } from '../../__shared__/activityRecord';
import { summaryCardBundle } from '../../__shared__/summaryCardBundle';

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    FfiCorrelation_Tags: {
      TooFew: 'TooFew',
      Undefined: 'Undefined',
      Inconclusive: 'Inconclusive',
      Mover: 'Mover',
    },
  })
);
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('@/i18n', () => ({
  i18n: { t: (key: string) => key },
  getCurrentLanguage: () => 'en-GB',
}));
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
jest.mock('@/features/stats', () => ({ usePaceCurve: () => ({ data: null }) }));
jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

const source = jest.mocked(settings.getWellnessSource);
const NONE = { available: false, selfReport: false };
const INTERVALS = { available: true, kind: 1, selfReport: true };

const ride = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
});
const wellness = { ctl: 61, atl: 70, formText: '-9 form' } as WellnessData;

const correlations = [
  {
    direction: 'same',
    variable: 'hrv',
    result: { tag: 'Mover', inner: { r: 0.43, n: 31, low: 0.12, high: 0.68 } },
  },
] as never;

describe('with no wellness source', () => {
  it('draws no correlation card, and draws it with a source', async () => {
    source.mockReturnValue(NONE);
    const without = await render(
      <SectionCorrelationCard correlations={correlations} floor={10} isDark={false} />
    );
    expect(without.queryByTestId('section-correlation-row-same-hrv')).toBeNull();

    source.mockReturnValue(INTERVALS);
    const withSource = await render(
      <SectionCorrelationCard correlations={correlations} floor={10} isDark={false} />
    );
    expect(withSource.queryByTestId('section-correlation-row-same-hrv')).not.toBeNull();
  });

  it('lists no fitness figures on an activity, and lists them with a source', async () => {
    source.mockReturnValue(NONE);
    const without = await render(<InsightfulStats activity={ride} wellness={wellness} />);
    expect(without.queryByText('-9 form')).toBeNull();

    source.mockReturnValue(INTERVALS);
    const withSource = await render(<InsightfulStats activity={ride} wellness={wellness} />);
    expect(withSource.queryAllByText('-9 form').length).toBeGreaterThan(0);
  });

  it('gives the feed card no wellness metrics, and gives them with a source', () => {
    const DEFAULTS = useDashboardPreferences.getState().summaryCard;
    useDashboardPreferences.setState({
      summaryCard: { ...DEFAULTS, supportingMetrics: ['hrv', 'rhr'] as never },
    });
    const bundle = summaryCardBundle({ wellness: { hrv: 52, rhr: 48 } });
    const read = () =>
      renderHook(() => useSummaryCardData(bundle, { awaitPrecomputed: true })).result.current
        .supportingMetrics;

    source.mockReturnValue(INTERVALS);
    expect(read()[0]).toMatchObject({ value: 52 });

    source.mockReturnValue(NONE);
    expect(read()[0]).not.toMatchObject({ value: 52 });
    expect(read()[1]).not.toMatchObject({ value: 48 });
  });
});
