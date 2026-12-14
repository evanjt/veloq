import { renderHook, act } from '@testing-library/react-native';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { getEngine } from '@/shared/native/engine';
import { startDateLocalToEpochSeconds } from '@/shared/time/startDate';
import { installUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';
import {
  useDashboardPreferences,
  AVAILABLE_METRICS,
  supportingMetricChoices,
} from '@/features/settings/stores/summaryCardPreferences';
import { formatDurationHuman } from '@/shared/format/format';
import {
  type FfiSummaryCardData,
  type FfiPaceTrend,
  RangeCoverage,
  type SummaryCardData as EngineSummaryCardData,
} from 'veloqrs';
import { summaryCardBundle } from '@/__tests__/__shared__/summaryCardBundle';
import { ABSENT } from '@/shared/format/absent';
import { formZoneColor } from '@/features/fitness/lib/fitness';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import type { MetricId } from '@/features/settings/stores/summaryCardPreferences';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/features/wellness/hooks/useHasWellnessSource', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/wellness/hooks/useHasWellnessSource',
    [
      () => ({
        useHasWellnessSource: () => true,
        hasWellnessSourceNow: () => true,
        useWellnessSource: () => undefined,
        wellnessSourceNow: () => undefined,
      }),
      () => jest.requireActual('@/features/wellness/hooks/useHasWellnessSource'),
      () => ({
        useHasWellnessSource: () => false,
        hasWellnessSourceNow: () => false,
        useWellnessSource: () => undefined,
        wellnessSourceNow: () => undefined,
      }),
    ]
  )
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => ({
      i18n: { t: (key: string) => key },
      getCurrentLanguage: () => 'en-GB',
    }),
    () => jest.requireActual('@/i18n'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => ({ useAthlete: () => ({ data: undefined }) }),
    () => ({
      useAthlete: () => ({ data: undefined }),
    }),
  ])
);

