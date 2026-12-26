import { useCallback, useMemo, useState } from 'react';
import {
  fitness,
  RangeCoverage,
  type FfiLayoutBlock,
  type FfiSportHeld,
  type FitnessScreenData,
  type SpanThresholdPaces,
} from 'veloqrs';

import type { DecouplingSource } from '@/features/activity';
import type { DayActivity } from '@/features/activity/light';
import {
  calendarWindows,
  NO_TRAINING_CARDS,
  trainingCardsView,
  trainingEngineWindows,
  trainingWindows,
  type TrainingCardsRead,
} from '@/features/stats/light';
import { PERIOD_DAYS, SPAN_PERIODS } from '@/shared/app/period';
import { isSportFamily, type SportFamily } from '@/shared/activity/sportCategories';
import { toEngineSportFamily } from '@/shared/activity/engineSportFamily';
import { epochDayKeyUtc, parseDayString } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import type { EftpChange } from '../lib/eftpChanges';
import { ftpTrendView, type FtpTrendView } from '../lib/ftpTrendView';
import type { VolumeSpan } from '../lib/volumeView';
import { useBestEffortsVisits } from './useBestEffortsVisit';

/** The parts of the fitness screen read the screen paints itself. */
interface FitnessParts {
  /** The eFTP over the chart's window, undefined while no day carries an estimate. */
  eftpTrend: FtpTrendView | undefined;
  /** Whether the wellness the trend is read from was downloaded for its window. */
  eftpCoverage: RangeCoverage;
  /** The activities that moved the accepted eFTP, oldest first. */
  eftpChanges: EftpChange[];
  /** The threshold paces the engine chose, with their text, by the span's length in days. */
  thresholdPaces: ReadonlyMap<number, SpanThresholdPaces>;
  /** The sport the latest activities are mostly in, null for none or a tie. */
  librarySport: string | null;
  /** The family of every sport the library holds, in the order the families are drawn. */
  sportFamilies: readonly SportFamily[];
  /** What the library has ever held for each of Ride, Run and Swim, whatever the range. */
  sportHeld: readonly FfiSportHeld[];
  /** The fitness and fatigue time constants in days in effect today, null without a read. */
  fitnessDays: number | null;
  fatigueDays: number | null;
  /** The cycling FTP the athlete set, else the newest ride's, in watts. */
  cyclingFtp: number | null;
  /** The running LTHR the athlete set, in bpm. */
  runningLthr: number | null;
  /** The ride the decoupling card names, by the span's length in days. */
  decouplingBySpan: ReadonlyMap<number, DecouplingSource>;
  /** Every activity of the longest span, oldest first, for the day a press on the grid picks. */
  loadDots: DayActivity[];
  /** Rides of the longest span intervals.icu served the figures of */
  servedRides: number;
  /** The period in days Best efforts opens on to show what is new, absent when nothing is. */
  newBestEffortsDays: number | undefined;
  /** The volume card's bars and figures, by the span's length in days. */
  volume: ReadonlyMap<number, VolumeSpan>;
}

/** What the fitness tab paints with that stays fixed while it is mounted. */
interface FitnessScreenRead extends FitnessParts {
  /** The tab's cards in the athlete's order, hidden ones included. Empty without a read. */
  blocks: readonly FfiLayoutBlock[];
  /** The calendar's, the weekly card's and the year comparison's part, handed to each. */
  training: TrainingCardsRead;
}

/** Every span the range picker offers, so a tap between them reads nothing. */
const SPAN_DAYS = SPAN_PERIODS.map((period) => PERIOD_DAYS[period]);

const NO_BLOCKS: readonly FfiLayoutBlock[] = [];
const NO_FAMILIES: readonly SportFamily[] = [];

const NO_FITNESS_PARTS: FitnessParts = {
  eftpTrend: undefined,
  eftpCoverage: RangeCoverage.NotFetched,
  eftpChanges: [],
  thresholdPaces: new Map(),
  librarySport: null,
  sportFamilies: [],
  sportHeld: [],
  fitnessDays: null,
  fatigueDays: null,
  cyclingFtp: null,
  runningLthr: null,
  decouplingBySpan: new Map(),
  loadDots: [],
  servedRides: 0,
  newBestEffortsDays: undefined,
  volume: new Map(),
};

