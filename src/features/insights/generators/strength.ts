import type { RoutePath } from '@/shared/app/navigation';
import type { Insight } from '@/types';
import { trendVerdict, verdictRung } from '@/shared/format/trend';

import {
  muscleName as nameOf,
  buildStrengthBalancePairs,
  balanceStatusLabelKey,
  formatBalanceRatio,
  formatSetCount,
  type StrengthBalancePair,
  type StrengthProgressionRecord,
  type StrengthSummary,
} from '@/features/strength/light';
import type { InsightCandidate, LocaleKey, WordingContext } from '../lib/insightCandidate';
import { HISTORY_MIN_POINTS } from '../lib/sparkline';
import { printedValue } from '../lib/printedValue';
import type { HistorySeries, InsightHistory } from '../types';
import { formatSignedPercentage } from '@/shared/format/number';

type TFunc = (key: string, params?: Record<string, string | number>) => string;

const STRENGTH_TARGET: RoutePath = '/insights?tab=strength';

function weekMark(weekly: readonly StrengthSummary[]) {
  return { date: weekly.at(-1)?.startTs ?? 0 };
}

/**
 * Weekly bars with this week marked, in the sets or sessions they count. Under the floor every card keeps there are no bars, and the card
 * states its figure instead.
 */
function weeklyBars(
  weekly: readonly StrengthSummary[],
  series: HistorySeries[]
): { history?: InsightHistory; dataTarget: RoutePath } {
  const weeks = Math.min(...series.map((s) => s.points.length));
  if (weeks < HISTORY_MIN_POINTS) return { dataTarget: STRENGTH_TARGET };
  return {
    history: {
      kind: 'bars',
      target: STRENGTH_TARGET,
      mark: weekMark(weekly),
      series,
    },
    dataTarget: STRENGTH_TARGET,
  };
}

function buildStrengthBalanceInsight(
  candidate: InsightCandidate,
  pair: StrengthBalancePair,
  weekly: readonly StrengthSummary[],
  now: number,
  t: TFunc
): Insight {
  const dominant = pair.dominantLabel ?? pair.leftLabel;
  // The pair's name already says which muscles are compared, and the ratio and
  // set counts say which side carries more, so the title is the name alone.
  const title =
    pair.status === 'one-sided'
      ? t('insights.strengthBalance.allOneSideTitle', { pair: pair.label })
      : pair.label;
  const body =
    pair.status === 'one-sided'
      ? t('insights.strengthBalance.oneSidedBody', { dominant, pair: pair.label })
      : t('insights.strengthBalance.ratioBody', {
          pair: pair.label,
          ratio: formatBalanceRatio(pair, t),
        });
  const ratio = {
    label: t('insights.strengthBalance.ratioLabel'),
    value: formatBalanceRatio(pair, t),
  };
  // The side carrying more leads, so the ratio reads as how many times the other.
  const leftLeads = pair.dominantSlug !== pair.rightSlug;
  const sides = {
    dominant: leftLeads ? pair.leftLabel : pair.rightLabel,
    other: leftLeads ? pair.rightLabel : pair.leftLabel,
    dominantSets: formatSetCount(leftLeads ? pair.leftWeightedSets : pair.rightWeightedSets),
    otherSets: formatSetCount(leftLeads ? pair.rightWeightedSets : pair.leftWeightedSets),
  };
  const line =
    pair.status === 'one-sided'
      ? t('insights.line.strengthOneSided', { ...sides, ratio: printedValue(ratio) })
      : t('insights.line.strengthBalance', { ...sides, ratio: printedValue(ratio) });

  return {
    id: `strength_balance-${pair.id}`,
    category: 'strength_balance',
    priority: candidate.priority as Insight['priority'],
    confidence: candidate.confidence ?? null,
    title,
    subtitle: `${pair.leftLabel} ${formatSetCount(pair.leftWeightedSets)} · ${pair.rightLabel} ${formatSetCount(pair.rightWeightedSets)} · ${formatBalanceRatio(pair, t)}`,
    line,
    body,
    icon: 'scale-balance',
    iconTone: pair.status === 'watch' ? 'caution' : 'negative',
    navigationTarget: '/insights?tab=strength',
    timestamp: now,
    isNew: false,
    meta: {
      sourceTimestamp: now,
      comparisonKind: 'self',
    },
    supportingData: {
      hero: ratio,
      ...weeklyBars(weekly, [
        {
          label: pair.leftLabel,
          points: weekly.map((week) => ({
            date: week.startTs ?? 0,
            value: week.balance.find((entry) => entry.id === pair.id)?.leftWeightedSets ?? 0,
          })),
        },
        {
          label: pair.rightLabel,
          points: weekly.map((week) => ({
            date: week.startTs ?? 0,
            value: week.balance.find((entry) => entry.id === pair.id)?.rightWeightedSets ?? 0,
          })),
        },
      ]),
      dataPoints: [
        {
          label: pair.leftLabel,
          value: formatSetCount(pair.leftWeightedSets),
          unit: t('strength.sets'),
        },
        {
          label: pair.rightLabel,
          value: formatSetCount(pair.rightWeightedSets),
          unit: t('strength.sets'),
        },
        {
          label: t('insights.strengthBalance.ratioLabel'),
          value: formatBalanceRatio(pair, t),
        },
        {
          label: t('insights.strengthBalance.statusLabel'),
          value: t(balanceStatusLabelKey(pair.status)),
        },
      ],
      formula: t('insights.strengthBalance.formula'),
      algorithmDescription: t('insights.strengthBalance.algorithm'),
    },
  };
}

