/**
 * Scenario: a library whose wellness comes from Garmin, which serves one
 * overnight HRV average a day and no self-report, beside one whose wellness
 * comes from intervals.icu.
 *
 * Expected behaviour: the HRV insight, the insights sources line, the section
 * correlation card and the summary card label Garmin's HRV as its overnight
 * average and name Garmin, never intervals.icu; the correlation card leaves the
 * self-report rows out. On an intervals.icu library they name intervals.icu and
 * keep the self-report rows.
 */

import React from 'react';
import { render, renderHook, screen } from '@testing-library/react-native';
import { FfiSourceKind, settings, type HrvTrend } from 'veloqrs';

import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { aboutInsights } from '@/features/insights/lib/aboutCopy';
import { SectionCorrelationCard } from '@/features/routes/components/section/SectionCorrelationCard';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { useDashboardPreferences } from '@/features/settings/stores/summaryCardPreferences';
import { i18n, initialiseI18n } from '@/i18n';

import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { summaryCardBundle } from '@/__tests__/__shared__/summaryCardBundle';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    FfiCorrelation_Tags: {
      TooFew: 'TooFew',
      Undefined: 'Undefined',
      Inconclusive: 'Inconclusive',
      Mover: 'Mover',
    },
  })
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(() => null),
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));

const source = jest.mocked(settings.getWellnessSource);
const GARMIN = { available: true, kind: FfiSourceKind.Garmin, selfReport: false };
const INTERVALS = { available: true, kind: FfiSourceKind.Intervals, selfReport: true };

const t = ((key: string, vars: Record<string, unknown> = {}) =>
  i18n.t(key as never, vars)) as never;

const trend = {
  label: 'stable',
  reason: 'halves',
  avg: 50,
  latest: 49,
  dataPoints: 5,
  sparkline: datedSeries([50, 50, 50, 51, 49]),
} as HrvTrend;

const mover = (variable: string) => ({
  direction: 'same',
  variable,
  familySize: 2,
  strength: 'none',
  fasterWhen: null,
  largestN: 0,
  reading: 'none',
  demoted: false,
  result: { tag: 'Mover', inner: { r: 0.43, n: 31, low: 0.12, high: 0.68 } },
});
const correlations = [mover('hrv'), mover('mood')] as never;
const withoutSelfReport = [mover('hrv')] as never;

beforeAll(async () => {
  await initialiseI18n();
});

describe('the HRV insight', () => {
  it('labels Garmin HRV as its overnight average and names Garmin, not intervals.icu', () => {
    const [insight] = generateHrvTrendInsight(trend, 0, t, 'garmin');

    expect(insight.supportingData?.hero?.label).toBe('Latest overnight HRV');
    expect(insight.methodology?.description).toContain('Garmin');
    expect(JSON.stringify(insight)).not.toContain('intervals.icu');
  });

  it('names intervals.icu on an intervals.icu library', () => {
    const [insight] = generateHrvTrendInsight(trend, 0, t, 'intervals');

    expect(insight.supportingData?.hero?.label).toBe('Latest HRV');
    expect(insight.methodology?.description).toContain('intervals.icu');
  });
});

describe('the insights sources line', () => {
  it('names Garmin as the source of HRV and not intervals.icu', () => {
    const body = JSON.stringify(aboutInsights(t, 'insights', 'garmin', false).rows);

    expect(body).toContain('Garmin');
    expect(body).not.toContain('intervals.icu');
  });
});

describe('the section correlation card', () => {
  it('labels Garmin HRV, names Garmin and leaves the self-report rows out', async () => {
    source.mockReturnValue(GARMIN);
    await render(
      <SectionCorrelationCard correlations={withoutSelfReport} floor={10} isDark={false} />
    );

    expect(screen.getByText('HRV, overnight average')).toBeTruthy();
    expect(screen.getByTestId('section-correlation-source')).toHaveTextContent(/Garmin/);
    expect(screen.queryByTestId('section-correlation-row-same-mood')).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain('intervals.icu');
  });

  it('names intervals.icu and keeps the self-report rows on an intervals.icu library', async () => {
    source.mockReturnValue(INTERVALS);
    await render(<SectionCorrelationCard correlations={correlations} floor={10} isDark={false} />);

    expect(screen.getByTestId('section-correlation-source')).toHaveTextContent(/intervals\.icu/);
    expect(screen.getByTestId('section-correlation-row-same-mood')).toBeTruthy();
    expect(screen.queryByText('HRV, overnight average')).toBeNull();
  });
});

describe('the summary card', () => {
  const heroLabel = () => {
    const DEFAULTS = useDashboardPreferences.getState().summaryCard;
    useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, heroMetric: 'hrv' } });
    const bundle = summaryCardBundle({ wellness: { hrv: 52, rhr: 48 } });
    return renderHook(() => useSummaryCardData(bundle, { awaitPrecomputed: true })).result.current
      .heroLabel;
  };

  it('labels Garmin HRV as overnight', () => {
    source.mockReturnValue(GARMIN);
    expect(heroLabel()).toBe('Overnight HRV');
  });

  it('keeps the plain label on an intervals.icu library', () => {
    source.mockReturnValue(INTERVALS);
    expect(heroLabel()).toBe('HRV');
  });
});
