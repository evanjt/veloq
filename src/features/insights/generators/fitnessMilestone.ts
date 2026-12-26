import {
  formatPower,
  paceSecondsForUnit,
  paceUnitLabel,
  swimPaceUnitLabel,
  formatEpochDayUtcWithYear,
} from '@/shared/format/format';
import { formatSignedPercentage } from '@/shared/format';
import { verdictRung } from '@/shared/format/trend';
import type { DataPoint, HistoryMark, Insight, FtpTrend, PaceTrend, TFunc } from '../types';
import { makeInsight } from '../lib/insightBuilder';
import type { InsightCandidate, LocaleKey, WordingContext } from '../lib/insightCandidate';
import type { InsightTone } from '@/theme';
import { fitnessTarget } from '@/shared/app/fitnessEntry';
import { sparkline } from '../lib/sparkline';
import { printedValue } from '../lib/printedValue';
import { paceSeriesFormat } from '../lib/paceSeriesFormat';

const YEAR_2000_MS = 946_684_800_000;

/**
 * The day a snapshot is dated, as the fitness chart selects days.
 *
 * `latest_date` is a `YYYY-MM-DD` parsed at UTC midnight
 * (`epoch_seconds` in `persistence/fitness/derivations.rs`), so reading it back in UTC
 * returns the day it was written as.
 */
function dayOf(d: bigint | number | undefined): string | null {
  const ms = dateToMs(d);
  return ms == null ? null : new Date(ms).toISOString().slice(0, 10);
}

function dateToMs(d: bigint | number | undefined): number | undefined {
  if (d == null) return undefined;
  const n = typeof d === 'bigint' ? Number(d) : d;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  // Heuristic: values under 1e12 look like seconds, otherwise ms.
  const ms = n < 1e12 ? n * 1000 : n;
  // Reject implausibly old dates (test placeholders, corrupt data) - real
  // activity dates are post-2000. Without this, a BigInt(1000) in a test
  // becomes 1970-01-01 and fails the recency gate.
  if (ms < YEAR_2000_MS) return undefined;
  return ms;
}

/** The day a snapshot is dated, in epoch seconds, for a data point to carry. */
function daySeconds(d: bigint | number | undefined): number | undefined {
  const ms = dateToMs(d);
  return ms == null ? undefined : ms / 1000;
}

/**
 * The previous reading as a row prints it, with the day it was taken beside it,
 * so a change over a hundred days never reads as one over a month.
 */
function previousWithDay(previous: DataPoint): string {
  const text = printedValue(previous);
  return previous.date == null ? text : `${text} (${formatEpochDayUtcWithYear(previous.date)})`;
}

function historySpan(
  previousDate: bigint | number | undefined,
  latestDate: bigint | number | undefined
): HistoryMark | undefined {
  const from = dateToMs(previousDate);
  const to = dateToMs(latestDate);
  return from && to ? { from: from / 1000, to: to / 1000 } : undefined;
}