function buildStrengthProgressionInsight(
  candidate: InsightCandidate,
  progression: StrengthProgressionRecord,
  weekly: readonly StrengthSummary[],
  monthlyWeightedSets: number,
  now: number,
  t: TFunc
): Insight | null {
  // The engine's trend is the verdict on the change, and it is not re-tested here.
  if (progression.trend === 'flat') return null;

  // Weekly sets move with no judgement: the arrow points, the colour stays neutral.
  const verdict = trendVerdict('weekSets', progression.trend);
  const muscleSlug = progression.muscleSlug;
  const muscleName = nameOf(muscleSlug, t);
  const title =
    progression.trend === 'up'
      ? t('insights.strengthProgression.volumeUpTitle', { muscle: muscleName })
      : t('insights.strengthProgression.downTitle', { muscle: muscleName });
  // Both averages whatever the baseline: a rise from zero has no percentage,
  // and the two numbers are still the comparison.
  const body = t('insights.strengthProgression.shiftBody', {
    muscle: muscleName,
    from: formatSetCount(progression.baselineAverage),
    to: formatSetCount(progression.recentAverage),
  });

  // A rise from zero has no percentage, so the change is the word for a new signal.
  const change = {
    label: t('insights.strengthProgression.changeLabel'),
    value:
      progression.changePct == null
        ? t('strength.newSignal')
        : formatSignedPercentage(progression.changePct),
    context: 'neutral' as const,
  };

  const recent = {
    label: t('insights.strengthProgression.recent2Weeks'),
    value: formatSetCount(progression.recentAverage),
    unit: t('strength.sets'),
  };
  const lineValues = {
    muscle: muscleName,
    change: printedValue(change),
    from: formatSetCount(progression.baselineAverage),
    current: printedValue(recent),
  };

  return {
    id: `strength_progression-${muscleSlug}`,
    category: 'strength_progression',
    priority: candidate.priority as Insight['priority'],
    confidence: candidate.confidence ?? null,
    title,
    subtitle:
      progression.changePct == null
        ? t('strength.last4Weeks')
        : t('insights.strengthProgression.vsEarlier', {
            change: formatSignedPercentage(progression.changePct, 0),
          }),
    // A rise from zero has no percentage, so its sentence names the new signal.
    line:
      progression.changePct == null
        ? t('insights.line.strengthNewSignal', lineValues)
        : t('insights.line.strengthProgression', lineValues),
    body,
    icon: progression.trend === 'up' ? 'arm-flex-outline' : 'dumbbell',
    // Flat is not a warning. It used to share amber with a fall, so a steady
    // month read as a problem.
    iconTone: verdictRung(verdict),
    navigationTarget: '/insights?tab=strength',
    timestamp: now,
    isNew: false,
    meta: {
      sourceTimestamp: now,
      comparisonKind: 'self',
      // The engine's reading, the same rule the HRV and efficiency trends
      // are scored on, so the ranker compares like with like.
      signalDelta: candidate.signalDelta,
    },
    supportingData: {
      hero: recent,
      change,
      ...weeklyBars(weekly, [
        {
          label: t('insights.strengthProgression.sparklineLabel'),
          points: progression.weeklyWeightedSets.map((value, index) => ({
            date: weekly[index]?.startTs ?? 0,
            value,
          })),
        },
      ]),
      dataPoints: [
        {
          label: t('strength.recentAvg'),
          value: progression.recentAverage,
          unit: t('strength.sets'),
        },
        {
          label: t('strength.earlierAvg'),
          value: progression.baselineAverage,
          unit: t('strength.sets'),
        },
        {
          label: t('strength.peakWeek'),
          value: progression.peakWeightedSets,
          unit: t('strength.sets'),
        },
        {
          label: t('insights.strengthProgression.fourWeekTotal'),
          value: formatSetCount(monthlyWeightedSets),
          unit: t('strength.sets'),
        },
      ],
      // The engine's own direction, past its change threshold, judged by the
      // metric's polarity.
      trend: {
        direction: progression.trend,
        verdict,
      },
      comparisonData: {
        current: {
          label: t('insights.strengthProgression.recent2Weeks'),
          value: progression.recentAverage,
          unit: t('strength.sets'),
        },
        previous: {
          label: t('insights.strengthProgression.earlier2Weeks'),
          value: progression.baselineAverage,
          unit: t('strength.sets'),
        },
        change,
      },
      formula: t('insights.strengthProgression.formula'),
      algorithmDescription: t('insights.strengthProgression.algorithm'),
    },
  };
}

