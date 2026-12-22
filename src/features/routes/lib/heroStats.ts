import type { TFunction } from 'i18next';
import { formatElevation } from '@/shared/format/format';
import type { HeroStat } from '@/shared/ui/DetailHero';
import { PERIOD_LABEL_KEYS, type Period } from '@/shared/app/period';
import type { FrequentSection } from '@/types';
import { formatPercent } from '@/shared/format';

/** Which side of a section's elevation profile is shown, and how many metres it is. */
export interface SectionElevation {
  /** Metres of vertical on the chosen side, always positive */
  metres: number;
  /** Which side the figure came from */
  direction: 'gain' | 'loss';
}

/**
 * The vertical a section's header and row print, as the engine chose it
 * (`sections::shown_elevation`). Absent when the engine shows none, under 10 m or unknown.
 */
export function engineElevation(section: {
  elevationM?: number | undefined;
  elevationIsLoss?: boolean | undefined;
}): SectionElevation | undefined {
  if (section.elevationM == null) return undefined;
  return {
    metres: section.elevationM,
    direction: section.elevationIsLoss ? 'loss' : 'gain',
  };
}

/** The attempts the chart under the hero plots, and what they are narrowed to. */
export interface HeroScope {
  /** Attempts the chart plots, absent until they are read. */
  count: number | undefined;
  /** The sport the chart plots. */
  sport: string | undefined;
  /** Sports the read offers over the range, so whether the sport narrows the count. */
  sportsOffered: number;
  /** The range the count is over. */
  range: Period;
}

/**
 * The words naming what a list of attempts is narrowed to: the sport when the
 * read offers more than one, then the range when it is not every date. Empty
 * when neither narrows it.
 */
export function scopeLabels(scope: Omit<HeroScope, 'count'>, t: TFunction): string[] {
  return [
    ...(scope.sport && scope.sportsOffered > 1
      ? [t(`activityTypes.${scope.sport}`, scope.sport)]
      : []),
    ...(scope.range !== 'all' ? [t(PERIOD_LABEL_KEYS.long[scope.range])] : []),
  ];
}

/** A grade under this reads as level ground, not as a gradient worth stating. */
const MIN_AVG_GRADE_PERCENT = 1.0;

/**
 * A section's vertical as a card states it: the gain, or the loss signed for a descent, with the
 * words a screen reader says for it.
 */
export function elevationStat(
  elevation: SectionElevation,
  t: TFunction,
  isMetric = true
): HeroStat {
  const metres = formatElevation(elevation.metres, isMetric);
  return elevation.direction === 'loss'
    ? { text: `-${metres}`, label: `${t('recording.elevation')}: -${metres}` }
    : { text: metres, label: `${t('sections.elevationGain')}: ${metres}` };
}

/**
 * The grades a section's card states beside its climbing: the average grade when the section
 * climbs or descends and the ground is not level, and the steepest grade of a climb or descent.
 * Empty for flat ground. Each carries the words a screen reader says for it.
 */
export function sectionGradeStats(
  section: Pick<
    FrequentSection,
    'elevationM' | 'elevationIsLoss' | 'avgGradePercent' | 'maxGradePercent' | 'klass'
  >,
  t: TFunction
): HeroStat[] {
  const stats: HeroStat[] = [];
  if (
    engineElevation(section) &&
    section.avgGradePercent != null &&
    Math.abs(section.avgGradePercent) >= MIN_AVG_GRADE_PERCENT
  ) {
    const grade = formatPercent(section.avgGradePercent, 1);
    stats.push({ text: grade, label: `${t('sections.avgGrade')}: ${grade}` });
  }
  if (
    section.maxGradePercent != null &&
    (section.klass === 'climb' || section.klass === 'descent')
  ) {
    const steepest = t('sections.maxGradeValue', {
      grade: formatPercent(section.maxGradePercent, 1),
    });
    stats.push({ text: steepest, label: steepest });
  }
  return stats;
}
