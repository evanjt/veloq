/**
 * The detail groups of the training load stat card: the day's fitness, fatigue
 * and form as the engine stated them, the activity's TRIMP, strain and what it
 * added to them, and the day's HRV and sleep. Each figure is listed once. Intensity is not a row: the card states it as its context.
 *
 * The form-only tile, drawn when a day has form and no load, passes no TRIMP or
 * strain and gets the same figure rows.
 */
import type { TFunction } from 'i18next';
import type { ActivityFitnessImpact } from 'veloqrs';
import type { WellnessData } from '@/types';
import { formZoneLabel } from '@/features/fitness';
import { formatSigned } from '@/shared/format';
import { formatHrv } from '@/shared/format/format';
import type { StatRow } from '../components/stats/types';

type LoadDetailRow = StatRow;

/**
 * The row for a figure only intervals.icu supplies, in a ride it served nothing for. The sheet
 * decides from the library's connection whether the row opens what intervals.icu would add.
 */
export function needsIntervalsRow(label: string, t: TFunction): StatRow {
  return { label, value: t('activity.stats.needsIntervals'), needsIntervals: true };
}

interface LoadDetailInput {
  wellness?: WellnessData | null | undefined;
  fitnessImpact?: ActivityFitnessImpact | null | undefined;
  trimp?: number | null | undefined;
  strainScore?: number | null | undefined;
  /**
   * Set for a ride intervals.icu has served nothing for, which has no strain to show,
   * since only intervals.icu supplies it. Left unset for a figure list that is not a ride.
   */
  unservedRide?: boolean | undefined;
}

/**
 * The form in the athlete's unit with its zone, or the absolute TSB when that
 * unit cannot read the day.
 */
function formRow(wellness: WellnessData | null | undefined, t: TFunction): LoadDetailRow | null {
  if (wellness?.ctl == null || wellness?.atl == null) return null;
  if (wellness.formText) {
    const zone = wellness.formZone ? `, ${formZoneLabel(wellness.formZone)}` : '';
    return { label: t('activity.stats.yourForm'), value: `${wellness.formText}${zone}` };
  }
  return wellness.tsbText ? { label: t('activity.stats.yourForm'), value: wellness.tsbText } : null;
}

/** One labelled block of rows on the stat sheet. */
interface LoadDetailGroup {
  title: string;
  rows: LoadDetailRow[];
}

const present = (rows: (LoadDetailRow | null)[]): LoadDetailRow[] =>
  rows.filter((row): row is LoadDetailRow => row !== null);

/**
 * The load stat's figures in three groups: the day's own fitness, fatigue and
 * form, what this activity added to them, and the day's HRV and sleep. A group
 * with no figure is left out. The activity's impact is one signed row each for
 * fitness, fatigue and form, in the words of the day's group.
 */
export function loadStatGroups(input: LoadDetailInput, t: TFunction): LoadDetailGroup[] {
  const { wellness, fitnessImpact, trimp, strainScore, unservedRide = false } = input;
  const day = present([
    wellness?.fitnessText != null
      ? { label: t('activity.stats.fitnessThatDay'), value: wellness.fitnessText }
      : null,
    wellness?.fatigueText != null
      ? { label: t('activity.stats.fatigueThatDay'), value: wellness.fatigueText }
      : null,
    formRow(wellness, t),
  ]);

  const thisActivity = present([
    trimp ? { label: t('activity.stats.trimp'), value: `${Math.round(trimp)}` } : null,
    strainScore
      ? { label: t('activity.stats.strain'), value: `${Math.round(strainScore)}` }
      : unservedRide
        ? needsIntervalsRow(t('activity.stats.strain'), t)
        : null,
    fitnessImpact
      ? { label: t('activity.stats.fitnessCTL'), value: formatSigned(fitnessImpact.fitness, 1) }
      : null,
    fitnessImpact
      ? { label: t('activity.stats.fatigueATL'), value: formatSigned(fitnessImpact.fatigue, 1) }
      : null,
    fitnessImpact
      ? { label: t('activity.stats.formTSB'), value: formatSigned(fitnessImpact.form, 1) }
      : null,
  ]);

  const wellnessRows = present([
    wellness?.hrv ? { label: t('metrics.hrv'), value: formatHrv(wellness.hrv) } : null,
    wellness?.sleepScore
      ? { label: t('activity.stats.sleepScore'), value: `${Math.round(wellness.sleepScore)}` }
      : null,
  ]);

  const groups: LoadDetailGroup[] = [
    { title: t('activity.stats.groupThatDay'), rows: day },
    { title: t('activity.stats.groupThisActivity'), rows: thisActivity },
    { title: t('activity.stats.groupWellness'), rows: wellnessRows },
  ];
  return groups.filter((group) => group.rows.length > 0);
}