function buildStrengthSnapshotInsight(
  candidate: InsightCandidate,
  summary: StrengthSummary,
  weekly: readonly StrengthSummary[],
  now: number,
  t: TFunc
): Insight {
  const dominant = [...summary.muscleVolumes].sort((a, b) => b.weightedSets - a.weightedSets)[0];
  const dominantName = dominant ? nameOf(dominant.slug, t) : null;
  const subtitle = dominantName
    ? t('insights.strengthSnapshot.subtitleWithTop', {
        sessions: summary.activityCount,
        sets: summary.totalSets,
        muscle: dominantName,
      })
    : t('insights.strengthSnapshot.subtitle', {
        sessions: summary.activityCount,
        sets: summary.totalSets,
      });

  return {
    id: 'strength_snapshot',
    category: 'strength_progression',
    priority: candidate.priority as Insight['priority'],
    confidence: candidate.confidence ?? null,
    title: t('insights.strengthSnapshot.title', { count: summary.activityCount }),
    subtitle,
    line: t('insights.line.strengthSnapshot', {
      count: summary.activityCount,
      sets: summary.totalSets,
    }),
    body: t('insights.strengthSnapshot.body', {
      sets: summary.totalSets,
      groups: summary.muscleVolumes.length,
    }),
    icon: 'dumbbell',
    iconTone: 'neutral',
    navigationTarget: '/insights?tab=strength',
    timestamp: now,
    isNew: false,
    meta: {
      sourceTimestamp: now,
      comparisonKind: 'self',
    },
    supportingData: {
      hero: { label: t('insights.strengthSnapshot.sessionsLabel'), value: summary.activityCount },
      ...weeklyBars(weekly, [
        {
          label: t('insights.strengthSnapshot.sessionsLabel'),
          points: weekly.map((week) => ({ date: week.startTs ?? 0, value: week.activityCount })),
        },
      ]),
      dataPoints: [
        { label: t('insights.strengthSnapshot.sessionsLabel'), value: summary.activityCount },
        { label: t('insights.strengthSnapshot.setsLabel'), value: summary.totalSets },
        {
          label: t('insights.strengthSnapshot.muscleGroupsLabel'),
          value: summary.muscleVolumes.length,
        },
      ],
      formula: t('insights.strengthSnapshot.formula'),
      algorithmDescription: t('insights.strengthSnapshot.algorithm'),
    },
  };
}

