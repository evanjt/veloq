import { formatDuration, formatMonthYear, formatRelativeDate } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import type { Insight, SectionPR, TFunc } from '../types';
import { makeInsight } from '../lib/insightBuilder';
import type { InsightCandidate, LocaleKey, WordingContext } from '../lib/insightCandidate';
import { sectionWithSport } from '../lib/cardSport';
import { markedActivity, sparkline } from '../lib/sparkline';
import { sectionPairKey } from '../lib/sectionIdentity';
import { TIME } from '@/shared/app/time';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { printedValue } from '../lib/printedValue';

/**
 * The moment a record was set. The engine's stored date is the one source; a
 * record without one falls back to counting whole days back from `now`.
 */
function achievedOn(pr: SectionPR, now: number): Date {
  return pr.achievedDate != null
    ? wallClockSecondsToLocalDate(pr.achievedDate)
    : new Date(now - pr.daysAgo * TIME.DAY);
}

/** A time with the section page's mark when it was projected to a gate. */
function estimatedTime(seconds: number, estimated: boolean | undefined, t: TFunc): string {
  const time = formatDuration(seconds);
  return estimated ? t('sections.estimatedValue', { value: time }) : time;
}

/** A previous best older than this is named by its month and year. */
const OLD_BEST_DAYS = 365;

/**
 * What the record beat, appended to the row: how many efforts it is the
 * fastest of, and the month and year of the earlier best once that is over a
 * year old. Each part is a translated suffix that carries its own separator.
 */
function recordContext(pr: SectionPR, now: number, t: TFunc): string {
  const efforts =
    pr.standingCount != null && pr.standingCount > 1
      ? t('insights.line.sectionPrFastestOf', { count: pr.standingCount })
      : '';
  const previous =
    pr.previousBestDate != null &&
    Math.floor(now / TIME.DAY) - Math.floor(pr.previousBestDate / 86_400) > OLD_BEST_DAYS
      ? t('insights.line.sectionPrPreviousBest', {
          month: formatMonthYear(wallClockSecondsToLocalDate(pr.previousBestDate)),
        })
      : '';
  return efforts + previous;
}

/** The locale keys a recent record card reads. */
export const SECTION_PR_WORDS: readonly LocaleKey[] = [
  { key: 'insights.data.bestTime' },
  { key: 'sections.estimatedValue' },
  { key: 'insights.sectionPr' },
  { key: 'insights.sectionWithSport' },
  { key: 'insights.sectionPrSubtitle' },
  { key: 'insights.line.sectionPrFaster' },
  { key: 'insights.line.sectionPr' },
  { key: 'insights.line.sectionPrFastestOf' },
  { key: 'insights.line.sectionPrPreviousBest' },
  { key: 'insights.data.recentEfforts' },
  { key: 'insights.data.daysAgo' },
  { key: 'insights.data.days' },
  { key: 'insights.methodology.prDetection' },
];

/**
 * The card for one recent record, or none when the bundle no longer holds the
 * record, as while sections are off.
 *
 * The engine decides which records are said and how far each is founded.
 * This words the record the candidate names, from the row the bundle carries.
 */
export function sectionPrInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const { t, now } = context;
  const pr = (context.recentPRs ?? []).find(
    (row) => row.sectionId === candidate.sectionId && row.sportType === candidate.sportType
  );
  if (!pr) return null;
  const bestTime = {
    label: t('insights.data.bestTime'),
    value: estimatedTime(pr.bestTime, pr.bestEstimated, t),
    context: 'good' as const,
  };
  return makeInsight({
    id: `section_pr-${sectionPairKey(pr.sectionId, pr.sportType)}`,
    category: 'section_pr',
    priority: candidate.priority as Insight['priority'],
    icon: 'trophy-outline',
    iconTone: 'record',
    title: t('insights.sectionPr', { name: sectionWithSport(pr.sectionName, pr.sportType, t) }),
    // The record's time is the sheet's hero and the row sentence, so the
    // subtitle carries only the day it was set.
    subtitle: t('insights.sectionPrSubtitle', {
      day: formatRelativeDate(formatLocalDate(achievedOn(pr, now))),
    }),
    // The margin only where the engine found an earlier best to beat.
    line:
      (pr.deltaSeconds != null && pr.deltaSeconds > 0
        ? t('insights.line.sectionPrFaster', {
            name: pr.sectionName,
            time: printedValue(bestTime),
            delta: formatDuration(pr.deltaSeconds),
          })
        : t('insights.line.sectionPr', {
            name: pr.sectionName,
            time: printedValue(bestTime),
          })) + recordContext(pr, now, t),
    navigationTarget: `/section/${pr.sectionId}`,
    timestamp: now,
    confidence: candidate.confidence ?? null,
    supportingData: {
      // What the card draws: the efforts the engine already held when it
      // found the record, oldest first. Nothing is derived here.
      ...sparkline(
        pr.recentEfforts,
        t('insights.data.recentEfforts'),
        `/section/${pr.sectionId}${pr.bestActivityId ? `?activityId=${encodeURIComponent(pr.bestActivityId)}` : ''}`,
        {
          kind: 'timeline',
          mark: markedActivity(pr.recentEfforts, pr.bestActivityId),
          format: formatDuration,
        }
      ),
      sections: [
        {
          sectionId: pr.sectionId,
          sectionName: pr.sectionName,
          bestTime: pr.bestTime,
          bestEstimated: pr.bestEstimated,
          // The record's sport, not the section's: the sheet's icon reads
          // this and a run on a much-ridden climb drew a bicycle.
          sportType: pr.sportType,
          traversalCount: pr.traversalCount,
          standingCount: pr.standingCount,
          percentileFaster: pr.percentileFaster,
          previousBestTime: pr.previousBestTime,
          previousBestDate: pr.previousBestDate,
          deltaSeconds: pr.deltaSeconds,
          previewPoints: pr.previewPoints,
        },
      ],
      hero: bestTime,
      dataPoints: [
        bestTime,
        {
          label: t('insights.data.daysAgo'),
          value: pr.daysAgo,
          unit: t('insights.data.days'),
        },
      ],
    },
    methodology: {
      description: t('insights.methodology.prDetection'),
    },
    meta: {
      sourceTimestamp: achievedOn(pr, now).getTime(),
      comparisonKind: 'self',
      placeName: pr.sectionName,
      sectionId: pr.sectionId,
    },
  });
}
