import React from 'react';
import { render, renderHook, fireEvent, screen, within } from '@testing-library/react-native';
import { InsightfulStats } from '@/features/activity/components/stats/InsightfulStats';
import { HRZonesChart } from '@/features/activity/components/HRZonesChart';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import { FfiMaxHrSource, settings } from 'veloqrs';
import { activityRecord } from '@/__tests__/__shared__/activityRecord';
import { SectionCorrelationCard } from '@/features/routes/components/section/SectionCorrelationCard';
import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { useDashboardPreferences } from '@/features/settings/stores/summaryCardPreferences';
import type { WellnessData } from '@/types';
import { summaryCardBundle } from '@/__tests__/__shared__/summaryCardBundle';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { Card } from '@/shared/ui/Card';
import StatDetailSheet from '@/app/sheets/stat-detail';
import IntervalsAddsRoute from '@/app/sheets/intervals-adds';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        FfiCorrelation_Tags: {
          TooFew: 'TooFew',
          Undefined: 'Undefined',
          Inconclusive: 'Inconclusive',
          Mover: 'Mover',
        },
      }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => mockIsMetric,
    }),
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => jest.requireActual('@/i18n'),
    () => ({
      i18n: { t: (key: string) => key },
      getCurrentLanguage: () => 'en-GB',
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(() => null),
    }),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useAthlete', [
    () => jest.requireActual('@/shared/app/useAthlete'),
    () => ({ useAthlete: () => ({ data: undefined }) }),
  ])
);

jest.mock('@/features/stats', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats', [
    () => jest.requireActual('@/features/stats'),
    () => ({ usePaceCurve: () => ({ data: null }) }),
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/useMetricSystem', [
    () => jest.requireActual('@/shared/app/useMetricSystem'),
    () => ({ useMetricSystem: () => true }),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      router: {
        push: (...a: unknown[]) => mockPush(...a),
        canGoBack: () => true,
        back: () => mockBack(),
      },
      useLocalSearchParams: () => mockParams,
    }),
  ])
);

let mockIsMetric = true;

const ride = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  weatherTemp: 30,
  windSpeed: 5,
  avgHr: 150,
  hasWeather: true,
});

const source = jest.mocked(settings.getWellnessSource);

const NONE = { available: false, selfReport: false };

const INTERVALS = { available: true, kind: 1, selfReport: true };

const rideNoWellnessSource = activityRecord({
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

const rideInsightfulStats = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  weatherTemp: 30,
  windSpeed: 5,
  avgHr: 150,
  hasWeather: true,
  trainingLoad: 100,
});

const mockPush = jest.fn();

const mockBack = jest.fn();

let mockParams: { request?: string } = {};

let mockLibraryOrigin = {
  intervals: false,
  garmin: false,
  healthConnect: false,
  appleHealth: false,
};

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockLibraryOrigin,
}));

const activity = activityRecord({
  id: 'a1',
  sportType: 'Ride',
  name: 'Ride',
  startDateLocal: '2026-09-05T08:00:00',
  trainingLoad: 100,
});

const impact = {
  fitness: 100 / 42,
  fatigue: 100 / 7,
  form: 100 / 42 - 100 / 7,
  fitnessDays: 42,
  fatigueDays: 7,
};

afterAll(settleVariants);