function paceMilestone(
  candidate: InsightCandidate,
  pace: PaceTrend | null | undefined,
  now: number,
  t: TFunc,
  options: {
    id: string;
    icon: string;
    iconTone: InsightTone;
    paceUnit: string;
    sport: 'run' | 'swim';
    isMetric: boolean;
    lineKey: string;
    titleKeys: { up: string; down: string };
    declining: boolean;
  }
): Insight | null {
  if (!pace || typeof pace.gainPercent !== 'number' || typeof pace.deltaSeconds !== 'number') {
    return null;
  }
  const latestText = options.isMetric ? pace.latestPaceMetricText : pace.latestPaceImperialText;
  const previousText = options.isMetric
    ? pace.previousPaceMetricText
    : pace.previousPaceImperialText;
  if (latestText == null || previousText == null) return null;

  // A change that prints as no seconds in the athlete's own unit is not
  // worded: the engine measured it per kilometre or per 100 m, and only the
  // unit and the rounding are ours.
  const deltaSecs = Math.round(
    paceSecondsForUnit(pace.deltaSeconds, options.sport, options.isMetric)
  );
  if (deltaSecs === 0) return null;
  const gainPercent = Math.round(pace.gainPercent);
  const declining = options.declining;

  const current: DataPoint = {
    label: t('insights.data.currentPace'),
    value: latestText,
    unit: options.paceUnit,
    context: declining ? 'neutral' : 'good',
    date: daySeconds(pace.latestDate),
  };
  const paceChange: DataPoint = {
    label: t('insights.data.improvement'),
    value: formatSignedPercentage(gainPercent),
    context: declining ? 'neutral' : 'good',
  };
  const previous: DataPoint = {
    label: t('insights.data.previousPace'),
    value: previousText,
    unit: options.paceUnit,
    date: daySeconds(pace.previousDate),
  };
  return makeInsight({
    id: options.id,
    category: 'fitness_milestone',
    priority: candidate.priority as Insight['priority'],
    icon: options.icon as Insight['icon'],
    iconTone: declining ? verdictRung('declined') : options.iconTone,
    title: t(declining ? options.titleKeys.down : options.titleKeys.up),
    subtitle: t('insights.milestone.paceSource'),
    line: t(options.lineKey, {
      change: printedValue(paceChange),
      current: printedValue(current),
      previous: previousWithDay(previous),
    }),
    navigationTarget: fitnessTarget({ date: dayOf(pace.latestDate) }),
    timestamp: now,
    confidence: candidate.confidence ?? null,
    meta: {
      sourceTimestamp: candidate.sourceDate * 1000,
      comparisonKind: 'self',
      fitnessMetric: options.sport,
    },
    supportingData: {
      ...sparkline(
        pace.history,
        t('insights.data.paceHistory'),
        fitnessTarget({ date: dayOf(pace.latestDate) }),
        {
          mark: historySpan(pace.previousDate, pace.latestDate),
          format: paceSeriesFormat(pace.history, options.isMetric, options.paceUnit),
          marksOnSamples: true,
        }
      ),
      trend: {
        direction: declining ? 'down' : 'up',
        verdict: declining ? 'declined' : 'improved',
      },
      hero: current,
      change: paceChange,
      dataPoints: [current, previous, paceChange],
    },
    methodology: {
      description: t('insights.methodology.criticalSpeedDescription'),
    },
  });
}

/** The locale keys a milestone card reads. */
export const FITNESS_MILESTONE_WORDS: readonly LocaleKey[] = [
  { key: 'insights.data.currentFtp' },
  { key: 'insights.data.change' },
  { key: 'insights.data.previousFtp' },
  { key: 'insights.milestone.eftpDown' },
  { key: 'insights.milestone.eftpUp' },
  { key: 'insights.milestone.powerSource' },
  { key: 'insights.line.eftp' },
  { key: 'insights.data.ftpHistory' },
  { key: 'insights.methodology.ftpEstimation' },
  { key: 'insights.data.currentPace' },
  { key: 'insights.data.improvement' },
  { key: 'insights.data.previousPace' },
  { key: 'insights.milestone.paceSource' },
  { key: 'insights.milestone.runUp' },
  { key: 'insights.milestone.runDown' },
  { key: 'insights.milestone.swimUp' },
  { key: 'insights.milestone.swimDown' },
  { key: 'insights.line.runPace' },
  { key: 'insights.line.swimPace' },
  { key: 'insights.data.paceHistory' },
  { key: 'insights.methodology.criticalSpeedDescription' },
];