function fitnessPartsView(read: FitnessScreenData): FitnessParts {
  return {
    eftpTrend: read.ftpTrend.history.length > 0 ? ftpTrendView(read.ftpTrend) : undefined,
    eftpCoverage: read.ftpTrendCoverage,
    eftpChanges: read.ftpTrend.changes.map((change) => ({
      date: epochDayKeyUtc(Number(change.date)),
      eftp: change.eftp,
      delta: change.delta,
      activityId: change.activityId,
      activityName: change.activityName,
    })),
    thresholdPaces: new Map(read.thresholdPaces.map((span) => [span.days, span])),
    librarySport: read.sportMix.dominant ?? null,
    sportFamilies: read.sportFamilies.filter(isSportFamily),
    sportHeld: read.sportHeld,
    // Zero is the closed handle's stand-in, never a time constant.
    fitnessDays: read.fitnessDays || null,
    fatigueDays: read.fatigueDays || null,
    cyclingFtp: read.cyclingFtpSetting ?? null,
    runningLthr: read.runningLthr ?? null,
    decouplingBySpan: new Map(
      read.decouplingSources.flatMap(({ days, source }) =>
        source
          ? [
              [
                days,
                {
                  activityId: source.activityId,
                  name: source.name,
                  date: source.startDateLocal,
                  decoupling: source.decoupling,
                  computedHere: source.computedHere,
                },
              ] as const,
            ]
          : []
      )
    ),
    servedRides: read.servedRides,
    newBestEffortsDays: read.newBestEffortsDays,
    volume: new Map(read.volume.map((span) => [span.days, span])),
    loadDots: read.loadDots.map((dot) => ({
      id: dot.activityId,
      name: dot.name,
      type: dot.sportType as DayActivity['type'],
      load: dot.load,
      startDateLocal: dot.startDateLocal,
      movingTime: dot.movingTime,
      distance: dot.distance,
    })),
  };
}

/**
 * The fitness tab's one screen read: the eFTP trend and its markers, the
 * running and swimming threshold paces with their text for every span, the
 * sport the primary sport defaults to, the set cycling FTP and running
 * LTHR, for every span of the range picker the decoupling ride and the
 * activities a picked day opens, and over the calendar windows
 * the heatmap days, the monthly rows, the year and month to date and the
 * weekly card's every range.
 *
 * The screen reads it once and hands each card its part, so the tab costs one
 * engine call on mount and one per `activities` event, the event the read
 * names as what makes it stale. The sport is chosen with a tap, so the reads
 * over it stay their own, and the range and the weekly card's range pick from
 * what this read holds.
 *
 * A read that throws paints the screen's own parts empty, and hands the
 * calendar cards the error, so they say the read failed rather than draw a
 * year of nothing.
 *
 * `curveFetches` is when each curve the threshold paces depend on was last
 * fetched, as the hooks that download them report it.
 */
export function useFitnessScreenRead(
  curveFetches: readonly (number | null)[] = [],
  families: readonly SportFamily[] = NO_FAMILIES
): FitnessScreenRead {
  // The trend and the calendar windows are measured back from today, so a new
  // day is a new read.
  const day = formatLocalDate(new Date());
  const windows = useMemo(() => trainingWindows(parseDayString(day)), [day]);
  // A retry or a pull to refresh reads again though no event announced a change.
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // A curve landing moves no `activities` event, yet the threshold pace is chosen
  // from the curve of its span, so the time of each fetch is a reason to read again.
  // A visit to the Best Efforts page clears the new-best marker the read carries.
  const bestEffortsVisits = useBestEffortsVisits((s) => s.count);
  // The year comparison sums the chosen sports, so a different choice is a new read.
  const familyKey = families.join(',');
  const engineFamilies = useMemo(
    () =>
      familyKey ? familyKey.split(',').map((name) => toEngineSportFamily(name as SportFamily)) : [],
    [familyKey]
  );
  const readActivities = useEngineRead(
    ['activities'],
    [day, attempt, bestEffortsVisits, familyKey, ...curveFetches]
  );

  return useMemo(() => {
    let read: FitnessScreenData | undefined;
    let error: unknown = null;
    try {
      read = readActivities(() =>
        fitness.getFitnessScreenData(
          SPAN_DAYS,
          trainingEngineWindows(windows, new Date(), engineFamilies)
        )
      );
    } catch (err) {
      error = err;
    }
    return {
      // A thrown read leaves these empty: the chart reads that as not
      // downloaded and the badge as no estimate yet, the markers are an
      // overlay the plot draws without, and the stored speeds are a fallback
      // the screen has no failure row for.
      ...(read ? fitnessPartsView(read) : NO_FITNESS_PARTS),
      blocks: read?.blocks ?? NO_BLOCKS,
      training: {
        // The calendar draws the span the read answers, so a widened window
        // grows it on the read that follows.
        windows: read ? calendarWindows(windows, read.calendarFirstDay) : windows,
        data: read ? trainingCardsView(read) : NO_TRAINING_CARDS,
        isPending: read === undefined && error === null,
        error,
        retry,
      },
    };
  }, [readActivities, windows, retry, engineFamilies]);
}