describe('InsightfulStats', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/i18n', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('expo-router', 0);
  });

  describe('activityStatsSettingsWiring', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/i18n', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/stats', 0);
      useVariant('@/shared/app/useMetricSystem', 0);
    });

    /**
     * Scenario: an imperial athlete with a 185 max HR set for rides opens a ride at
     * 30 °C into a 5 m/s wind, and the ride carries no HR zones of its own.
     * Expected behaviour: the stat cards read the athlete's units and settings
     * through `InsightfulStats` itself, not only when a test hands them to the hook,
     * and the heart rate card and the zones chart divide by the one max HR. That
     * max HR is resolved by the activity detail screen read, whose Rust tests pin
     * the precedence, and both surfaces take it as it is handed to them.
     */

    beforeEach(() => {
      mockIsMetric = true;
    });

    describe('the training load explanation', () => {
      const loaded = activityRecord({ ...ride, trainingLoad: 100 });
      const explanationFor = async (estimatedFtp: number | undefined) => {
        const { result } = await renderHook(() =>
          useActivityStats({ activity: loaded, isMetric: true, estimatedFtp })
        );
        return result.current.stats.find((stat) => stat.title === 'metrics.trainingLoad')
          ?.explanation;
      };

      it('names the FTP Veloq estimated when that judged the load', async () => {
        expect(await explanationFor(212)).toContain(
          'activity.explanations.loadJudgedByEstimate:{"ftp":"212"}'
        );
      });

      it('says nothing of an estimate when a set figure judged it', async () => {
        expect(await explanationFor(undefined)).not.toContain('loadJudgedByEstimate');
      });
    });

    describe('InsightfulStats', () => {
      it('shows the engine impact beside training load', async () => {
        const activity = activityRecord({ ...ride, trainingLoad: 100 });
        const impact = {
          fitness: 100 / 42,
          fatigue: 100 / 7,
          form: 100 / 42 - 100 / 7,
          fitnessDays: 42,
          fatigueDays: 7,
        };
        const card = await render(<InsightfulStats activity={activity} fitnessImpact={impact} />);
        expect(card.getByText('metrics.trainingLoad')).toBeTruthy();
        expect(card.queryByText('activity.stats.fitnessImpact')).toBeNull();
        const { result } = await renderHook(() =>
          useActivityStats({ activity, isMetric: true, fitnessImpact: impact })
        );
        const load = result.current.stats.find((stat) => stat.title === 'metrics.trainingLoad');
        const rows = load?.groups?.find(
          (g) => g.title === 'activity.stats.groupThisActivity'
        )?.rows;
        expect(rows).toEqual([
          { label: 'activity.stats.fitnessCTL', value: '+2.4' },
          { label: 'activity.stats.fatigueATL', value: '+14.3' },
          { label: 'activity.stats.formTSB', value: '-11.9' },
        ]);
      });

      vaultIt('omits the impact when the engine has no load', async () => {
        const card = await render(<InsightfulStats activity={ride} fitnessImpact={null} />);
        expect(card.queryByText('activity.stats.fitnessImpact')).toBeNull();
      });
      it('reads Fahrenheit and mph for an imperial athlete', async () => {
        mockIsMetric = false;
        const { getByText, queryByText } = await render(<InsightfulStats activity={ride} />);
        expect(getByText('86°F')).toBeTruthy();
        expect(getByText(/activity\.stats\.windSpeed:\{"speed":"11\.2 mph"\}/)).toBeTruthy();
        expect(queryByText('30°C')).toBeNull();
      });

      it('reads Celsius and km/h for a metric athlete', async () => {
        const { getByText } = await render(<InsightfulStats activity={ride} />);
        expect(getByText('30°C')).toBeTruthy();
        expect(getByText(/activity\.stats\.windSpeed:\{"speed":"18\.0 km\/h"\}/)).toBeTruthy();
      });

      it('divides the heart rate by the 185 the screen read resolved', async () => {
        const { getByText } = await render(
          <InsightfulStats activity={ride} maxHR={185} maxHrSource={FfiMaxHrSource.SportSettings} />
        );
        expect(getByText('activity.stats.percentOfMaxHR:{"percent":"81%"}')).toBeTruthy();
      });

      vaultIt('leaves the percent of max HR out until the screen read answers', async () => {
        const { getByText, queryByText } = await render(<InsightfulStats activity={ride} />);
        expect(getByText('activity.heartRate')).toBeTruthy();
        expect(queryByText(/percentOf/)).toBeNull();
      });
    });

    describe('the heart rate card over a default max HR', () => {
      const runner = activityRecord({ ...ride, sportType: 'Run', avgHr: 170 });
      const heartRateCard = async (maxHR: number, maxHrSource: FfiMaxHrSource) => {
        const { result } = await renderHook(() =>
          useActivityStats({ activity: runner, isMetric: true, maxHR, maxHrSource })
        );
        const card = result.current.stats.find((stat) => stat.title === 'activity.heartRate');
        if (!card) throw new Error('no heart rate card');
        return card;
      };

      it('states a percent of the athlete own max HR as their own', async () => {
        const card = await heartRateCard(205, FfiMaxHrSource.SportSettings);
        expect(card.context).toBe('activity.stats.percentOfMaxHR:{"percent":"83%"}');
        expect((await heartRateCard(185, FfiMaxHrSource.ActivityZones)).context).toBe(
          'activity.stats.percentOfMaxHR:{"percent":"92%"}'
        );
        expect((await heartRateCard(172, FfiMaxHrSource.AthleteSet)).context).toBe(
          'activity.stats.percentOfMaxHR:{"percent":"99%"}'
        );
        expect((await heartRateCard(176, FfiMaxHrSource.File)).context).toBe(
          'activity.stats.percentOfMaxHR:{"percent":"97%"}'
        );
      });

      it('names the default and grades nothing against it', async () => {
        const card = await heartRateCard(190, FfiMaxHrSource.Default);
        expect(card.context).toBe('activity.stats.percentOfDefaultMaxHR:{"percent":"89%"}');
        expect(card.stream).toBe('heartrate');
        expect(card.details).toContainEqual({
          label: 'activity.stats.percentOfDefaultMaxHRLabel:{"value":190}',
          value: '89%',
        });
      });
    });

    describe('HRZonesChart', () => {
      const hrZones = [{ zone: 1, minBpm: 0, maxBpm: 190, seconds: 60, percent: 100, share: 100 }];

      it('shows the max HR the heart rate card divides by, from the sport settings', async () => {
        const { getByText } = await render(
          <HRZonesChart hrZones={hrZones} maxHR={185} maxHrSource={FfiMaxHrSource.SportSettings} />
        );
        expect(getByText('activity.zoneMaxFromSettings:{"value":185}')).toBeTruthy();
        const card = await render(
          <InsightfulStats activity={ride} maxHR={185} maxHrSource={FfiMaxHrSource.SportSettings} />
        );
        expect(card.getByText('activity.stats.percentOfMaxHR:{"percent":"81%"}')).toBeTruthy();
      });

      vaultIt('names the activity own zones as the source of its max', async () => {
        const { getByText } = await render(
          <HRZonesChart hrZones={hrZones} maxHR={196} maxHrSource={FfiMaxHrSource.ActivityZones} />
        );
        expect(getByText('activity.zoneMaxFromActivity:{"value":196}')).toBeTruthy();
      });

      it('says no max HR is set rather than showing the default as the athlete own', async () => {
        const { getByText, queryByText } = await render(
          <HRZonesChart hrZones={hrZones} maxHR={190} maxHrSource={FfiMaxHrSource.Default} />
        );
        expect(getByText('activity.zoneMaxDefault:{"value":190}')).toBeTruthy();
        expect(getByText('activity.zoneMaxDefaultHint')).toBeTruthy();
        expect(queryByText(/activity\.maxHR/)).toBeNull();
        expect(queryByText(/zoneMaxFrom/)).toBeNull();
      });

      vaultIt('claims no max HR before the screen read answers', async () => {
        const { queryByText } = await render(<HRZonesChart hrZones={hrZones} />);
        expect(queryByText(/zoneMax|maxHR/)).toBeNull();
      });
    });
  });

  describe('noWellnessSource', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app', 1);
      useVariant('react-native-iap', 0);
      useVariant('@/i18n', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/features/stats', 1);
      useVariant('@/shared/app/useMetricSystem', 1);
    });

    /**
     * Scenario: a library whose only sources are files or recordings holds no wellness, and the
     * surfaces that read wellness would draw dashes or stale figures.
     *
     * Expected behaviour: with no wellness source the section correlation card, the activity's
     * wellness figures and the feed card's wellness metrics are absent; with a source they render.
     */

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
        const without = await render(
          <InsightfulStats activity={rideNoWellnessSource} wellness={wellness} />
        );
        expect(without.queryByText('-9 form')).toBeNull();

        source.mockReturnValue(INTERVALS);
        const withSource = await render(
          <InsightfulStats activity={rideNoWellnessSource} wellness={wellness} />
        );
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
  });
});