function ftpMilestone(
  candidate: InsightCandidate,
  ftp: FtpTrend | null | undefined,
  declining: boolean,
  now: number,
  t: TFunc
): Insight | null {
  if (
    !ftp ||
    typeof ftp.latestFtp !== 'number' ||
    typeof ftp.previousFtp !== 'number' ||
    typeof ftp.deltaWatts !== 'number'
  ) {
    return null;
  }
  const delta = ftp.deltaWatts;
  const currentFtp: DataPoint = {
    label: t('insights.data.currentFtp'),
    value: Math.round(ftp.latestFtp),
    unit: 'W',
    context: declining ? 'neutral' : 'good',
    date: daySeconds(ftp.latestDate),
  };
  const ftpChange: DataPoint = {
    label: t('insights.data.change'),
    value: `${declining ? '' : '+'}${delta}`,
    unit: 'W',
    context: declining ? 'neutral' : 'good',
  };
  const previousFtp: DataPoint = {
    label: t('insights.data.previousFtp'),
    value: Math.round(ftp.previousFtp),
    unit: 'W',
    date: daySeconds(ftp.previousDate),
  };
  return makeInsight({
    id: 'fitness_milestone-ftp',
    category: 'fitness_milestone',
    priority: candidate.priority as Insight['priority'],
    icon: 'lightning-bolt',
    iconTone: declining ? verdictRung('declined') : 'positive',
    title: t(declining ? 'insights.milestone.eftpDown' : 'insights.milestone.eftpUp'),
    subtitle: t('insights.milestone.powerSource'),
    line: t('insights.line.eftp', {
      change: printedValue(ftpChange),
      current: printedValue(currentFtp),
      previous: previousWithDay(previousFtp),
    }),
    navigationTarget: fitnessTarget({ date: dayOf(ftp.latestDate) }),
    timestamp: now,
    confidence: candidate.confidence ?? null,
    meta: {
      sourceTimestamp: candidate.sourceDate * 1000,
      comparisonKind: 'self',
      fitnessMetric: 'power',
    },
    supportingData: {
      ...sparkline(
        ftp.history,
        t('insights.data.ftpHistory'),
        fitnessTarget({ date: dayOf(ftp.latestDate) }),
        {
          mark: historySpan(ftp.previousDate, ftp.latestDate),
          format: formatPower,
        }
      ),
      trend: {
        direction: declining ? 'down' : 'up',
        verdict: declining ? 'declined' : 'improved',
      },
      hero: currentFtp,
      change: ftpChange,
      dataPoints: [currentFtp, previousFtp, ftpChange],
    },
    methodology: {
      description: t('insights.methodology.ftpEstimation'),
    },
  });
}

/**
 * A milestone the engine decided: eFTP, running critical speed or swimming
 * CSS moved past its threshold. The engine decides whether the move is worth
 * saying, and this words it from the step the bundle carries.
 */
export function fitnessMilestoneInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const { t, now } = context;
  const isMetric = context.isMetric ?? true;
  const fitness = context.fitness;
  switch (candidate.key) {
    case 'fitness_milestone.eftp_up':
    case 'fitness_milestone.eftp_down':
      return ftpMilestone(
        candidate,
        fitness?.ftp,
        candidate.key === 'fitness_milestone.eftp_down',
        now,
        t
      );
    case 'fitness_milestone.run_up':
    case 'fitness_milestone.run_down':
      return paceMilestone(candidate, fitness?.runPace, now, t, {
        id: 'fitness_milestone-pace',
        icon: 'run-fast',
        iconTone: 'positive',
        paceUnit: paceUnitLabel(isMetric),
        sport: 'run',
        isMetric,
        lineKey: 'insights.line.runPace',
        titleKeys: { up: 'insights.milestone.runUp', down: 'insights.milestone.runDown' },
        declining: candidate.key === 'fitness_milestone.run_down',
      });
    case 'fitness_milestone.swim_up':
    case 'fitness_milestone.swim_down':
      return paceMilestone(candidate, fitness?.swimPace, now, t, {
        id: 'fitness_milestone-swim-pace',
        icon: 'swim',
        iconTone: 'info',
        paceUnit: swimPaceUnitLabel(isMetric),
        sport: 'swim',
        isMetric,
        lineKey: 'insights.line.swimPace',
        titleKeys: { up: 'insights.milestone.swimUp', down: 'insights.milestone.swimDown' },
        declining: candidate.key === 'fitness_milestone.swim_down',
      });
    default:
      return null;
  }
}
