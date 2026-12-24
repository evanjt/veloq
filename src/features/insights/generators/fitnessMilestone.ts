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
import { INSIGHTS_CONFIG, confidenceFrom } from '../lib/config';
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

function addPaceMilestoneInsight(
  insights: Insight[],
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
  }
): void {
  if (
    !pace ||
    typeof pace.latestPace !== 'number' ||
    typeof pace.previousPace !== 'number' ||
    typeof pace.gainPercent !== 'number' ||
    typeof pace.deltaSeconds !== 'number' ||
    pace.latestPace <= 0 ||
    pace.previousPace <= 0 ||
    pace.latestPace === pace.previousPace
  ) {
    return;
  }
  const latestText = options.isMetric ? pace.latestPaceMetricText : pace.latestPaceImperialText;
  const previousText = options.isMetric
    ? pace.previousPaceMetricText
    : pace.previousPaceImperialText;
  if (latestText == null || previousText == null) return;

  // The engine measured the move per kilometre or per 100 m, so both numbers
  // are read rather than derived: only the unit and the rounding are ours.
  const deltaSecs = Math.round(
    paceSecondsForUnit(pace.deltaSeconds, options.sport, options.isMetric)
  );
  const gainPercent = Math.round(pace.gainPercent);
  const declining = pace.latestPace < pace.previousPace;

  if (
    Math.sign(pace.gainPercent) !== (declining ? -1 : 1) ||
    Math.sign(pace.deltaSeconds) !== (declining ? -1 : 1) ||
    (declining && Math.abs(pace.gainPercent) < INSIGHTS_CONFIG.thresholds.minPaceDeclinePercent) ||
    // The engine's arrow is the one judge of a gain: flat is inside the trend table's deadband.
    pace.glyph === '→' ||
    deltaSecs === 0 ||
    gainPercent === 0
  )
    return;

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
  insights.push(
    makeInsight({
      id: options.id,
      category: 'fitness_milestone',
      priority: 2,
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
      // The snapshots the pace history was read from. A step measured off
      // three is a thinner claim than the same step off twenty.
      confidence: confidenceFrom('fitness_milestone', pace.sampleCount ?? 0),
      meta: {
        sourceTimestamp: dateToMs(pace.latestDate) ?? now,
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
    })
  );
}

export function generateFitnessMilestoneInsights(
  ftpTrend: FtpTrend | null,
  paceTrend: PaceTrend | null | undefined,
  swimPaceTrend: PaceTrend | null | undefined,
  now: number,
  t: TFunc,
  isMetric = true
): Insight[] {
  const insights: Insight[] = [];

  // FTP increase
  const ftp = ftpTrend;
  if (
    ftp &&
    typeof ftp.latestFtp === 'number' &&
    typeof ftp.previousFtp === 'number' &&
    typeof ftp.deltaWatts === 'number' &&
    ftp.latestFtp > 0 &&
    ftp.previousFtp > 0 &&
    ftp.latestFtp !== ftp.previousFtp
  ) {
    const delta = ftp.deltaWatts;
    const declining = ftp.latestFtp < ftp.previousFtp;
    const minChange = declining
      ? INSIGHTS_CONFIG.thresholds.minFtpDeclineWatts
      : INSIGHTS_CONFIG.thresholds.minFtpChangeWatts;
    if (Math.sign(delta) === (declining ? -1 : 1) && Math.abs(delta) >= minChange) {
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
      insights.push(
        makeInsight({
          id: 'fitness_milestone-ftp',
          category: 'fitness_milestone',
          priority: 2,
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
          confidence: confidenceFrom('fitness_milestone', ftp.sampleCount ?? 0),
          meta: {
            sourceTimestamp: dateToMs(ftp.latestDate) ?? now,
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
        })
      );
    }
  }

  addPaceMilestoneInsight(insights, paceTrend ?? null, now, t, {
    id: 'fitness_milestone-pace',
    icon: 'run-fast',
    iconTone: 'positive',
    paceUnit: paceUnitLabel(isMetric),
    sport: 'run',
    isMetric,
    lineKey: 'insights.line.runPace',
    titleKeys: { up: 'insights.milestone.runUp', down: 'insights.milestone.runDown' },
  });

  addPaceMilestoneInsight(insights, swimPaceTrend ?? null, now, t, {
    id: 'fitness_milestone-swim-pace',
    icon: 'swim',
    iconTone: 'info',
    paceUnit: swimPaceUnitLabel(isMetric),
    sport: 'swim',
    isMetric,
    lineKey: 'insights.line.swimPace',
    titleKeys: { up: 'insights.milestone.swimUp', down: 'insights.milestone.swimDown' },
  });

  return insights;
}