vaultDescribe('InsightfulStats', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/i18n', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/stats', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('expo-router', 0);
  });

  describe('activityStatsGridFlat', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: an activity's stats grid sits behind a disclosure and its tiles are cards inside
     * a card.
     * Expected behaviour: every figure the stats hook produces is on the page without a press,
     * each exactly once, and no Card is drawn inside another Card.
     */

    describe('the activity stats grid', () => {
      it('lists every figure once without a press, behind no disclosure', async () => {
        const { result } = await renderHook(() =>
          useActivityStats({ activity: rideInsightfulStats, isMetric: true })
        );
        expect(result.current.stats.length).toBeGreaterThan(1);

        const card = await render(<InsightfulStats activity={rideInsightfulStats} />);
        expect(card.queryByTestId('activity-all-figures')).toBeNull();
        expect(card.getByTestId('activity-stats-grid')).toBeTruthy();
        for (const stat of result.current.stats) {
          expect(card.getAllByText(stat.title)).toHaveLength(1);
        }
      });

      it('draws its figures as rows, with no Card', async () => {
        const card = await render(<InsightfulStats activity={rideInsightfulStats} />);
        expect(card.UNSAFE_queryAllByType(Card)).toHaveLength(0);
      });
    });
  });

  describe('statDetailSheet', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('expo-router', 1);
    });

    /**
     * Scenario: an athlete taps a stat card on the activity screen.
     *
     * Expected behaviour: the stat detail opens as a sheet route that carries the tapped stat as its
     * input, shows that stat's value, title and details, and returns nothing. Swiping it away
     * leaves the activity screen as it was.
     */

    beforeEach(() => {
      mockPush.mockClear();
      mockBack.mockClear();
      mockParams = {};
    });

    describe('the stat detail sheet', () => {
      it('opens as a route when a stat card is tapped, without drawing its own overlay', async () => {
        const card = await render(<InsightfulStats activity={activity} fitnessImpact={impact} />);
        expect(mockPush).not.toHaveBeenCalled();
        await fireEvent.press(card.getByText('metrics.trainingLoad'));
        expect(mockPush).toHaveBeenCalledTimes(1);
        expect(mockPush.mock.calls[0][0]).toMatchObject({ pathname: 'sheets/stat-detail' });
        expect(card.queryByTestId('stat-detail-sheet')).toBeNull();
      });

      it('shows the tapped stat in the route', async () => {
        const card = await render(<InsightfulStats activity={activity} fitnessImpact={impact} />);
        await fireEvent.press(card.getByText('metrics.trainingLoad'));
        mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
        await render(<StatDetailSheet />);
        const sheet = within(screen.getByTestId('stat-detail-sheet'));
        expect(sheet.getByText('metrics.trainingLoad')).toBeTruthy();
        expect(sheet.getByText('activity.stats.groupThisActivity')).toBeTruthy();
        expect(sheet.getByText('+2.4')).toBeTruthy();
        expect(sheet.getByText('+14.3')).toBeTruthy();
        expect(sheet.getByText('-11.9')).toBeTruthy();
      });

      it('shows nothing and goes back when its request is unknown', async () => {
        mockParams = { request: 'sheet-unknown' };
        await render(<StatDetailSheet />);
        expect(screen.queryByTestId('stat-detail-sheet')).toBeNull();
        expect(mockBack).toHaveBeenCalledTimes(1);
      });
    });

    describe('the intervals.icu row', () => {
      const unservedRide = { figuresComputedHere: true, serverFigures: false };

      async function openLoadSheet(origins: typeof unservedRide) {
        const card = await render(
          <InsightfulStats activity={activity} fitnessImpact={impact} origins={origins} />
        );
        await fireEvent.press(card.getByText('metrics.trainingLoad'));
        mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
        await render(<StatDetailSheet />);
        mockPush.mockClear();
      }

      afterEach(() => {
        mockLibraryOrigin = {
          intervals: false,
          garmin: false,
          healthConnect: false,
          appleHealth: false,
        };
      });

      vaultIt(
        'opens what intervals.icu adds when the strain row is pressed without it',
        async () => {
          await openLoadSheet(unservedRide);
          await fireEvent.press(screen.getByText('activity.stats.strain'));
          expect(mockPush).toHaveBeenCalledTimes(1);
          expect(mockPush.mock.calls[0][0]).toMatchObject({ pathname: 'sheets/intervals-adds' });
        }
      );

      vaultIt('lists the kinds intervals.icu supplies in the start comparison', async () => {
        await render(<IntervalsAddsRoute />);
        expect(screen.getAllByTestId('intervals-adds-kind')).toHaveLength(6);
        expect(screen.getByText('login.compareKindActivityExtras')).toBeTruthy();
      });

      vaultIt('is not pressable once intervals.icu is connected', async () => {
        mockLibraryOrigin = {
          intervals: true,
          garmin: false,
          healthConnect: false,
          appleHealth: false,
        };
        await openLoadSheet(unservedRide);
        await fireEvent.press(screen.getByText('activity.stats.strain'));
        expect(mockPush).not.toHaveBeenCalled();
      });
    });
  });
});
