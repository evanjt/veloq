import { renderHook, render, fireEvent, act } from '@testing-library/react-native';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import { loadStatGroups } from '@/features/activity/lib/loadStatDetails';
import { chartConfigsFor } from '@/features/activity/lib/chartConfig';
import { initialiseI18n, i18n, changeLanguage } from '@/i18n';
import {
  FfiCadenceUnit,
  ActivityRecord,
  ActivitySummary,
  FfiMaxHrSource,
  ActivityRecord as ActivityRecordActivityStatsUnitsAndMaxHR,
  ActivityRecord as ActivityRecordUseActivityStatsDecouplingOneAnswer,
} from 'veloqrs';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { formZoneLabel } from '@/features/fitness/lib/fitness';
import type { StatDetail } from '@/features/activity/components/stats/types';
import type { WellnessData } from '@/types';
import { formatPercent } from '@/shared/format';
import {
  formatDuration,
  formatSpeed,
  formatRelativeDate,
  formatEpochDayUtc,
  formatShortDate,
} from '@/shared/format/format';
import { FitnessTrendSections } from '@/features/fitness/components/sections/FitnessTrendSections';
import { useFitnessScreenData } from '@/features/fitness/hooks/useFitnessScreenData';
import { FitnessChart } from '@/features/fitness/components/FitnessChart';
import { TodayRows } from '@/features/routes/components/TodayRows';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { FitnessMilestoneContent } from '@/features/insights/components/content/FitnessMilestoneContent';
import { MethodologySection } from '@/features/insights/components/MethodologySection';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import type { Insight, InsightCategory, TFunc } from '@/features/insights/types';
import { formatLocalDate } from '@/shared/time/localDay';
import { useAuthStore } from '@/shared/app/AuthStore';
import { ABSENT } from '@/shared/format/absent';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ i18n: { language: 'en-AU' }, t: (key: string) => key }),
    }),
  ])
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => jest.requireActual('@/i18n'),
    () => ({
      ...jest.requireActual('@/i18n'),
      getCurrentLanguage: () => mockLocale,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockGetEngine(),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineUseActivityBoundsCache,
      getRouteDbPath: () => '/tmp/routes.db',
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineActivityBoundsCacheOneRead,
      getRouteDbPath: () => '/tmp/routes.db',
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => (mockEngineOpen ? mockEngineClearCacheDerived : null),
      getRouteDbPath: () => '/data/routes.db',
    }),
  ])
);

jest.mock('@/features/wellness', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/wellness', [
    () => jest.requireActual('@/features/wellness'),
    () => ({
      useWellness: () => ({ data: [], isLoading: false }),
      useWellnessCoverage: () => require('veloqrs').RangeCoverage.Loaded,
      timeRangeToDays: () => 30,
    }),
  ])
);

jest.mock('@/features/activity/hooks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity/hooks', [
    () => jest.requireActual('@/features/activity/hooks'),
    () => ({
      // A screen that reads the streams again would split these to 50%.
      useActivityStreams: () => ({ data: mockDescentStreams, isLoading: false }),
    }),
  ])
);

jest.mock('@/shared/native/useRangeCoverage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useRangeCoverage', [
    () => jest.requireActual('@/shared/native/useRangeCoverage'),
    () => ({
      useRangeCoverage: () => require('veloqrs').RangeCoverage.Loaded,
    }),
  ])
);

jest.mock('@/features/fitness/hooks/useZoneDistribution', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/fitness/hooks/useZoneDistribution',
    [
      () => jest.requireActual('@/features/fitness/hooks/useZoneDistribution'),
      () => ({
        useZoneDistribution: () => ({ data: undefined }),
      }),
    ]
  )
);

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => jest.requireActual('@/features/stats/hooks/usePaceCurve'),
    () => ({
      usePaceCurve: () => ({ data: undefined }),
    }),
  ])
);

jest.mock('@/features/stats/hooks/useSeasonBests', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/useSeasonBests',
    [
      () => jest.requireActual('@/features/stats/hooks/useSeasonBests'),
      () => ({
        useSeasonBests: () => ({ efforts: [], isLoading: false, headerSummary: undefined }),
      }),
    ]
  )
);

let mockOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockOrigin,
}));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/features/home/hooks/useTodayWorkout', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/hooks/useTodayWorkout',
    [
      () => jest.requireActual('@/features/home/hooks/useTodayWorkout'),
      () => ({
        useTodayWorkout: () => ({ todayWorkout: null, tomorrowWorkout: null, isLoading: false }),
      }),
    ]
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => jest.requireActual('expo-file-system/legacy'),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        copyAsync: jest.fn().mockResolvedValue(undefined),
        deleteAsync: jest.fn().mockResolvedValue(undefined),
        getInfoAsync: jest.fn().mockResolvedValue({ exists: true }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage/libraryWipe', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage/libraryWipe',
    [
      () => jest.requireActual('@/shared/storage/libraryWipe'),
      () => ({
        clearBoundsCache: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        isHeatmapEnabled: () => false,
      }),
    ],
    1
  )
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@tanstack/react-query',
    [
      () => jest.requireActual('@tanstack/react-query'),
      () => ({
        ...jest.requireActual('@tanstack/react-query'),
        useQueryClient: () => ({ refetchQueries: jest.fn(async () => {}) }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/SyncDateRangeStore',
    [
      () => jest.requireActual('@/shared/app/SyncDateRangeStore'),
      () => ({
        useSyncDateRange: (selector: (s: unknown) => unknown) =>
          selector({ expandRange: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useSyncStatus',
    [
      () => jest.requireActual('@/shared/native/useSyncStatus'),
      () => ({ useLastSyncSuccessAt: () => null }),
    ],
    1
  )
);

const run = activityRecord({
  id: 'cadence-run',
  sportType: 'Run',
  name: 'Run',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 3600,
});

function cadenceCard(activity: ActivityRecord, summary: ActivitySummary) {
  const { result } = renderHook(() => useActivityStats({ activity, isMetric: true, summary }));
  const card = result.current.stats.find((s) => s.title === 'Cadence');
  if (!card) throw new Error('no cadence card');
  return card;
}

const activity = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
});

/** The rows of a stat, flat or grouped, in the order they are drawn. */
const figureRows = (stat?: StatDetail) => [
  ...(stat?.details ?? []),
  ...(stat?.groups?.flatMap((group) => group.rows) ?? []),
];

const settings = { isMetric: true, maxHR: 185, maxHrSource: FfiMaxHrSource.SportSettings };

async function formStat(wellness?: WellnessData) {
  const { result } = await renderHook(() => useActivityStats({ activity, wellness, ...settings }));
  return result.current.stats.find((s) => s.title === 'metrics.trainingLoad');
}

const ride = activityRecord({
  id: 'ride-units',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 5400,
  avgHr: 152,
  maxHr: 181,
  avgPower: 245,
  maxPower: 812,
  eftp: 262,
  ftp: 280,
  trainingLoad: 96,
  intensity: 88,
  calories: 820,
});

const wellness = { id: '2026-09-05', ctl: 60, atl: 70, hrv: 48.4, sleepScore: 85 } as WellnessData;

function stats() {
  const { result } = renderHook(() =>
    useActivityStats({ activity: ride, wellness, isMetric: true, maxHR: 190 })
  );
  return result.current.stats;
}

function card(title: string) {
  const found = stats().find((s) => s.title === title);
  if (!found) throw new Error(`no ${title} card`);
  return found;
}

function row(title: string, label: string) {
  return figureRows(card(title)).find((d) => d.label === label)?.value;
}

const stub = activityRecord({
  id: 'stub',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
});

const served = activityRecord({
  id: 'served',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 5400,
  trainingLoad: 96,
  intensity: 88,
});

const hold = { source: 'GARMIN_CONNECT', externalId: '5550001' };

function statsActivityStatsHeldBack(activity: typeof stub, heldBack: typeof hold | null) {
  const { result } = renderHook(() => useActivityStats({ activity, isMetric: true, heldBack }));
  return result.current.stats;
}

function loadCard(found: ReturnType<typeof statsActivityStatsHeldBack>) {
  return found.find((s) => s.title === i18n.t('metrics.trainingLoad'));
}

let mockLocale = 'en-GB';

const rideActivityStatsPercentLocale = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  avgHr: 150,
  avgPower: 220,
  ftp: 250,
  intensity: 85,
  trainingLoad: 90,
});

async function statsOf(
  maxHR?: number,
  newGround?: { fraction: number; tiles: number; newTiles: number }
) {
  const { result } = await renderHook(() =>
    useActivityStats({
      activity: rideActivityStatsPercentLocale,
      isMetric: true,
      maxHR,
      maxHrSource: FfiMaxHrSource.SportSettings,
      newGround,
    })
  );
  return result.current.stats;
}

type Stats = Awaited<ReturnType<typeof statsOf>>;

function rowValue(stats: Stats, label: string) {
  return stats.flatMap((card) => figureRows(card)).find((row) => row.label === label)?.value;
}

const rideActivityStatsStoredSummary = activityRecord({
  id: 'ride-summary',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 3600,
});

const rideSummary: ActivitySummary = {
  movingTime: 3600,
  elapsedTime: 3720,
  averageSpeed: 8.2,
  shownAverageSpeed: 8.2,
  maxSpeed: 15.4,
  averageCadence: 88.5,
  cadenceUnit: FfiCadenceUnit.Rpm,
};

function statsActivityStatsStoredSummary(
  activity: ActivityRecord,
  summary: ActivitySummary | undefined,
  isMetric = true
) {
  const { result } = renderHook(() => useActivityStats({ activity, isMetric, summary }));
  return result.current.stats;
}

function cardActivityStatsStoredSummary(
  list: ReturnType<typeof statsActivityStatsStoredSummary>,
  title: string
) {
  const found = list.find((s) => s.title === title);
  if (!found) throw new Error(`no ${title} card in ${list.map((s) => s.title).join(', ')}`);
  return found;
}

function rowActivityStatsStoredSummary(
  list: ReturnType<typeof statsActivityStatsStoredSummary>,
  title: string,
  label: string
) {
  return figureRows(cardActivityStatsStoredSummary(list, title)).find((d) => d.label === label)
    ?.value;
}

const rideActivityStatsUnitsAndMaxHR = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  weatherTemp: 30,
  feelsLike: 34,
  windSpeed: 5,
  hasWeather: true,
});

async function stat(
  activity: ActivityRecordActivityStatsUnitsAndMaxHR,
  title: string,
  options: { isMetric?: boolean; maxHR?: number; maxHrSource?: FfiMaxHrSource }
) {
  const isMetric = options.isMetric ?? true;
  const { maxHR } = options;
  const maxHrSource = options.maxHrSource ?? FfiMaxHrSource.SportSettings;
  const { result } = await renderHook(() =>
    useActivityStats({ activity, isMetric, maxHR, maxHrSource })
  );
  return result.current.stats.find((s) => s.title === title);
}

function rowActivityStatsUnitsAndMaxHR(card: Awaited<ReturnType<typeof stat>>, label: string) {
  return figureRows(card).find((d) => d.label === label)?.value;
}

const HALF = 60;

const RIDE_NAME = 'Col loop';

const RIDE_START = '2026-09-05T08:00:00';

const descentRide = activityRecord({
  id: 'i-descent',
  sportType: 'Ride',
  name: RIDE_NAME,
  startDateLocal: RIDE_START,
  movingTime: 2 * 60 * 60,
  avgPower: 180,
  avgHr: 140,
  decoupling: 3.4,
});

const mockDescentStreams = {
  watts: [...Array(HALF).fill(200), ...Array(HALF / 2).fill(200), ...Array(HALF / 2).fill(0)],
  heartrate: Array(HALF * 2).fill(140),
};

let mockSources: { days: number; source?: unknown }[] = [];

const mockEngine = {
  subscribe: () => () => undefined,
  getDailyActivityLoads: () => [],
  getFitnessScreenData: jest.fn(() => ({
    ftpTrend: { sampleCount: 0, history: [], changes: [] },
    ftpTrendCoverage: require('veloqrs').RangeCoverage.Loaded,
    thresholdPaces: [],
    runPaceTrend: { sampleCount: 0, history: [] },
    swimPaceTrend: { sampleCount: 0, history: [] },
    sportMix: { rides: 1, runs: 0, swims: 0 },
    fitnessDays: 42,
    fatigueDays: 7,
    decouplingSources: mockSources,
    loadDots: [],
    ...require('@/__tests__/__shared__/fitnessScreenRead').noCalendarParts(),
  })),
};

function FitnessDecouplingCard() {
  const data = useFitnessScreenData({ timeRange: '1m', sportMode: 'Cycling', place: 'trends' });
  return (
    <FitnessTrendSections
      sportMode="Cycling"
      timeRange="1m"
      powerZones={undefined}
      hrZones={undefined}
      periodCoverage={data.periodCoverage}
      eftpTrend={undefined}
      eftpCoverage={data.eftpCoverage}
      thresholdPace={undefined}
      runLthr={undefined}
      decouplingSource={data.decouplingSource}
    />
  );
}

async function activityDecouplingRow(activity: ActivityRecordUseActivityStatsDecouplingOneAnswer) {
  const { result } = await renderHook(() => useActivityStats({ activity, isMetric: true }));
  const power = result.current.stats.find((s) => s.title === 'activity.power');
  return power?.details?.find((d) => d.label === 'activity.stats.decoupling')?.value;
}

const descentSource = {
  activityId: descentRide.id,
  name: RIDE_NAME,
  startDateLocal: RIDE_START,
  decoupling: 3.4,
};

function fitnessTabReadout(day: WellnessData) {
  return render(<FitnessChart data={[day]} />);
}

async function activityFormCard(day: WellnessData) {
  const { result } = await renderHook(() =>
    useActivityStats({ activity, wellness: day, isMetric: true })
  );
  return result.current.stats.find((s) => s.title === 'metrics.trainingLoad');
}

async function todayBannerForm(text: string) {
  const tree = await render(<TodayRows form={{ zone: 'fresh', text, asPercent: false }} />);
  const escaped = text.replace(/[+]/g, '\\+');
  return tree.queryByText(new RegExp(`activity\\.stats\\.formTSB ${escaped}( \u00B7 |$)`));
}

const t = i18n.t.bind(i18n) as unknown as TFunc;

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return (children ?? []).flatMap(textOf);
}

const rideUseActivityStats = activityRecord({
  id: 'g1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  movingTime: 5400,
  trainingLoad: 96,
  avgHr: 140,
});

function statsUseActivityStats(
  activity = rideUseActivityStats,
  origins?: { figuresComputedHere: boolean; serverFigures: boolean }
) {
  const { result } = renderHook(() => useActivityStats({ activity, isMetric: true, origins }));
  return result.current.stats;
}

const needs = () => i18n.t('activity.stats.needsIntervals');

const mockGetEngine = jest.fn();

const mockEngineUseActivityBoundsCache = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn(() => () => {}),
  destroyEngine: jest.fn(),
  initWithPath: jest.fn(() => true),
  enableHeatmapTiles: jest.fn(),
  runClearDerived: jest.fn(() =>
    Promise.resolve({ sectionsRemoved: 0, activitiesRemoved: 0, activitiesKept: 0 })
  ),
  forceRedetectSections: jest.fn(() => true),
  writeClearSnapshot: jest.fn(() => Promise.resolve()),
};

const mockEngineActivityBoundsCacheOneRead = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn((_event: string, _callback: () => void) => () => {}),
  initWithPath: jest.fn(() => true),
};

const mockEngineClearCacheDerived = {
  getStats: jest.fn(() => ({ activityCount: 0, oldestDate: null, newestDate: null })),
  getActivityCount: jest.fn(() => 0),
  subscribe: jest.fn(() => () => {}),
  destroyEngine: jest.fn(),
  initWithPath: jest.fn(() => true),
  enableHeatmapTiles: jest.fn(),
  runClearDerived: jest.fn(() =>
    Promise.resolve({ sectionsRemoved: 12, activitiesRemoved: 300, activitiesKept: 4 })
  ),
  forceRedetectSections: jest.fn(() => true),
  writeClearSnapshot: jest.fn(() => Promise.resolve()),
};

let mockEngineOpen = true;

afterAll(settleVariants);