jest.mock('@/features/stats', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats', [
    () => ({ usePaceCurve: () => ({ data: undefined }) }),
    () => ({ usePaceCurve: () => ({ data: null }) }),
    () => ({ usePaceCurve: (o: unknown) => mockPaceCurve(o) }),
    () => ({
      usePaceCurve: () => ({ data: undefined }),
    }),
    () => ({ usePaceCurve: () => ({ data: {} }) }),
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => ({ useMetricSystem: () => true }),
    () => ({ useMetricSystem: () => mockMetric }),
    () => ({
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/features/wellness', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/wellness', [
    () => jest.requireActual('@/features/wellness'),
    () => ({
      ...jest.requireActual('@/features/wellness/lib/wellnessSourceCopy'),
      useHasWellnessSource: () => true,
      useWellnessSource: () => undefined,
      useWellness: () => ({ data: undefined }),
      useWellnessGeneration: () => 0,
    }),
    () => ({
      ...jest.requireActual('@/features/wellness/lib/wellnessSourceCopy'),
      useHasWellnessSource: () => true,
      useWellnessSource: () => undefined,
      useWellness: () => ({ data: undefined }),
      useWellnessGeneration: () => mockWellnessGeneration,
    }),
    () => ({
      ...jest.requireActual('@/features/wellness/lib/wellnessSourceCopy'),
      useHasWellnessSource: () => false,
      useWellnessSource: () => undefined,
      useWellness: () => ({ data: undefined }),
      useWellnessGeneration: () => 0,
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const engine = {
  getSummaryCardData: jest.fn((_now: number) => null),
  getWellnessSparklines: jest.fn(() => null),
  subscribe: jest.fn(() => () => {}),
};

const NOW = Date.parse('2026-09-23T12:00:00Z');

let restoreClock: (() => void) | undefined;

let mockMetric = true;

const BUNDLE = summaryCardBundle({
  wellness: { hrv: 52, rhr: 48 },
  ftpTrend: { latestFtp: 262, previousFtp: 255 },
  runPaceTrend: {
    latestPace: 3.5,
    previousPace: 3.4,
    glyph: '↑',
    latestPaceMetricText: '4:46',
    latestPaceImperialText: '7:40',
  },
  swimPaceTrend: {
    latestPace: 1.35,
    previousPace: 1.25,
    glyph: '↑',
    latestPaceMetricText: '1:14',
    latestPaceImperialText: '1:08',
  },
});

const DEFAULTS = useDashboardPreferences.getState().summaryCard;

function metrics(bundle: FfiSummaryCardData, ids: string[]) {
  useDashboardPreferences.setState({
    summaryCard: { ...DEFAULTS, supportingMetrics: ids as never },
  });
  const { result } = renderHook(() => useSummaryCardData(bundle, { awaitPrecomputed: true }));
  return result.current.supportingMetrics;
}

const mockPaceCurve = jest.fn((_options: unknown) => ({ data: { criticalSpeed: 3.1 } }));

function card(run: Partial<FfiPaceTrend>, swim: Partial<FfiPaceTrend>) {
  return summaryCardBundle({ runPaceTrend: run, swimPaceTrend: swim });
}

async function metricsUseSummaryCardDataPaceOneSource(bundle: ReturnType<typeof card>) {
  const { result } = await renderHook(() => useSummaryCardData(bundle, { awaitPrecomputed: true }));
  const [pace, css] = result.current.supportingMetrics;
  return { pace, css };
}

const CARD = summaryCardBundle({
  currentWeek: { count: 4, totalDuration: 7200 },
  prevWeek: { count: 2, totalDuration: 3600 },
  ftpTrend: { latestFtp: 250, previousFtp: 240 },
  runPaceTrend: { latestPace: 3.5, previousPace: 3.4 },
  swimPaceTrend: { latestPace: 1.2, previousPace: 1.2 },
});

const engineUseSummaryCardDataPlaceholdersWhileAwaiting = {
  getSummaryCardData: jest.fn(() => CARD),
  subscribe: jest.fn(() => () => {}),
};

let mockWellnessGeneration = 0;

const SPARKLINES = {
  fitness: [70, 71, 72],
  fatigue: [60, 61, 62],
  form: [10, 10, 10],
  formZone: Array(3).fill('greyZone'),
  formText: Array(3).fill('0'),
  hrv: [55, 56, 57],
  rhr: [48, 48, 47],
  hrvRead: [true, false, true],
  rhrRead: [true, true, true],
};

const engineUseSummaryCardDataSparklinesBundled = {
  getSummaryCardData: jest.fn(() => CARD),
  getWellnessSparklines: jest.fn(() => SPARKLINES),
  subscribe: jest.fn(() => () => {}),
};

const WELLNESS: EngineSummaryCardData['wellness'] = {
  fitness: 62,
  fitnessTrend: '↑',
  form: 18,
  formZone: 'fresh',
  formText: '+18',
  formTrend: '→',
  hrv: 71,
  hrvTrend: '↓',
  rhr: 47,
  // Resting heart rate fell, which the engine judged an improvement, so the
  // arrow points up against the number's own direction.
  rhrTrend: '↑',
  weight: 70.4,
};

function withoutReadings(...keys: (keyof typeof WELLNESS)[]): typeof WELLNESS {
  const copy = { ...WELLNESS };
  for (const key of keys) delete copy[key];
  return copy;
}

const CARDUseSummaryCardDataWellnessBundled = summaryCardBundle({
  wellness: WELLNESS,
  currentWeek: { count: 4, totalDuration: 7200 },
  prevWeek: { count: 2, totalDuration: 3600 },
  ftpTrend: { latestFtp: 250, previousFtp: 240 },
  runPaceTrend: { latestPace: 3.5, previousPace: 3.4 },
  swimPaceTrend: { latestPace: 1.2, previousPace: 1.2 },
});

const engineUseSummaryCardDataWellnessBundled = {
  getSummaryCardData: jest.fn(() => CARDUseSummaryCardDataWellnessBundled),
  getWellnessSparklines: jest.fn(() => null),
  getWellnessDays: jest.fn(() => ({ days: [], coverage: RangeCoverage.Empty })),
  subscribe: jest.fn(() => () => {}),
};

function metric(
  metrics: {
    label: string;
    value: number | string;
    color?: string | undefined;
    trend?: string | undefined;
  }[],
  label: string
) {
  return metrics.find((m) => m.label === label);
}

const BUNDLEUseSummaryCardDataEftpLabel = summaryCardBundle({
  ftpTrend: { latestFtp: 262, previousFtp: 255 },
});

const engineUseSummaryCardDataWaitsForStartup = {
  getSummaryCardData: jest.fn(() => CARD),
  subscribe: jest.fn(() => () => {}),
};

afterAll(settleVariants);

describe('useSummaryCardData', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/wellness/hooks/useHasWellnessSource', 0);
    useVariant('@/i18n', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('@/features/wellness', 0);
    useVariant('react-i18next', 0);
  });

  describe('useSummaryCardData.fallbackWeek', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 0);
      useVariant('@/i18n', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/wellness', 0);
    });

    /**
     * Scenario: with no startup bundle, as on the summary card settings preview,
     * the card built its week bounds as true instants of local midnight, while
     * the engine compares them against wall-clock dates stamped as UTC. East of
     * UTC last Sunday evening's ride counted in this week, west of it a Monday
     * morning ride counted in the last.
     *
     * Expected behaviour: the fallback read gives the engine wall-clock now so
     * the engine resolves both matching elapsed-week windows.
     */

    /** Wednesday 23 September 2026, midday UTC: still Wednesday at both offsets. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
    });

    afterEach(() => {
      restoreClock?.();
      restoreClock = undefined;
    });

    describe.each([
      ['UTC+10', 10],
      ['UTC-7', -7],
    ])('the fallback week read at %s', (_zone, offset) => {
      beforeEach(() => {
        restoreClock = installUtcOffset(offset, NOW);
      });

      it('asks the engine to resolve the weeks from wall-clock now', async () => {
        await renderHook(() => useSummaryCardData());

        const localTime = offset === 10 ? '2026-09-23T22:00:00' : '2026-09-23T05:00:00';
        expect(engine.getSummaryCardData).toHaveBeenCalledWith(
          startDateLocalToEpochSeconds(localTime)
        );
      });
    });
  });

  describe('useSummaryCardData.metricUnits', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
      useVariant('@/i18n', 0);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 1);
      useVariant('@/shared/app/useMetricSystem', 1);
      useVariant('@/features/wellness', 0);
    });

    /**
     * Scenario: the summary card's row read 'HRV 52 · RHR 48 · FTP 262 · Pace 7:40'
     * with no unit on any of them, so an imperial runner could not tell a pace per
     * mile from one per kilometre.
     *
     * Expected behaviour: each supporting metric carries the unit it is read in,
     * the pace one following the athlete's unit preference, and a placeholder
     * carries none.
     */

    afterEach(() => {
      mockMetric = true;
      useDashboardPreferences.setState({ summaryCard: DEFAULTS });
    });

    describe('the summary card supporting metrics', () => {
      vaultIt('give HRV, resting heart rate and power their units', () => {
        const [hrv, rhr, ftp] = metrics(BUNDLE, ['hrv', 'rhr', 'ftp']);

        expect(hrv).toMatchObject({ value: 52, unit: 'units.ms' });
        expect(rhr).toMatchObject({ value: 48, unit: 'units.bpm' });
        expect(ftp).toMatchObject({ value: 262, unit: 'units.watts' });
      });

      it('read the threshold pace and CSS per mile and per 100 yards when imperial', () => {
        mockMetric = false;
        const [pace, css] = metrics(BUNDLE, ['thresholdPace', 'css']);

        expect(`${pace.value}${pace.unit}`).toBe('7:40/mi');
        expect(`${css.value}${css.unit}`).toBe('1:08/100yd');
      });

      vaultIt('read them per kilometre and per 100 metres when metric', () => {
        const [pace, css] = metrics(BUNDLE, ['thresholdPace', 'css']);

        expect(pace.unit).toBe('/km');
        expect(css.unit).toBe('/100m');
      });

      vaultIt('give a placeholder no unit', () => {
        const empty = summaryCardBundle();
        for (const metric of metrics(empty, ['hrv', 'rhr', 'ftp', 'thresholdPace'])) {
          expect(metric.unit).toBeUndefined();
        }
      });

      vaultIt('write the week total as hours and minutes, not decimal hours', () => {
        const week = summaryCardBundle({ currentWeek: { count: 4, totalDuration: 23400 } });
        const [hours] = metrics(week, ['weekHours']);

        expect(hours.value).toBe(formatDurationHuman(23400));
        expect(hours.value).not.toBe('6.5h');
      });
    });
  });

  describe('useSummaryCardData.paceOneSource', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
      useVariant('@/i18n', 0);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 2);
      useVariant('@/shared/app/useMetricSystem', 1);
      useVariant('@/features/wellness', 0);
    });

    /**
     * Scenario: the summary card judged critical speed, in m/s, against a polarity
     * written for minutes per kilometre, so a faster threshold pace or CSS drew a
     * decline. It also printed the swim setting's CSS, and a separate pace curve's
     * critical speed, beside an arrow and a widget that both read the measured
     * series, so a swimmer with a year-old setting of 1.25 m/s and a measured 1.35
     * saw 1:20 on the card and 1:14 on the widget.
     *
     * Expected behaviour: the card draws the arrow the engine judged, and prints
     * the measured value the arrow and the widget describe.
     */

    beforeEach(() => {
      mockMetric = true;
      useDashboardPreferences.setState({
        summaryCard: { ...DEFAULTS, supportingMetrics: ['thresholdPace', 'css'] },
      });
    });

    afterEach(() => useDashboardPreferences.setState({ summaryCard: DEFAULTS }));

    describe('the pace arrows', () => {
      it('draw the glyph the engine judged, up for a faster pace', async () => {
        const { pace, css } = await metricsUseSummaryCardDataPaceOneSource(
          card(
            { latestPace: 3.95, previousPace: 3.8, glyph: '↑' },
            { latestPace: 1.25, previousPace: 1.35, glyph: '↓' }
          )
        );

        expect(pace.trend).toBe('↑');
        expect(css.trend).toBe('↓');
      });

      vaultIt('draw flat for a move the engine called flat', async () => {
        const { pace } = await metricsUseSummaryCardDataPaceOneSource(
          card({ latestPace: 3.83, previousPace: 3.8, glyph: '→' }, {})
        );

        expect(pace.trend).toBe('→');
      });

      vaultIt('draw nothing when the engine judged nothing', async () => {
        const { pace, css } = await metricsUseSummaryCardDataPaceOneSource(card({}, {}));

        expect(pace.trend).toBeUndefined();
        expect(css.trend).toBeUndefined();
      });
    });

    describe('the pace values', () => {
      // Text unlike what either speed would format to, so a card that formats the
      // speed itself fails and one that reads the engine's text passes.
      const RUN = {
        latestPace: 3.5,
        previousPace: 3.4,
        glyph: '↑',
        latestPaceMetricText: '5:55',
        latestPaceImperialText: '9:31',
      };
      const SWIM = {
        latestPace: 1.35,
        previousPace: 1.25,
        glyph: '↑',
        latestPaceMetricText: '2:22',
        latestPaceImperialText: '2:09',
      };

      it('print the engine text for the measured critical speed the arrow describes', async () => {
        const { pace, css } = await metricsUseSummaryCardDataPaceOneSource(card(RUN, SWIM));

        expect(css.value).toBe('2:22');
        expect(pace.value).toBe('5:55');
      });

      it.each([
        [true, '5:55', '2:22'],
        [false, '9:31', '2:09'],
      ])(
        "print the text for the athlete's unit system (metric %s)",
        async (isMetric, run, swim) => {
          mockMetric = isMetric;
          const { pace, css } = await metricsUseSummaryCardDataPaceOneSource(card(RUN, SWIM));

          expect(pace.value).toBe(run);
          expect(css.value).toBe(swim);
        }
      );

      vaultIt('print a placeholder with no measured pace', async () => {
        const { pace, css } = await metricsUseSummaryCardDataPaceOneSource(card({}, {}));

        expect(pace.value).toBe(ABSENT);
        expect(css.value).toBe(ABSENT);
      });
    });
  });

  describe('useSummaryCardData.placeholdersWhileAwaiting', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
      useVariant('@/i18n', 1);
      useVariant('@/shared/native/engine', 2);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/features/stats', 3);
      useVariant('@/shared/app/useMetricSystem', 2);
      useVariant('@/features/wellness', 1);
    });

    /**
     * Scenario: the feed hands the summary card `awaitPrecomputed`, so the card
     * renders before the startup bundle answers.
     *
     * Expected behaviour: while the bundle is absent the card says it is loading
     * and draws no number. It read `0 Fitness`, `FTP -` and `Week 0h` on a first
     * launch, and a zero reads as a measurement rather than as a gap.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
        engineUseSummaryCardDataPlaceholdersWhileAwaiting as unknown as ReturnType<typeof getEngine>
      );
    });

    describe('the summary card while the startup bundle is outstanding', () => {
      it('reports loading', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(undefined, { awaitPrecomputed: true })
        );

        expect(result.current.isLoading).toBe(true);
      });

      it('draws no hero number', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(undefined, { awaitPrecomputed: true })
        );

        expect(result.current.heroValue).toBe(ABSENT);
        expect(result.current.heroTrend).toBeUndefined();
      });

      it('draws no supporting number', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(undefined, { awaitPrecomputed: true })
        );

        expect(result.current.supportingMetrics.length).toBeGreaterThan(0);
        for (const metric of result.current.supportingMetrics) {
          expect(metric.value).toBe(ABSENT);
          expect(metric.trend).toBeUndefined();
        }
      });

      it('draws the numbers once the bundle lands', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(CARD, { awaitPrecomputed: true })
        );

        expect(result.current.isLoading).toBe(false);
        expect(result.current.supportingMetrics.some((m) => m.value !== ABSENT)).toBe(true);
      });

      it('leaves a caller with no bundle to wait for alone', async () => {
        const { result } = await renderHook(() => useSummaryCardData());

        expect(result.current.isLoading).toBe(false);
      });
    });
  });

  describe('useSummaryCardData.sparklinesBundled', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
      useVariant('@/i18n', 1);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/wellness', 2);
    });

    /**
     * Scenario: the feed card drew its sparklines from a second engine call beside
     * the startup bundle it had already read, and that call re-ran on every
     * wellness invalidation, which every `activities` event causes.
     *
     * Expected behaviour: the sparklines come with the bundle. A caller with no
     * bundle, the settings preview, keeps its own read.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      mockWellnessGeneration = 0;
      mockGetEngine.mockReturnValue(
        engineUseSummaryCardDataSparklinesBundled as unknown as ReturnType<typeof getEngine>
      );
    });

    describe('the feed card sparklines', () => {
      it('come from the bundle, with no second engine call', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(CARD, { awaitPrecomputed: true, precomputedSparklines: SPARKLINES })
        );

        expect(
          engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
        ).not.toHaveBeenCalled();
        expect(result.current.fitnessData).toEqual(SPARKLINES.fitness);
        expect(result.current.hrvData).toEqual(SPARKLINES.hrv);
        expect(result.current.hrvRead).toEqual(SPARKLINES.hrvRead);
        expect(result.current.rhrRead).toEqual(SPARKLINES.rhrRead);
      });

      vaultIt('are absent rather than re-read when the bundle carries none', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(CARD, { awaitPrecomputed: true, precomputedSparklines: null })
        );

        expect(
          engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
        ).not.toHaveBeenCalled();
        expect(result.current.fitnessData).toBeUndefined();
      });

      vaultIt('are not read while the feed waits for the bundle', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(undefined, { awaitPrecomputed: true })
        );

        expect(
          engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
        ).not.toHaveBeenCalled();
        expect(result.current.fitnessData).toBeUndefined();
      });

      it('are read for a caller with no bundle to wait for', async () => {
        const { result } = await renderHook(() => useSummaryCardData());

        expect(
          engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
        ).toHaveBeenCalledWith(30);
        expect(result.current.fitnessData).toEqual(SPARKLINES.fitness);
      });

      vaultIt(
        'are read again after a wellness sync and a pull-to-refresh, and not on a bare render',
        async () => {
          const { result, rerender } = await renderHook(() => useSummaryCardData());
          expect(
            engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
          ).toHaveBeenCalledTimes(1);

          await rerender({});
          expect(
            engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
          ).toHaveBeenCalledTimes(1);

          mockWellnessGeneration = 1;
          await rerender({});
          expect(
            engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
          ).toHaveBeenCalledTimes(2);

          await act(async () => {
            await result.current.refetch();
          });
          expect(
            engineUseSummaryCardDataSparklinesBundled.getWellnessSparklines
          ).toHaveBeenCalledTimes(3);
        }
      );
    });
  });

  describe('useSummaryCardData.fitnessWithoutWellnessSource', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 2);
      useVariant('@/i18n', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/wellness', 3);
    });

    beforeEach(() => {
      jest.clearAllMocks();
      mockGetEngine.mockReturnValue(
        engineUseSummaryCardDataWellnessBundled as unknown as ReturnType<typeof getEngine>
      );
    });

    afterEach(() => useDashboardPreferences.setState({ summaryCard: DEFAULTS }));

    /**
     * Scenario: a files-only library has no wellness source. Its fitness and
     * form are worked out from the rides it holds, so the engine bundle carries
     * them, while HRV, RHR and weight are wellness readings it never brought.
     *
     * Expected behaviour: fitness and form are drawn from the bundle; HRV, RHR
     * and weight are withheld.
     */

    it('draws the fitness the bundle holds', () => {
      useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, heroMetric: 'fitness' } });
      const { result } = renderHook(() =>
        useSummaryCardData(CARDUseSummaryCardDataWellnessBundled, { awaitPrecomputed: true })
      );

      expect(result.current.heroValue).toBe(62);
      expect(result.current.heroTrend).toBe('↑');
    });

    it('draws the form the bundle holds', () => {
      useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, heroMetric: 'form' } });
      const { result } = renderHook(() =>
        useSummaryCardData(CARDUseSummaryCardDataWellnessBundled, { awaitPrecomputed: true })
      );

      expect(result.current.heroValue).toBe('+18');
    });

    it('withholds HRV, RHR and weight', () => {
      for (const id of ['hrv', 'rhr', 'weight']) {
        const [metric] = metrics(CARDUseSummaryCardDataWellnessBundled, [id]);
        expect(metric?.value ?? ABSENT).toBe(ABSENT);
        expect(metric?.trend).toBeUndefined();
      }
    });

    it('draws the fitness series and withholds the HRV series', () => {
      useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, showSparkline: true } });
      const { result } = renderHook(() =>
        useSummaryCardData(CARDUseSummaryCardDataWellnessBundled, {
          awaitPrecomputed: true,
          precomputedSparklines: SPARKLINES,
        })
      );

      expect(result.current.fitnessData).toEqual(SPARKLINES.fitness);
      expect(result.current.formData).toEqual(SPARKLINES.form);
      expect(result.current.hrvData).toBeUndefined();
      expect(result.current.rhrData).toBeUndefined();
    });

    it('draws no fitness for a library with no rides to fold', () => {
      useDashboardPreferences.setState({ summaryCard: { ...DEFAULTS, heroMetric: 'fitness' } });
      const { result } = renderHook(() =>
        useSummaryCardData(summaryCardBundle({ wellness: withoutReadings('fitness', 'form') }), {
          awaitPrecomputed: true,
        })
      );

      expect(result.current.heroValue).toBe(ABSENT);
    });
  });

  describe('useSummaryCardData.wellnessBundled', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/features/wellness/hooks/useHasWellnessSource', 0);
      useVariant('@/i18n', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
      useVariant('@/features/wellness', 0);
    });

    /**
     * Scenario: the feed card derived its five wellness numbers and five arrows in
     * TypeScript from a month of parsed bodies, on every wellness invalidation,
     * for values the engine already holds as typed columns.
     *
     * Expected behaviour: the numbers and the glyphs come with the bundle, the
     * card makes no wellness read of its own, and the arrow drawn is the one the
     * engine judged rather than one TypeScript re-decided.
     */

    /** The bundle without the given readings, absent the way the engine leaves one out. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockGetEngine.mockReturnValue(
        engineUseSummaryCardDataWellnessBundled as unknown as ReturnType<typeof getEngine>
      );
    });

    /** The metric row the card draws for `label`, as the athlete reads it. */

    describe('the feed card wellness numbers', () => {
      it('come from the bundle, with the glyph the engine judged', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(CARDUseSummaryCardDataWellnessBundled, { awaitPrecomputed: true })
        );
        const metrics = result.current.supportingMetrics;

        // The bundle carries the current value and no baseline, so a trend the
        // card draws can only be the one the engine handed it.
        expect(result.current.heroValue).toBe(62);
        expect(result.current.heroTrend).toBe('↑');
        expect(metric(metrics, '⚖️')).toMatchObject({ value: '70.4kg' });
        expect(metric(metrics, '⚖️')?.trend).toBeUndefined();
      });

      vaultIt('makes no wellness read of its own', async () => {
        await renderHook(() =>
          useSummaryCardData(CARDUseSummaryCardDataWellnessBundled, { awaitPrecomputed: true })
        );

        expect(engineUseSummaryCardDataWellnessBundled.getWellnessDays).not.toHaveBeenCalled();
      });

      vaultIt('gives placeholders and no arrows before a bundle arrives', async () => {
        const { result } = await renderHook(() =>
          useSummaryCardData(undefined, { awaitPrecomputed: true })
        );
        const metrics = result.current.supportingMetrics;

        expect(result.current.heroValue).toBe(ABSENT);
        expect(result.current.heroTrend).toBeUndefined();
        // Weight with no reading is dropped from the row rather than drawn as zero.
        expect(metric(metrics, '⚖️')).toBeUndefined();
      });
    });

    it('keeps missing wellness distinct from measured zero after activities arrive', async () => {
      const missing = {
        ...CARDUseSummaryCardDataWellnessBundled,
        wellness: withoutReadings(
          'fitness',
          'fitnessTrend',
          'form',
          'formZone',
          'formText',
          'formTrend'
        ),
      };
      const { result, rerender } = await renderHook(
        ({ card }: { card: typeof CARDUseSummaryCardDataWellnessBundled }) =>
          useSummaryCardData(card, { awaitPrecomputed: true }),
        { initialProps: { card: missing as typeof CARDUseSummaryCardDataWellnessBundled } }
      );
      expect(result.current.isLoading).toBe(false);
      expect(result.current.heroValue).toBe(ABSENT);
      await rerender({
        card: {
          ...CARDUseSummaryCardDataWellnessBundled,
          wellness: { ...WELLNESS, fitness: 0, form: 0, formZone: 'greyZone', formText: '0' },
        },
      });
      expect(result.current.heroValue).toBe(0);
    });

    it('withholds the form zone until a form reading arrives', async () => {
      const preferences = useDashboardPreferences.getState().summaryCard;
      useDashboardPreferences.setState({
        summaryCard: { ...preferences, heroMetric: 'form', supportingMetrics: ['fitness', 'ftp'] },
      });
      try {
        const { result, rerender } = await renderHook(
          ({ wellness }: { wellness: typeof WELLNESS }) =>
            useSummaryCardData(
              { ...CARDUseSummaryCardDataWellnessBundled, wellness },
              { awaitPrecomputed: true }
            ),
          {
            initialProps: {
              wellness: withoutReadings(
                'fitness',
                'form',
                'formZone',
                'formText',
                'fitnessTrend',
                'formTrend'
              ),
            },
          }
        );
        expect(result.current.heroValue).toBe(ABSENT);
        expect(result.current.heroZone).toBeUndefined();
        expect(result.current.heroKeyColor).toBeUndefined();
        await rerender({
          wellness: { ...WELLNESS, fitness: 0, form: 0, formZone: 'greyZone', formText: '0' },
        });
        expect(result.current.heroValue).toBe('0');
        expect(result.current.heroZone).toBe('formZones.greyZone');
        expect(result.current.heroKeyColor).toBe(formZoneColor('greyZone', false));
      } finally {
        useDashboardPreferences.setState({ summaryCard: preferences });
      }
    });
  });
});