/** The locale keys a strength card reads. */
export const STRENGTH_WORDS: readonly LocaleKey[] = [
  { key: 'insights.strengthBalance.allOneSideTitle' },
  { key: 'insights.strengthBalance.oneSidedBody' },
  { key: 'insights.strengthBalance.ratioBody' },
  { key: 'insights.strengthBalance.ratioLabel' },
  { key: 'insights.line.strengthOneSided' },
  { key: 'insights.line.strengthBalance' },
  { key: 'strength.sets' },
  { key: 'insights.strengthBalance.statusLabel' },
  { key: 'insights.strengthBalance.formula' },
  { key: 'insights.strengthBalance.algorithm' },
  { key: 'insights.strengthProgression.volumeUpTitle' },
  { key: 'insights.strengthProgression.downTitle' },
  { key: 'insights.strengthProgression.shiftBody' },
  { key: 'insights.strengthProgression.changeLabel' },
  { key: 'strength.newSignal' },
  { key: 'insights.strengthProgression.recent2Weeks' },
  { key: 'insights.strengthProgression.earlier2Weeks' },
  { key: 'strength.last4Weeks' },
  { key: 'insights.strengthProgression.vsEarlier' },
  { key: 'insights.line.strengthNewSignal' },
  { key: 'insights.line.strengthProgression' },
  { key: 'insights.strengthProgression.sparklineLabel' },
  { key: 'strength.recentAvg' },
  { key: 'strength.earlierAvg' },
  { key: 'strength.peakWeek' },
  { key: 'insights.strengthProgression.fourWeekTotal' },
  { key: 'insights.strengthProgression.formula' },
  { key: 'insights.strengthProgression.algorithm' },
  { key: 'insights.strengthSnapshot.subtitleWithTop' },
  { key: 'insights.strengthSnapshot.subtitle' },
  { key: 'insights.strengthSnapshot.title', plural: true },
  { key: 'insights.line.strengthSnapshot', plural: true },
  { key: 'insights.strengthSnapshot.body' },
  { key: 'insights.strengthSnapshot.sessionsLabel' },
  { key: 'insights.strengthSnapshot.setsLabel' },
  { key: 'insights.strengthSnapshot.muscleGroupsLabel' },
  { key: 'insights.strengthSnapshot.formula' },
  { key: 'insights.strengthSnapshot.algorithm' },
];

/**
 * A strength card the engine decided: the month's snapshot, the pair it names
 * or the muscle it names. The engine decides which are worth a card, and this
 * words each from the rollups the bundle carries. None with no strength work.
 */
export function strengthInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const strength = context.strength;
  if (!strength || strength.weekly.length === 0) return null;
  const { t, now } = context;
  const { monthly, weekly } = strength;
  const named = candidate.rows[0]?.id;
  if (candidate.key === 'strength.snapshot') {
    return buildStrengthSnapshotInsight(candidate, monthly, weekly, now, t);
  }
  if (candidate.category === 'strength_balance') {
    const pair = buildStrengthBalancePairs(monthly.balance, t).find((entry) => entry.id === named);
    return pair ? buildStrengthBalanceInsight(candidate, pair, weekly, now, t) : null;
  }
  const progression = strength.progressions.find((entry) => entry.muscleSlug === named);
  if (!progression) return null;
  const monthlyWeightedSets =
    monthly.muscleVolumes.find((muscle) => muscle.slug === named)?.weightedSets ?? 0;
  return buildStrengthProgressionInsight(
    candidate,
    progression,
    weekly,
    monthlyWeightedSets,
    now,
    t
  );
}
