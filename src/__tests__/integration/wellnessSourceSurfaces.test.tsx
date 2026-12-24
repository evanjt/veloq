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
import { act, render, renderHook, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FfiSourceKind, settings, type HrvTrend } from 'veloqrs';

import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { aboutInsights } from '@/features/insights/lib/aboutCopy';
import FeedScreen from '@/app/(tabs)/(feed)';
import ActivityDetailScreen from '@/app/activity/[id]';
import MapScreen from '@/app/(tabs)/map';
import { AthleteThresholds } from '@/features/settings/components/AthleteThresholds';
import { WellnessConnectorOrder } from '@/features/settings/components/WellnessConnectorOrder';
import { SectionCorrelationCard } from '@/features/routes/components/section/SectionCorrelationCard';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { useDashboardPreferences } from '@/features/settings/stores/summaryCardPreferences';
import { i18n, initialiseI18n } from '@/i18n';
import { MapPreferencesProvider } from '@/features/settings';
import { TopSafeAreaProvider } from '@/shared/app/TopSafeAreaContext';

import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { holdSources } from '@/__tests__/__shared__/librarySources';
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
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false, colors: jest.requireActual('@/theme').colors }),
  useMetricSystem: () => true,
}));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => false,
  }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => undefined,
  Stack: Object.assign(() => null, { Screen: () => null }),
  Link: ({ children }: { children?: React.ReactNode }) => children ?? null,
  useIsFocused: () => true,
  useNavigation: () => ({ addListener: () => () => undefined, getParent: () => undefined }),
}));
jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, isOffline: false, isWifi: true }),
}));

const source = jest.mocked(settings.getWellnessSource);
const GARMIN = {
  available: true,
  kind: FfiSourceKind.Garmin,
  selfReport: false,
  fitnessHeld: false,
};
const INTERVALS = {
  available: true,
  kind: FfiSourceKind.Intervals,
  selfReport: true,
  fitnessHeld: false,
};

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
  hrvSources: [] as FfiSourceKind[],
  result: { tag: 'Mover', inner: { r: 0.43, n: 31, low: 0.12, high: 0.68 } },
});
const hrvRow = (sources: FfiSourceKind[]) => ({ ...mover('hrv'), hrvSources: sources });
const correlations = [hrvRow([FfiSourceKind.Intervals]), mover('mood')] as never;
const withoutSelfReport = [hrvRow([FfiSourceKind.Garmin])] as never;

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

  it('names the source of the readings, not the first connected one', () => {
    const [insight] = generateHrvTrendInsight(
      { ...trend, sources: [FfiSourceKind.Garmin] } as HrvTrend,
      0,
      t,
      'intervals'
    );

    expect(insight.methodology?.description).toContain('Garmin');
    expect(JSON.stringify(insight)).not.toContain('intervals.icu');
  });

  it('names no source for a window of several', () => {
    const [insight] = generateHrvTrendInsight(
      { ...trend, sources: [FfiSourceKind.Garmin, FfiSourceKind.Intervals] } as HrvTrend,
      0,
      t,
      'intervals'
    );

    expect(insight.methodology?.description).not.toContain('Garmin');
    expect(insight.methodology?.description).not.toContain('intervals.icu');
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

describe('the section correlation card, naming the source of the HRV it read', () => {
  const hrvFrom = (sources: FfiSourceKind[]) => [{ ...mover('hrv'), hrvSources: sources }] as never;

  it('labels HRV from the days it read, not from the library source', async () => {
    source.mockReturnValue(GARMIN);
    await render(
      <SectionCorrelationCard
        correlations={hrvFrom([FfiSourceKind.Intervals])}
        floor={10}
        isDark={false}
      />
    );

    expect(screen.queryByText('HRV, overnight average')).toBeNull();
    expect(screen.getByTestId('section-correlation-source')).toHaveTextContent(/intervals\.icu/);
  });

  it('names no source for HRV read across several', async () => {
    source.mockReturnValue(GARMIN);
    await render(
      <SectionCorrelationCard
        correlations={hrvFrom([FfiSourceKind.Garmin, FfiSourceKind.Intervals])}
        floor={10}
        isDark={false}
      />
    );

    expect(screen.queryByText('HRV, overnight average')).toBeNull();
    expect(screen.queryByTestId('section-correlation-source')).toBeNull();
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

  it('labels the hero from the source of the newest HRV, not the library source', () => {
    source.mockReturnValue(GARMIN);
    const DEFAULTS = useDashboardPreferences.getState().summaryCard;
    useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, heroMetric: 'hrv' } });
    const bundle = summaryCardBundle({
      wellness: { hrv: 52, rhr: 48, hrvSource: FfiSourceKind.Intervals },
    });
    const { result } = renderHook(() => useSummaryCardData(bundle, { awaitPrecomputed: true }));
    expect(result.current.heroLabel).toBe('HRV');
  });

  it('keeps the plain label on an intervals.icu library', () => {
    source.mockReturnValue(INTERVALS);
    expect(heroLabel()).toBe('HRV');
  });
});

const renderWithQuery = (ui: React.ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MapPreferencesProvider>
        <TopSafeAreaProvider>{ui}</TopSafeAreaProvider>
      </MapPreferencesProvider>
    </QueryClientProvider>
  );
};

/** The only source entries a library with one source may show. */
const ALLOWED_SOURCE_ENTRIES = new Set(['sources-screen', 'sources-add', 'fitness-source-note']);

/** Every source-named test ID in the rendered tree, so a surface needs no ID of its own. */
const sourceTestIds = (): string[] =>
  screen
    .UNSAFE_getAllByProps({})
    .map((node) => node.props.testID)
    .filter((id): id is string => typeof id === 'string' && /source/i.test(id));

describe('a library with one intervals.icu source', () => {
  beforeEach(() => {
    holdSources(FfiSourceKind.Intervals);
    jest.mocked(settings.wellnessConnectors).mockReturnValue({
      order: [FfiSourceKind.Intervals],
      exclusive: undefined,
      intervalsPullsGarmin: false,
    } as never);
    jest.mocked(settings.getThresholdsScreenData).mockReturnValue({
      profile: [],
      sports: [],
      hrZoneDefaultPercents: [60, 70, 80, 90, 100],
    } as never);
  });

  describe.each([
    [
      'the Settings thresholds page',
      () => renderWithQuery(<AthleteThresholds />),
      'athlete-thresholds-source-order',
    ],
    [
      'the Settings account page',
      () => renderWithQuery(<WellnessConnectorOrder />),
      'wellness-only',
    ],
  ])('on %s', (_surface, renderSurface, severalSourcesControl) => {
    it('offers no control meant for several sources', async () => {
      renderSurface();
      await act(async () => {});

      expect(screen.queryByTestId(severalSourcesControl)).toBeNull();
    });
  });

  describe.each([
    ['the feed', () => renderWithQuery(<FeedScreen />)],
    ['the activity page', () => renderWithQuery(<ActivityDetailScreen />)],
    ['the map', () => renderWithQuery(<MapScreen />)],
  ])('on %s', (_surface, renderSurface) => {
    it('shows only the allowed source entries', async () => {
      renderSurface();
      await act(async () => {});

      expect(screen.queryByText('Something went wrong')).toBeNull();
      expect(sourceTestIds().filter((id) => !ALLOWED_SOURCE_ENTRIES.has(id))).toEqual([]);
    });
  });
});