vaultDescribe('useSummaryCardData.eftpLabel', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
    useVariant('@/i18n', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/stats', 4);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('@/features/wellness', 0);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the summary card prints the daily eFTP under the word the app uses
   * for the FTP setting, so an athlete with a 280 W setting and a 251 W estimate
   * read "FTP 251" and, one tap on, "280 W" for the same word.
   *
   * Expected behaviour: the card and its metric picker name the estimate.
   */

  beforeEach(() => {
    useDashboardPreferences.setState({
      summaryCard: { ...DEFAULTS, supportingMetrics: ['ftp'] },
    });
  });

  afterEach(() => useDashboardPreferences.setState({ summaryCard: DEFAULTS }));

  describe('the summary card power metric', () => {
    it('names the daily estimate it prints', () => {
      const { result } = renderHook(() =>
        useSummaryCardData(BUNDLEUseSummaryCardDataEftpLabel, { awaitPrecomputed: true })
      );
      const [ftp] = result.current.supportingMetrics;

      expect(ftp.value).toBe(262);
      expect(ftp.label).toBe('metrics.eftp');
    });

    it('is offered in the picker under the same name', () => {
      const entry = AVAILABLE_METRICS.find((metric) => metric.id === 'ftp');

      expect(entry?.labelKey).toBe('metrics.eftp');
    });
  });
});