describe('useActivityStats', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/i18n', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/stats/hooks/useSeasonBests', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/shared/storage/libraryWipe', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
  });

  describe('useActivityStats', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/i18n', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/wellness', 0);
      useVariant('@/features/activity/hooks', 0);
      useVariant('@/shared/native/useRangeCoverage', 0);
      useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
      useVariant('@/features/stats/hooks/usePaceCurve', 0);
      useVariant('@/features/stats/hooks/useSeasonBests', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/home/hooks/useTodayWorkout', 0);
    });

    describe('cadenceUnit', () => {
      beforeAll(() => {
        useVariant('react-i18next', 0);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Expected behaviour: the cadence chip and the cadence stat card both label
       * the number in the unit the engine gives it in, so a run the engine already
       * gave in steps a minute reads spm on both, and a sport the engine keeps in
       * revolutions reads rpm on both, whatever the sport's name.
       */

      describe('the cadence unit', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        vaultIt('labels the chip in the unit the engine gave the series in', () => {
          expect(chartConfigsFor('Run', FfiCadenceUnit.StepsPerMinute).cadence.unit).toBe('spm');
          expect(chartConfigsFor('Walk', FfiCadenceUnit.StepsPerMinute).cadence.unit).toBe('spm');
          expect(chartConfigsFor('Ride', FfiCadenceUnit.Rpm).cadence.unit).toBe('rpm');
          expect(chartConfigsFor('Swim', FfiCadenceUnit.StrokesPerMinute).cadence.unit).toBe('spm');
        });

        vaultIt('gives the chip no unit before the engine has named one', () => {
          expect(chartConfigsFor('Run').cadence.unit).toBeUndefined();
        });

        vaultIt('keeps the swim pace and stop speed when the cadence unit changes', () => {
          const swim = chartConfigsFor('Swim', FfiCadenceUnit.StrokesPerMinute);
          expect(swim.pace).toEqual(chartConfigsFor('Swim').pace);
          expect(chartConfigsFor('Run', FfiCadenceUnit.StepsPerMinute)).toBe(
            chartConfigsFor('Run', FfiCadenceUnit.StepsPerMinute)
          );
        });

        it('shows a run the steps the engine gave, in spm', () => {
          const card = cadenceCard(run, {
            averageCadence: 132,
            cadenceUnit: FfiCadenceUnit.StepsPerMinute,
          });
          expect(card).toMatchObject({ value: '132', unit: 'spm' });
          expect(card.details?.[0].value).toBe('132 spm');
        });

        it('reads the unit off the engine, not the sport name', () => {
          const unnamed = activityRecord({ ...run, sportType: 'Other' });
          expect(
            cadenceCard(unnamed, { averageCadence: 60, cadenceUnit: FfiCadenceUnit.Rpm })
          ).toMatchObject({ value: '60', unit: 'rpm' });
        });
      });
    });

    describe('activityFormBand', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Scenario: one athlete, one day, one TSB, shown on the fitness tab and on the
       * activity card.
       * Expected behaviour: the Load tile lists the text and zone the engine states
       * for the day once, names the zone in words rather than tinting itself, and
       * lists no form for a day with none stated. No wellness, no form rows, and no
       * separate form tile in any case.
       */

      // The athlete's own max, the source a percent of max was once graded against.

      describe('the activity card form band', () => {
        const stated = (over: Partial<WellnessData>) =>
          ({
            id: '2026-09-05',
            ctl: 50,
            atl: 45,
            fitnessText: '50',
            fatigueText: '45',
            ...over,
          }) as WellnessData;

        const rows = (stat?: StatDetail) =>
          Object.fromEntries(figureRows(stat).map((d) => [d.label, d.value]));

        describe('loadStatGroups', () => {
          const t = ((key: string) => key) as never;
          const impact = { fitness: 2, fatigue: 11.3, form: -9.3 } as never;
          const full = stated({
            formText: '+1',
            formZone: 'fresh',
            hrv: 62,
            sleepScore: 81,
          });

          vaultIt(
            'draws the day, the activity and the wellness as three groups in that order',
            () => {
              const groups = loadStatGroups(
                { wellness: full, fitnessImpact: impact, trimp: 90 },
                t
              );
              expect(groups.map((g) => g.title)).toEqual([
                'activity.stats.groupThatDay',
                'activity.stats.groupThisActivity',
                'activity.stats.groupWellness',
              ]);
              const activityRows = groups[1]!.rows.map((r) => r.label);
              expect(activityRows).toEqual([
                'activity.stats.trimp',
                'activity.stats.fitnessCTL',
                'activity.stats.fatigueATL',
                'activity.stats.formTSB',
              ]);
            }
          );

          vaultIt('states the impact as one signed figure per row, with no letters', () => {
            const groups = loadStatGroups({ wellness: full, fitnessImpact: impact }, t);
            const values = groups[1]!.rows.map((r) => r.value);
            expect(values).toEqual(['+2.0', '+11.3', '-9.3']);
          });

          vaultIt('repeats no label across the groups', () => {
            const labels = loadStatGroups({ wellness: full, fitnessImpact: impact, trimp: 90 }, t)
              .flatMap((g) => g.rows)
              .map((r) => r.label);
            expect(new Set(labels).size).toBe(labels.length);
          });

          vaultIt('returns only the activity group with no wellness', () => {
            const groups = loadStatGroups({ wellness: null, fitnessImpact: impact, trimp: 90 }, t);
            expect(groups.map((g) => g.title)).toEqual(['activity.stats.groupThisActivity']);
          });

          vaultIt('drops a group with no rows', () => {
            expect(loadStatGroups({ wellness: null }, t)).toEqual([]);
          });
        });

        it('lists the form once, with its zone, in the unit the athlete reads it in', async () => {
          const stat = await formStat(
            stated({ form: 11, formZone: 'fresh', formText: '+22%', tsbText: '+11' })
          );
          expect(rows(stat)['activity.stats.yourForm']).toBe(`+22%, ${formZoneLabel('fresh')}`);
          expect(rows(stat)['activity.stats.formTSB']).toBeUndefined();
          expect(stat?.stream).toBeUndefined();
        });

        it('lists the absolute TSB alone on a day the form cannot be read in the athlete unit', async () => {
          const stat = await formStat(stated({ tsbText: '+11' }));
          expect(rows(stat)['activity.stats.yourForm']).toBe('+11');
          expect(rows(stat)['activity.stats.formTSB']).toBeUndefined();
        });

        it('has no separate form tile and lists each fitness figure once', async () => {
          const { result } = await renderHook(() =>
            useActivityStats({
              activity: { ...activity, trainingLoad: 80 },
              wellness: stated({ formText: '+1', tsbText: '+1' }),
              fitnessImpact: { fitness: 1, fatigue: 2, form: -1 } as never,
              ...settings,
            })
          );
          const titles = result.current.stats.map((s) => s.title);
          expect(titles).not.toContain('activity.stats.yourForm');
          expect(titles).not.toContain('activity.stats.fitnessImpact');
          const load = result.current.stats.find((s) => s.title === 'metrics.trainingLoad');
          const labels = figureRows(load).map((d) => d.label);
          for (const label of [
            'activity.stats.fitnessThatDay',
            'activity.stats.fatigueThatDay',
            'activity.stats.yourForm',
            'activity.stats.fitnessCTL',
          ]) {
            expect(labels.filter((l) => l === label)).toHaveLength(1);
          }
          expect(labels.filter((l) => l === 'activity.stats.formTSB')).toHaveLength(1);
        });

        it('draws no value and no zone on a day the engine states no form for', async () => {
          const stat = await formStat(stated({}));
          expect(stat).toBeDefined();
          expect(stat?.value).toBe('');
          expect(rows(stat)['activity.stats.yourForm']).toBeUndefined();
        });

        it('names the zone in words, as a row of the Load tile', async () => {
          for (const zone of ['highRisk', 'optimal', 'greyZone', 'fresh', 'transition'] as const) {
            const stat = await formStat(stated({ formZone: zone, formText: '0' }));
            expect(rows(stat)['activity.stats.yourForm']).toBe(`0, ${formZoneLabel(zone)}`);
          }
        });

        it('shows no form rows without wellness', async () => {
          expect(await formStat(undefined)).toBeUndefined();
          expect(await formStat({ ctl: 50 } as WellnessData)).toBeUndefined();
        });
      });

      /**
       * Expected behaviour: the training load, heart rate and conditions cards show
       * the number and nothing the app judges about it. None tints itself by its
       * value, heart rate is keyed to its stream alone, and the load card states the
       * intensity factor without a band word.
       */

      describe('a card grades nothing the data source does not', () => {
        async function stats(fields: Parameters<typeof activityRecord>[0]) {
          const { result } = await renderHook(() =>
            useActivityStats({ activity: activityRecord({ ...activity, ...fields }), ...settings })
          );
          return result.current.stats;
        }
        const titled = async (title: string, fields: Parameters<typeof activityRecord>[0]) =>
          (await stats(fields)).find((s) => s.title === title);
        // Everything a card could tint itself with: its stream key and any colour value.
        const marks = (stat: StatDetail | undefined) => [
          stat?.stream,
          ...Object.values(stat ?? {}).filter((v) => typeof v === 'string' && v.startsWith('#')),
        ];

        it('omits intensity when a stored activity has load but no intensity', async () => {
          const stat = await titled('metrics.trainingLoad', { trainingLoad: 60 });

          expect(stat?.value).toBe('60');
          expect(stat?.context).toBeUndefined();
          expect(
            stat?.details?.find((detail) => detail.label === 'activity.stats.intensityFactor')
          ).toBeUndefined();
        });

        vaultIt('tints training load at no intensity', async () => {
          for (const intensity of [undefined, 0, 60, 78, 92, 100, 105, 140]) {
            const stat = await titled('metrics.trainingLoad', {
              trainingLoad: 60,
              intensity,
            });
            expect(stat).toBeDefined();
            expect(marks(stat)).toEqual([undefined]);
          }
        });

        vaultIt.each([0, 60, 70, 78, 85, 92, 100, 105])(
          'states an IF of %d with no band word',
          async (intensity) => {
            const stat = await titled('metrics.trainingLoad', {
              trainingLoad: 60,
              intensity,
            });
            expect(stat?.context).toBe(
              `activity.stats.intensityContext:${JSON.stringify({ percent: `${intensity}%` })}`
            );
          }
        );

        vaultIt('keys heart rate to its stream alone at every share of max', async () => {
          for (const share of [0.5, 0.6, 0.8, 0.81, 0.9, 0.95, 1.05]) {
            const stat = await titled('activity.heartRate', {
              avgHr: Math.round(settings.maxHR * share),
            });
            expect(marks(stat)).toEqual(['heartrate']);
          }
        });

        vaultIt('tints conditions at no temperature', async () => {
          for (const temp of [-10, 0, 9, 10, 20, 28, 29, 40]) {
            const stat = await titled('activity.stats.conditions', { sensorTemp: temp });
            expect(stat).toBeDefined();
            expect(marks(stat)).toEqual([undefined]);
          }
        });
      });
    });

    describe('activityStatsCarryUnits', () => {
      beforeAll(() => {
        useVariant('react-i18next', 0);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Scenario: a ride with an average heart rate of 152, 245 W and 820 kcal. The
       * tiles read '152', '245' and '820' with no unit, so 820 could be kJ or kcal,
       * the power card wrote '245W' while the lap list wrote '245 W', and the heart
       * rate card named its maximum 'Peak' where the power card said 'Max'.
       *
       * Expected behaviour: every tile carries its unit, every value in a card is
       * spaced from its symbol, and the maximum has one name.
       */

      describe('the activity stat tiles', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        it('give heart rate, energy and power a unit beside the value', () => {
          expect(card('Heart rate')).toMatchObject({ value: '152', unit: 'bpm' });
          expect(card('Energy')).toMatchObject({ value: '820', unit: 'kcal' });
          expect(card('Power')).toMatchObject({ value: '245', unit: 'W' });
        });

        vaultIt('never write a power value against its symbol', () => {
          const texts = stats().flatMap((s) => [
            s.value,
            s.context ?? '',
            ...figureRows(s).map((d) => d.value),
          ]);
          expect(texts.filter((text) => /\dW\b/.test(text))).toEqual([]);
          expect(card('Power').context).toBe('Max 812 W');
          expect(row('Power', 'Average')).toBe('245 W');
          expect(row('Power', 'Max')).toBe('812 W');
        });

        it('states the eFTP step the push states in the context line, not the activity estimate', () => {
          const { result } = renderHook(() =>
            useActivityStats({
              activity: activityRecord({ ...ride, eftp: 231 }),
              isMetric: true,
              maxHR: 190,
              fitnessStep: { before: 256, after: 262, unit: 'W' },
            })
          );
          const power = result.current.stats.find((s) => s.title === 'Power');
          expect(power?.context).toBe('eFTP 262 W (+6 W)');
        });

        it('states a fall in the eFTP step with its sign', () => {
          const { result } = renderHook(() =>
            useActivityStats({
              activity: activityRecord(ride),
              isMetric: true,
              maxHR: 190,
              fitnessStep: { before: 268, after: 262, unit: 'W' },
            })
          );
          const power = result.current.stats.find((s) => s.title === 'Power');
          expect(power?.context).toBe('eFTP 262 W (-6 W)');
        });

        it('reads the maximum power in the context line when there is no estimate', () => {
          const { result } = renderHook(() =>
            useActivityStats({
              activity: activityRecord({ ...ride, eftp: undefined }),
              isMetric: true,
              maxHR: 190,
            })
          );
          const power = result.current.stats.find((s) => s.title === 'Power');
          expect(power?.context).toBe('Max 812 W');
        });

        vaultIt('names the maximum heart rate Max, as the power card does', () => {
          expect(row('Heart rate', 'Max')).toBe('181 bpm');
          expect(i18n.exists('activity.stats.peak')).toBe(false);
        });

        vaultIt('print HRV in ms through the one formatter on both cards', () => {
          expect(row('Heart rate', 'HRV that day')).toBe('48 ms');
          expect(row('Training load', 'HRV')).toBe('48 ms');
        });

        it('print energy in kcal and its rate per hour', () => {
          expect(card('Energy').context).toBe('547 kcal/h');
          expect(row('Energy', 'Calories burned')).toBe('820 kcal');
        });

        vaultIt('name the intensity factor through the locale', () => {
          expect(card('Training load').context).toBe('IF 88%');
        });

        vaultIt('print the sleep score as a score, as Health does', () => {
          expect(row('Training load', 'Sleep score')).toBe('85');
        });
      });
    });

    describe('activityStatsHeldBack', () => {
      beforeAll(() => {
        useVariant('react-i18next', 0);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Scenario: intervals.icu holds a ride but does not serve it, so its training
       * load and intensity factor arrive empty. The stats must not print a zero, and
       * must not say "not shared" a second time on a tile of its own.
       *
       * Expected behaviour: a held-back ride draws no training load tile. Its day's
       * form and wellness figures still head a tile of their own. A ride intervals.icu
       * serves keeps its figures, and a served ride with no load draws no load card.
       */

      describe('the stats of a ride intervals.icu holds', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        it('draws no training load tile, so the not-shared line is not repeated', () => {
          const found = statsActivityStatsHeldBack(stub, hold);

          expect(loadCard(found)).toBeUndefined();
          expect(JSON.stringify(found)).not.toContain(i18n.t('activity.heldBack.title'));
        });

        it('heads its own tile with the day form when the ride holds no load', () => {
          const { result } = renderHook(() =>
            useActivityStats({
              activity: stub,
              isMetric: true,
              heldBack: hold,
              wellness: {
                ctl: 50,
                atl: 60,
                fitnessText: '50',
                tsbText: '-10',
                formText: 'Tired',
              } as WellnessData,
            })
          );
          const form = result.current.stats.find((s) => s.title === i18n.t('metrics.trainingLoad'));

          expect(form?.value).toBe('Tired');
          expect(figureRows(form)).toContainEqual({
            label: i18n.t('activity.stats.fitnessThatDay'),
            value: '50',
          });
        });

        it('keeps the figures of a ride intervals.icu serves', () => {
          const card = loadCard(statsActivityStatsHeldBack(served, null));

          expect(card?.value).toBe('96');
          expect(card?.context).toBe(
            i18n.t('activity.stats.intensityContext', { percent: formatPercent(88, 0) })
          );
          expect(figureRows(card).map((d) => d.value)).not.toContain(formatPercent(88));
          expect(JSON.stringify(statsActivityStatsHeldBack(served, null))).not.toContain(
            i18n.t('activity.heldBack.title')
          );
        });

        it('draws no load card for a served ride with no load, as before', () => {
          expect(loadCard(statsActivityStatsHeldBack(stub, null))).toBeUndefined();
        });
      });
    });

    describe('activityStatsPercentLocale', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
        useVariant('@/i18n', 1);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Scenario: an athlete whose app language is German opens a ride whose stat cards print
       * percentages of max heart rate, of FTP, of the training load's intensity and of new ground.
       *
       * Expected behaviour: each percentage is written by the locale percent formatter, so it carries
       * the locale's spacing like the other figures on the card, and no card joins a literal percent
       * sign to a number.
       */

      afterEach(() => {
        mockLocale = 'en-GB';
      });

      describe('the percentages on the stat cards under de-DE', () => {
        beforeEach(() => {
          mockLocale = 'de-DE';
        });

        vaultIt(
          'writes the heart rate percentage of max through the locale formatter',
          async () => {
            const stats = await statsOf(175);
            expect(rowValue(stats, 'activity.stats.percentOfMaxHRLabel')).toBe(formatPercent(86));
          }
        );

        vaultIt('writes the percentage of FTP through the locale formatter', async () => {
          const stats = await statsOf();
          expect(rowValue(stats, 'activity.stats.percentOfFTP')).toBe(formatPercent(88));
        });

        vaultIt('writes the intensity factor through the locale formatter', async () => {
          const stats = await statsOf();
          const load = stats.find((stat) => stat.title === 'metrics.trainingLoad');
          expect(load?.context).toContain(formatPercent(85, 0));
          expect(stats.flatMap((card) => figureRows(card)).map((row) => row.value)).not.toContain(
            formatPercent(85)
          );
        });

        it('floors the new ground share through the locale formatter', async () => {
          const stats = await statsOf(undefined, { fraction: 0.876, tiles: 8, newTiles: 7 });
          const card = stats.find((stat) => stat.title === 'activity.stats.newGround');
          expect(card?.value).toBe(formatPercent(87));
        });

        vaultIt(
          'hands the max heart rate context a formatted percentage and the template adds no sign',
          async () => {
            const stats = await statsOf(175);
            const heartRate = stats.find((stat) => stat.title === 'activity.heartRate');
            expect(heartRate?.context).toBe(
              `activity.stats.percentOfMaxHR:${JSON.stringify({ percent: formatPercent(86, 0) })}`
            );
          }
        );
      });
    });

    describe('activityStatsStoredSummary', () => {
      beforeAll(() => {
        useVariant('react-i18next', 0);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Expected behaviour: the stat cards show the summary the engine read from the
       * stored activity, average and max speed or pace, moving and elapsed time and
       * cadence, whether or not the activity's streams were ever fetched. A pace is
       * the engine's text, and the average shown is the one the engine chose.
       */

      describe('the stored summary on the activity stat cards', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        it('shows a ride with no streams its average and max speed', () => {
          const list = statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, rideSummary);
          expect(cardActivityStatsStoredSummary(list, 'Speed').value).toBe(formatSpeed(8.2, true));
          expect(cardActivityStatsStoredSummary(list, 'Speed').context).toBe(
            `Max ${formatSpeed(15.4, true)}`
          );
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Average')).toBe(
            formatSpeed(8.2, true)
          );
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Max')).toBe(formatSpeed(15.4, true));
        });

        it('shows the average the engine chose, not the stored one', () => {
          const list = statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, {
            ...rideSummary,
            shownAverageSpeed: 10000 / 3600,
          });
          expect(cardActivityStatsStoredSummary(list, 'Speed').value).toBe(
            formatSpeed(10000 / 3600, true)
          );
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Average')).toBe(
            formatSpeed(10000 / 3600, true)
          );
        });

        vaultIt('reads speed in the athlete units', () => {
          const list = statsActivityStatsStoredSummary(
            rideActivityStatsStoredSummary,
            rideSummary,
            false
          );
          expect(cardActivityStatsStoredSummary(list, 'Speed').value).toBe(formatSpeed(8.2, false));
        });

        it('gives moving and elapsed time apart', () => {
          const list = statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, rideSummary);
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Moving time')).toBe(
            formatDuration(3600)
          );
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Elapsed time')).toBe(
            formatDuration(3720)
          );
        });

        it('shows a run the pace text the engine wrote, not a pace worked out from its speed', () => {
          const run = activityRecord({ ...rideActivityStatsStoredSummary, sportType: 'Run' });
          const summary: ActivitySummary = {
            ...rideSummary,
            averageSpeed: 3,
            shownAverageSpeed: 3,
            shownAveragePaceMetricText: '5:34',
            shownAveragePaceImperialText: '8:57',
            maxSpeed: 4,
            maxPaceMetricText: '4:11',
            maxPaceImperialText: '6:43',
            averageCadence: 172,
          };
          const list = statsActivityStatsStoredSummary(run, summary);
          expect(list.find((s) => s.title === 'Speed')).toBeUndefined();
          expect(cardActivityStatsStoredSummary(list, 'Pace').value).toBe('5:34 /km');
          expect(cardActivityStatsStoredSummary(list, 'Pace').context).toBe('Max 4:11 /km');
          expect(rowActivityStatsStoredSummary(list, 'Pace', 'Max')).toBe('4:11 /km');
          expect(
            cardActivityStatsStoredSummary(
              statsActivityStatsStoredSummary(run, summary, false),
              'Pace'
            ).value
          ).toBe('8:57 /mi');
          expect(
            rowActivityStatsStoredSummary(
              statsActivityStatsStoredSummary(run, summary, false),
              'Pace',
              'Max'
            )
          ).toBe('6:43 /mi');
        });

        it('shows cadence in the unit of the sport', () => {
          expect(
            cardActivityStatsStoredSummary(
              statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, rideSummary),
              'Cadence'
            )
          ).toMatchObject({ value: '89', unit: 'rpm' });
          const run = activityRecord({ ...rideActivityStatsStoredSummary, sportType: 'Run' });
          const runSummary = {
            ...rideSummary,
            averageCadence: 172,
            cadenceUnit: FfiCadenceUnit.StepsPerMinute,
          };
          expect(
            cardActivityStatsStoredSummary(
              statsActivityStatsStoredSummary(run, runSummary),
              'Cadence'
            )
          ).toMatchObject({
            value: '172',
            unit: 'spm',
          });
        });

        it('leaves out what the activity did not measure', () => {
          const list = statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, {
            movingTime: 1800,
            cadenceUnit: FfiCadenceUnit.Rpm,
          });
          expect(list.find((s) => s.title === 'Speed')).toBeUndefined();
          expect(list.find((s) => s.title === 'Cadence')).toBeUndefined();
        });

        it('shows a speed card with no max when only the average was stored', () => {
          const list = statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, {
            averageSpeed: 8.2,
            shownAverageSpeed: 8.2,
            cadenceUnit: FfiCadenceUnit.Rpm,
          });
          expect(cardActivityStatsStoredSummary(list, 'Speed').context).toBeUndefined();
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Max')).toBeUndefined();
          expect(rowActivityStatsStoredSummary(list, 'Speed', 'Elapsed time')).toBeUndefined();
        });

        it('shows nothing from the summary before the detail read lands', () => {
          const list = statsActivityStatsStoredSummary(rideActivityStatsStoredSummary, undefined);
          expect(list.find((s) => s.title === 'Speed')).toBeUndefined();
          expect(list.find((s) => s.title === 'Cadence')).toBeUndefined();
        });
      });
    });

    describe('activityStatsUnitsAndMaxHR', () => {
      beforeAll(() => {
        useVariant('react-i18next', 1);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 0);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Scenario: an imperial athlete rides at 30 °C, feeling like 34 °C, into a
       * 5 m/s wind, and an athlete whose activity carries no HR zones reads the heart
       * rate card beside the zones chart.
       * Expected behaviour: the Conditions card speaks the athlete's units as the feed
       * card does, and the heart rate card divides by the same max HR the zones chart
       * is handed by the detail screen read, never a literal 200. Over the engine's
       * default it names the default and grades nothing.
       */

      // A max HR given without a source is the athlete's own sport setting.

      describe('the Conditions card', () => {
        it('reads Fahrenheit and mph for an imperial athlete', async () => {
          const card = await stat(rideActivityStatsUnitsAndMaxHR, 'activity.stats.conditions', {
            isMetric: false,
          });
          expect(card?.value).toBe('86°F');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.temperature')).toBe('86°F');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.feelsLikeLabel')).toBe('93°F');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.wind')).toBe('11.2 mph');
          expect(card?.context).toContain('activity.stats.feelsLike:{"temp":"93°F"}');
          expect(card?.context).toContain('activity.stats.windSpeed:{"speed":"11.2 mph"}');
        });

        it('reads Celsius and km/h for a metric athlete', async () => {
          const card = await stat(rideActivityStatsUnitsAndMaxHR, 'activity.stats.conditions', {
            isMetric: true,
          });
          expect(card?.value).toBe('30°C');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.temperature')).toBe('30°C');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.feelsLikeLabel')).toBe('34°C');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.wind')).toBe('18.0 km/h');
          expect(card?.context).toContain('activity.stats.feelsLike:{"temp":"34°C"}');
          expect(card?.context).toContain('activity.stats.windSpeed:{"speed":"18.0 km/h"}');
        });
      });

      describe('the Power card', () => {
        it('shows the stored average power', async () => {
          const activity = activityRecord({ ...rideActivityStatsUnitsAndMaxHR, avgPower: 205 });
          const card = await stat(activity, 'activity.power', {});

          expect(card?.value).toBe('205');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.average')).toBe('205 W');
        });
      });

      describe('one max HR for the stat card and the zones chart', () => {
        it('shows the list body peak heart rate', async () => {
          const activity = activityRecord({
            ...rideActivityStatsUnitsAndMaxHR,
            avgHr: 150,
            maxHr: 184,
          });
          const card = await stat(activity, 'activity.heartRate', { maxHR: 190 });
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.maxLabel')).toBe('184 bpm');
        });
        const hr = activityRecord({ ...rideActivityStatsUnitsAndMaxHR, avgHr: 150 });

        // The precedence behind the max HR is the engine's, pinned in the screen
        // read's own tests. The card divides by whatever the read resolved.
        it('divides by the max HR the detail screen read resolved', async () => {
          const card = await stat(hr, 'activity.heartRate', { maxHR: 185 });
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.percentOfMaxHRLabel')).toBe(
            '81%'
          );
        });

        it('divides by the default, not 200, with no settings at all, and names it', async () => {
          const card = await stat(hr, 'activity.heartRate', {
            maxHR: 190,
            maxHrSource: FfiMaxHrSource.Default,
          });
          expect(
            rowActivityStatsUnitsAndMaxHR(
              card,
              'activity.stats.percentOfDefaultMaxHRLabel:{"value":190}'
            )
          ).toBe('79%');
          expect(
            rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.percentOfMaxHRLabel')
          ).toBeUndefined();
        });

        it('carries no percent of max before the screen read answers', async () => {
          const card = await stat(hr, 'activity.heartRate', {});
          expect(card?.value).toBe('150');
          expect(card?.context).toBeUndefined();
          expect(card?.details?.some((d) => d.label.includes('percentOf'))).toBe(false);
        });

        it('divides by the resolved bound, not the default, for a zoned activity', async () => {
          const zoned = activityRecord({ ...hr });
          const card = await stat(zoned, 'activity.heartRate', {
            maxHR: 175,
            maxHrSource: FfiMaxHrSource.ActivityZones,
          });
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.percentOfMaxHRLabel')).toBe(
            '86%'
          );
        });
      });

      describe('the Power card', () => {
        it('shows the measured peak power field', async () => {
          const activity = activityRecord({
            ...rideActivityStatsUnitsAndMaxHR,
            avgPower: 210,
            maxPower: 1012,
          });
          const card = await stat(activity, 'activity.power', {});
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.maxLabel')).toBe('1012 W');
        });
      });

      describe('activity stat card marks', () => {
        vaultIt('keys heart rate and power to their streams at every value', async () => {
          for (const avgHr of [135, 153, 171]) {
            const activity = activityRecord({
              ...rideActivityStatsUnitsAndMaxHR,
              avgHr,
              avgPower: 220,
            });
            const { result } = await renderHook(() =>
              useActivityStats({
                activity,
                maxHR: 180,
                maxHrSource: FfiMaxHrSource.SportSettings,
                isMetric: true,
              })
            );
            const heartRate = result.current.stats.find(
              (item) => item.title === 'activity.heartRate'
            );
            const power = result.current.stats.find((item) => item.title === 'activity.power');

            expect(heartRate?.stream).toBe('heartrate');
            expect(power?.stream).toBe('power');
          }
        });
      });

      describe('the New ground card', () => {
        const withGround = async (fraction: number, tiles: number, newTiles: number) => {
          const { result } = await renderHook(() =>
            useActivityStats({
              activity: rideActivityStatsUnitsAndMaxHR,
              isMetric: true,
              newGround: { fraction, tiles, newTiles },
            })
          );
          return result.current.stats.find((s) => s.title === 'activity.stats.newGround');
        };

        it('reads the share of tiles and names what it counts', async () => {
          const card = await withGround(0.625, 8, 5);

          expect(card?.value).toBe('62%');
          expect(card?.context).toBe('activity.stats.newGroundContext');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.newGroundTiles')).toBe('8');
          expect(rowActivityStatsUnitsAndMaxHR(card, 'activity.stats.newGroundNewTiles')).toBe('5');
        });

        it('does not round a ride one tile short of entirely new up to 100%', async () => {
          expect((await withGround(249 / 250, 250, 249))?.value).toBe('99%');
          expect((await withGround(1, 250, 250))?.value).toBe('100%');
        });

        it('is left out when the engine has no coverage for the activity', async () => {
          expect(
            await stat(rideActivityStatsUnitsAndMaxHR, 'activity.stats.newGround', {})
          ).toBeUndefined();
        });
      });
    });

    describe('useActivityStats.decouplingOneAnswer', () => {
      beforeAll(() => {
        useVariant('react-i18next', 2);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 1);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 1);
        useVariant('@/features/wellness', 1);
        useVariant('@/features/activity/hooks', 1);
        useVariant('@/shared/native/useRangeCoverage', 1);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 1);
        useVariant('@/features/stats/hooks/usePaceCurve', 1);
        useVariant('@/features/stats/hooks/useSeasonBests', 1);
        useVariant('@/shared/app', 0);
        useVariant('@/features/home/hooks/useTodayWorkout', 0);
      });

      /**
       * Scenario: a long ride whose second half carries a long descent. intervals.icu
       * stores its decoupling as 3.4%, and its streams split at the sample midpoint
       * give a far larger figure because the coasting zeros pull the second half's
       * power down. The activity screen printed the stored value and the Fitness tab
       * printed the split, graded against a 5% target, with no ride named.
       *
       * Expected behaviour: both surfaces print the stored value, the Fitness card
       * names the ride and its date, and nothing grades the athlete.
       */

      // Steady first half, then half the second half coasting at zero watts.

      /** The ride the engine names for each span, as the fitness screen read answers it. */

      // The rides are on the device, so the census calls the period downloaded.

      beforeEach(() => {
        mockSources = [
          { days: 7 },
          { days: 30, source: descentSource },
          { days: 365, source: descentSource },
        ];
      });

      describe('aerobic decoupling', () => {
        it('prints the stored value on the activity screen', async () => {
          expect(await activityDecouplingRow(descentRide)).toBe('3.4%');
        });

        it('prints the stored value on the Fitness card, not a split of the streams', async () => {
          const tree = await render(<FitnessDecouplingCard />);

          expect(tree.getAllByText('3.4%').length).toBeGreaterThan(0);
          expect(tree.queryByText(/^(?!3\.4%)-?\d+\.\d%$/)).toBeNull();
        });

        it('names the ride and its date on the Fitness card', async () => {
          const tree = await render(<FitnessDecouplingCard />);

          expect(tree.getByText(new RegExp(RIDE_NAME))).toBeTruthy();
          expect(tree.getByText(new RegExp(formatRelativeDate(RIDE_START)))).toBeTruthy();
        });

        vaultIt('grades nothing: no verdict badge and no target line', async () => {
          const tree = await render(<FitnessDecouplingCard />);

          expect(tree.queryByText('stats.goodAerobicFitness')).toBeNull();
          expect(tree.queryByText('stats.needsImprovement')).toBeNull();
          expect(tree.queryByText('stats.targetLessThan5')).toBeNull();
        });

        vaultIt(
          'heads the Fitness card once with the title of the measurement inside it',
          async () => {
            const tree = await render(<FitnessDecouplingCard />);

            expect(tree.getAllByText('stats.aerobicDecoupling')).toHaveLength(1);
            expect(tree.queryByText('statsScreen.decoupling')).toBeNull();
          }
        );

        it('shows the empty state for a library whose rides carry no stored value', async () => {
          mockSources = [{ days: 7 }, { days: 30 }, { days: 365 }];
          const tree = await render(<FitnessDecouplingCard />);

          expect(tree.queryByText(/%$/)).toBeNull();
          expect(tree.getByText('stats.noDecouplingData')).toBeTruthy();
        });

        it('names the ride of the range in view, not one only a longer range holds', async () => {
          mockSources = [{ days: 7 }, { days: 30 }, { days: 365, source: descentSource }];
          const tree = await render(<FitnessDecouplingCard />);

          expect(tree.queryByText(new RegExp(RIDE_NAME))).toBeNull();
          expect(tree.getByText('stats.noDecouplingData')).toBeTruthy();
        });
      });

      describe('the stored decoupling on the activity screen', () => {
        it('prints a stored zero, which is a reading', async () => {
          expect(
            await activityDecouplingRow(activityRecord({ ...descentRide, decoupling: 0 }))
          ).toBe('0.0%');
        });

        it('prints no row for an activity the engine typed no value for', async () => {
          expect(
            await activityDecouplingRow(activityRecord({ ...descentRide, decoupling: undefined }))
          ).toBeUndefined();
        });
      });
    });

    describe('useActivityStats.formRoundingOneAnswer', () => {
      beforeAll(() => {
        useVariant('react-i18next', 3);
        useVariant('@/i18n', 0);
        useVariant('veloqrs', 2);
        useVariant('react-native-iap', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/features/wellness', 0);
        useVariant('@/features/activity/hooks', 0);
        useVariant('@/shared/native/useRangeCoverage', 0);
        useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
        useVariant('@/features/stats/hooks/usePaceCurve', 0);
        useVariant('@/features/stats/hooks/useSeasonBests', 0);
        useVariant('@/shared/app', 1);
        useVariant('@/features/home/hooks/useTodayWorkout', 1);
      });

      /**
       * Scenario: a wellness day whose loads sit either side of a half unit, so
       * rounding each load before subtracting and rounding the difference disagree.
       * The engine states the day's form once, from the rounded loads.
       *
       * Expected behaviour: the fitness tab, the activity Form card and the Today
       * banner each print the figure and zone the engine stated, and the Fitness and
       * Fatigue the engine printed beside it, so a card's Form adds up from them.
       */

      describe.each([
        [50.5, 40.4, 51, 40, '+11'],
        [45.4, 50.6, 45, 51, '-6'],
        [60.5, 60.4, 61, 60, '+1'],
        [60.4, 60.4, 60, 60, '0'],
      ])('ctl %d and atl %d', (ctl, atl, fitness, fatigue, shown) => {
        const day = {
          id: '2026-09-05',
          ctl,
          atl,
          form: Number(shown),
          formZone: 'greyZone',
          formText: shown,
          tsbText: shown,
          fitnessText: `${fitness}`,
          fatigueText: `${fatigue}`,
        } as WellnessData;

        it('the fitness tab shows the form the engine stated beside rounded loads', async () => {
          const tree = await fitnessTabReadout(day);
          expect(tree.getByTestId('fitness-form-value')).toHaveTextContent(shown, { exact: true });
          expect(tree.getByTestId('fitness-ctl-value')).toHaveTextContent(`${fitness}`, {
            exact: true,
          });
          expect(tree.getByTestId('fitness-atl-value')).toHaveTextContent(`${fatigue}`, {
            exact: true,
          });
        });

        it('the activity Form card agrees and lists the form once with its loads', async () => {
          const card = await activityFormCard(day);
          expect(card?.value).toBe(shown);
          const details = Object.fromEntries(figureRows(card).map((d) => [d.label, d.value]));
          expect(details['activity.stats.formTSB']).toBeUndefined();
          expect(details['activity.stats.yourForm']).toBe(`${shown}, ${formZoneLabel('greyZone')}`);
          expect(details['activity.stats.fitnessThatDay']).toBe(`${fitness}`);
          expect(details['activity.stats.fatigueThatDay']).toBe(`${fatigue}`);
        });

        it('the Today banner agrees', async () => {
          expect(await todayBannerForm(shown)).not.toBeNull();
        });
      });

      describe.each([
        ['fresh', '+5', 'Fresh'],
        ['greyZone', '-10', 'Grey zone'],
        ['optimal', '-30', 'Optimal'],
      ] as const)('the engine states %s', (zone, shown, zoneLabel) => {
        beforeAll(async () => {
          await initialiseI18n('en-AU');
        });

        it('the Today banner names that zone beside the form it prints', async () => {
          const tree = await render(<TodayRows form={{ zone, text: shown, asPercent: false }} />);
          const escaped = shown.replace(/[+]/g, '\\+');
          expect(
            tree.getByText(
              new RegExp(`^activity\\.stats\\.formTSB ${escaped} \u00B7 ${zoneLabel}$`)
            )
          ).toBeTruthy();
        });
      });
    });
  });

  vaultDescribe('useActivityStats', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@/i18n', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/wellness', 0);
      useVariant('@/features/activity/hooks', 0);
      useVariant('@/shared/native/useRangeCoverage', 0);
      useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
      useVariant('@/features/stats/hooks/usePaceCurve', 0);
      useVariant('@/features/stats/hooks/useSeasonBests', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/home/hooks/useTodayWorkout', 0);
    });

    describe('useActivityStats', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
      });

      /**
       * Scenario: readouts that are not today's, or not on the clock the athlete
       * assumes, said otherwise. A ride from March labelled March's resting HR and
       * HRV "today". The fitness and form charts headed their newest stored row
       * "Current" whatever day it was. The eFTP milestone said its earlier value was
       * read 30 days ago when the engine takes the newest day at or before that.
       * Insight sheets printed section and route times with no word of which clock.
       *
       * Expected behaviour: each readout carries its own day, "Today" only when it
       * is, and every sheet that prints a time says what the time measures.
       */

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      afterEach(async () => {
        await changeLanguage('en-GB');
      });

      describe('the activity cards on a past activity', () => {
        const ride = activityRecord({
          id: 'march-ride',
          sportType: 'Ride',
          name: 'Harbour loop',
          startDateLocal: '2026-03-14T08:00:00',
          trainingLoad: 80,
          intensity: 75,
          avgHr: 142,
          maxHr: 171,
        });
        const marchWellness = {
          id: '2026-03-14',
          restingHR: 48,
          hrv: 62,
          ctl: 55,
          atl: 61,
          fitnessText: '55',
          fatigueText: '61',
        } as WellnessData;

        async function labels(): Promise<string[]> {
          const { result } = await renderHook(() =>
            useActivityStats({
              activity: ride,
              wellness: marchWellness,
              isMetric: true,
              maxHR: 190,
            })
          );
          return result.current.stats.flatMap((card) => figureRows(card).map((d) => d.label));
        }

        it('dates no wellness value as today', async () => {
          const all = await labels();

          expect(all.filter((label) => /today/i.test(label))).toEqual([]);
        });

        it('says every wellness value is the activity day', async () => {
          const all = await labels();
          const dayValues = [
            t('activity.stats.restingHRThatDay'),
            t('activity.stats.hrvThatDay'),
            t('activity.stats.fitnessThatDay'),
            t('activity.stats.fatigueThatDay'),
          ];

          for (const label of dayValues) {
            expect(label).toMatch(/that day/);
            expect(all).toContain(label);
          }
        });
      });

      describe('the fitness chart header at rest', () => {
        // The suite's clock reads 17 June 2026.
        const endingThreeDaysAgo = [
          { id: '2026-06-12', ctl: 40, atl: 50, fitnessText: '40', fatigueText: '50' },
          { id: '2026-06-13', ctl: 41, atl: 49, fitnessText: '41', fatigueText: '49' },
          { id: '2026-06-14', ctl: 42, atl: 47, fitnessText: '42', fatigueText: '47' },
        ] as WellnessData[];
        // The charts read today on the local clock, which is the 18th at UTC+14.
        const endingToday = [
          ...endingThreeDaysAgo,
          {
            id: formatLocalDate(new Date()),
            ctl: 43,
            atl: 45,
            fitnessText: '43',
            fatigueText: '45',
          },
        ] as WellnessData[];

        it('names the newest row by its date when it is not today', async () => {
          const fitness = await render(<FitnessChart data={endingThreeDaysAgo} />);
          expect(fitness.getByTestId('fitness-chart-day')).toHaveTextContent(
            formatShortDate('2026-06-14'),
            { exact: true }
          );
        });

        it('reads Today when the newest row is today', async () => {
          const fitness = await render(<FitnessChart data={endingToday} />);
          expect(fitness.getByTestId('fitness-chart-day')).toHaveTextContent(t('time.today'), {
            exact: true,
          });
        });

        it('still names a pinned day by its date', async () => {
          const fitness = await render(
            <FitnessChart data={endingToday} selectedDate="2026-06-13" />
          );
          expect(fitness.getByTestId('fitness-chart-day')).toHaveTextContent(
            formatShortDate('2026-06-13'),
            { exact: true }
          );
        });
      });

      describe('the eFTP milestone sheet', () => {
        const DAY = 86_400;
        const latest = Date.UTC(2026, 5, 16) / 1000;
        // Thirty-two days back: the engine took the newest day at or before the
        // cutoff, and the 30th day had no row.
        const previous = latest - 32 * DAY;

        async function sheet(): Promise<string> {
          const [power] = generateFitnessMilestoneInsights(
            {
              latestFtp: 252,
              previousFtp: 238,
              deltaWatts: 14,
              latestDate: latest,
              previousDate: previous,
              sampleCount: 33,
            },
            null,
            null,
            latest * 1000,
            t
          );
          return textOf((await render(<FitnessMilestoneContent insight={power} />)).toJSON()).join(
            ' '
          );
        }

        it('dates the two values it compares rather than claiming 30 days', async () => {
          const text = await sheet();

          expect(text).not.toMatch(/30 days/);
          expect(text).toContain(formatEpochDayUtc(previous));
          expect(text).toContain(formatEpochDayUtc(latest));
        });

        it.each(['de-DE', 'fr', 'ja'] as const)('dates both values in %s', async (locale) => {
          await changeLanguage(locale);
          const text = await sheet();

          expect(text).toContain(formatEpochDayUtc(previous));
          expect(text).toContain(formatEpochDayUtc(latest));
        });
      });

      describe('the method fold on an insight sheet that prints times', () => {
        function insight(category: InsightCategory): Insight {
          return {
            id: `${category}-quarry`,
            category,
            priority: 2,
            icon: 'trophy',
            iconTone: 'positive',
            title: 'Quarry Climb',
            timestamp: 0,
            isNew: false,
            methodology: { description: 'How the card was found.' },
          } as Insight;
        }

        async function fold(category: InsightCategory): Promise<string> {
          const view = await render(<MethodologySection insight={insight(category)} />);
          await fireEvent.press(view.getByTestId('methodology-toggle'));
          return textOf(view.toJSON()).join(' ');
        }

        it.each(['section_pr', 'section_trend', 'stale_pr'] as const)(
          'says section times include stops on %s',
          async (category) => {
            expect(await fold(category)).toContain(t('sections.timeMethod'));
          }
        );

        it('says route times are moving time on a route card', async () => {
          const text = await fold('route');

          expect(text).toContain(t('routes.timeMethod'));
          expect(text).not.toContain(t('sections.timeMethod'));
        });

        it('says section times include stops when the rows carry section times', async () => {
          const summary = {
            ...insight('period_comparison'),
            supportingData: {
              sections: [{ sectionId: 'quarry', sectionName: 'Quarry Climb', bestTime: 372 }],
            },
          } as Insight;
          const view = await render(<MethodologySection insight={summary} />);
          await fireEvent.press(view.getByTestId('methodology-toggle'));

          expect(textOf(view.toJSON()).join(' ')).toContain(t('sections.timeMethod'));
        });

        it('names no clock on a card that prints no time', async () => {
          const text = await fold('fitness_milestone');

          expect(text).not.toContain(t('sections.timeMethod'));
          expect(text).not.toContain(t('routes.timeMethod'));
        });
      });
    });

    describe('useActivityStats', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
      });

      describe('the activity power estimate', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        it('identifies the estimate as belonging to this activity and names its source', async () => {
          const activity = activityRecord({
            id: 'ride-1',
            sportType: 'Ride',
            avgPower: 150,
            eftp: 92,
            ftp: 155,
          });
          const { result } = await renderHook(() =>
            useActivityStats({ activity, isMetric: true, maxHR: 180 })
          );
          const card = result.current.stats.find((stat) => stat.title === 'Power');

          expect(card?.context).toMatch(/this activity.*92 W/i);
          expect(figureRows(card)).toContainEqual({
            label: expect.stringMatching(/this activity/i),
            value: '92 W',
          });
          expect(card?.explanation).toMatch(/intervals\.icu.*power model.*this activity/i);
        });
      });

      /**
       * Scenario: a library holds rides from several sources, so who worked a ride's figures out
       * is a fact of the ride, not of the sign-in.
       *
       * Expected behaviour: the training load card says Veloq worked it out for a ride whose
       * figures it scored and not for one intervals.icu served.
       */
      describe('the worked-out-here label follows the ride', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        afterEach(() => {
          act(() => useAuthStore.setState({ authMethod: null }));
        });

        const loadCard = (computed: boolean) =>
          statsUseActivityStats(rideUseActivityStats, {
            figuresComputedHere: computed,
            serverFigures: !computed,
          }).find((s) => s.title === i18n.t('metrics.trainingLoad'));

        it('labels a scored ride in an intervals.icu session and not a served one', () => {
          act(() => useAuthStore.setState({ authMethod: 'oauth' }));

          expect(loadCard(true)?.provenance).toBe(i18n.t('activity.provenance.veloqNumbers'));
          expect(loadCard(false)?.provenance).toBeUndefined();
        });

        it("names Veloq in a scored ride's load explanation and intervals.icu in a served one's", () => {
          expect(loadCard(true)?.explanation).toBe(
            i18n.t('activity.explanations.trainingLoadVeloq')
          );
          expect(loadCard(false)?.explanation).toBe(i18n.t('activity.explanations.trainingLoad'));
        });

        it('does not name Garmin on a file ride Veloq scored', () => {
          act(() => useAuthStore.setState({ authMethod: 'files' }));
          const card = loadCard(true);

          expect(`${card?.provenance} ${card?.explanation}`).not.toContain('Garmin');
        });

        it('does not label a served ride in a Garmin session', () => {
          act(() => useAuthStore.setState({ authMethod: 'garmin' }));

          expect(loadCard(false)?.provenance).toBeUndefined();
        });
      });

      /**
       * Scenario: strain, heart rate recovery and weather come only from intervals.icu, so a
       * ride it has served no body for is named as missing them, whichever source the athlete
       * is signed in with.
       *
       * Expected behaviour: a ride with no server figures names the missing figures, a ride with
       * them shows nothing for a figure it lacks, and no reason is named until the detail read
       * has said which it is.
       */
      describe('the missing-figure reason is decided by the ride, not the source', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        afterEach(() => {
          act(() => useAuthStore.setState({ authMethod: null }));
        });

        const unserved = { figuresComputedHere: true, serverFigures: false };
        const served = { figuresComputedHere: false, serverFigures: true };

        it.each(['files', 'garmin', 'oauth'] as const)(
          'names intervals.icu for strain, recovery and weather in a %s session',
          (authMethod) => {
            act(() => useAuthStore.setState({ authMethod }));
            const found = statsUseActivityStats(rideUseActivityStats, unserved);
            const load = found.find((s) => s.title === i18n.t('metrics.trainingLoad'));
            const heart = found.find((s) => s.title === i18n.t('activity.heartRate'));
            const conditions = found.find((s) => s.title === i18n.t('activity.stats.conditions'));

            expect(figureRows(load)).toContainEqual({
              label: i18n.t('activity.stats.strain'),
              value: needs(),
              needsIntervals: true,
            });
            expect(heart?.details).toContainEqual({
              label: i18n.t('activity.stats.hrRecovery'),
              value: needs(),
              needsIntervals: true,
            });
            expect(conditions?.details).toContainEqual({
              label: i18n.t('activity.stats.conditions'),
              value: needs(),
              needsIntervals: true,
            });
          }
        );

        it('shows the absent mark in the conditions row, and the reason in its details', () => {
          act(() => useAuthStore.setState({ authMethod: 'files' }));
          const conditions = statsUseActivityStats(rideUseActivityStats, unserved).find(
            (s) => s.title === i18n.t('activity.stats.conditions')
          );

          expect(conditions?.value).toBe(ABSENT);
          expect(conditions?.details).toContainEqual({
            label: i18n.t('activity.stats.conditions'),
            value: needs(),
            needsIntervals: true,
          });
        });

        it('keeps the figures it has, in place of the cause', () => {
          const found = statsUseActivityStats(
            activityRecord({
              ...rideUseActivityStats,
              strainScore: 12,
              hrRecovery: 30,
              weatherTemp: 18,
              hasWeather: true,
            }),
            unserved
          );

          expect(JSON.stringify(found)).not.toContain(needs());
        });

        it('names no reason for a ride intervals.icu has served', () => {
          act(() => useAuthStore.setState({ authMethod: 'files' }));
          const found = statsUseActivityStats(rideUseActivityStats, served);

          expect(JSON.stringify(found)).not.toContain(needs());
        });

        it('names no reason before the detail read answers', () => {
          act(() => useAuthStore.setState({ authMethod: 'files' }));
          const found = statsUseActivityStats(rideUseActivityStats);

          expect(JSON.stringify(found)).not.toContain(needs());
        });
      });
    });
  });
});