vaultDescribe('useSummaryCardData.waitsForStartup', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
    useVariant('@/i18n', 1);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/stats', 3);
    useVariant('@/shared/app/useMetricSystem', 2);
    useVariant('@/features/wellness', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the summary card falls back to its own `getSummaryCardData` read
   * when no precomputed bundle is handed to it. On the feed that bundle now
   * arrives after the first paint, so the fallback would fire during render and
   * put the engine back on the render path the startup bundle just left.
   *
   * Expected behaviour: a caller that is waiting on the startup bundle says so
   * and gets defaults until it lands. Callers with no bundle at all, the
   * settings preview, keep the fallback.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    // Read through the import so it reaches the engine variant this block selected.
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineUseSummaryCardDataWaitsForStartup as unknown as ReturnType<typeof getEngine>
    );
  });

  describe('useSummaryCardData', () => {
    it('makes no engine call while it waits for the startup bundle', async () => {
      const { result } = await renderHook(() =>
        useSummaryCardData(undefined, { awaitPrecomputed: true })
      );

      expect(engineUseSummaryCardDataWaitsForStartup.getSummaryCardData).not.toHaveBeenCalled();
      expect(result.current.supportingMetrics).toBeDefined();
    });

    it('uses the startup bundle once it lands, without its own read', async () => {
      const { result } = await renderHook(() =>
        useSummaryCardData(CARD, { awaitPrecomputed: true })
      );

      expect(engineUseSummaryCardDataWaitsForStartup.getSummaryCardData).not.toHaveBeenCalled();
      expect(result.current.heroValue).toBeDefined();
    });

    it('still reads the engine for a caller with no bundle to wait for', async () => {
      await renderHook(() => useSummaryCardData());

      expect(engineUseSummaryCardDataWaitsForStartup.getSummaryCardData).toHaveBeenCalled();
    });
  });
  vaultDescribe('supportingMetricChoices', () => {
    const card = (heroMetric: 'fitness' | 'form' | 'hrv', supportingMetrics: MetricId[]) => ({
      heroMetric,
      supportingMetrics,
    });
    const byId = (choices: ReturnType<typeof supportingMetricChoices>) =>
      Object.fromEntries(choices.map((c) => [c.id, c]));

    it('never offers the hero', () => {
      const ids = supportingMetricChoices(card('form', []), 4).map((c) => c.id);
      expect(ids).not.toContain('form');
      expect(ids).toHaveLength(AVAILABLE_METRICS.length - 1);
    });

    it('disables every unselected chip once the cap is chosen, and no selected one', () => {
      const chosen: MetricId[] = ['ftp', 'weekHours', 'weight', 'rhr'];
      const choices = supportingMetricChoices(card('fitness', chosen), 4);
      for (const c of choices) {
        expect(c.selected).toBe(chosen.includes(c.id));
        expect(c.disabled).toBe(!c.selected);
      }
    });

    it('leaves every chip free below the cap, and a deselect frees a slot', () => {
      const full = card('fitness', ['ftp', 'weekHours', 'weight', 'rhr']);
      expect(byId(supportingMetricChoices(full, 4)).hrv.disabled).toBe(true);
      const freed = card('fitness', ['ftp', 'weekHours', 'weight']);
      const choices = supportingMetricChoices(freed, 4);
      expect(choices.some((c) => c.disabled)).toBe(false);
    });

    it('keeps the order of the metric list, not of the stored choice', () => {
      const ids = supportingMetricChoices(card('fitness', ['weight', 'hrv']), 4).map((c) => c.id);
      const expected = AVAILABLE_METRICS.map((m) => m.id).filter((id) => id !== 'fitness');
      expect(ids).toEqual(expected);
    });

    it('does not count a stored hero toward the cap', () => {
      const choices = supportingMetricChoices(
        card('hrv', ['hrv', 'ftp', 'weekHours', 'weight']),
        4
      );
      expect(choices.some((c) => c.disabled)).toBe(false);
      expect(choices.filter((c) => c.selected)).toHaveLength(3);
    });
  });
});
