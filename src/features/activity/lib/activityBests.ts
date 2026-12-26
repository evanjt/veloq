import type { TFunction } from 'i18next';
import type { FfiActivityBest } from 'veloqrs';
import { FfiBestEffortKind } from 'veloqrs';
import { bestEffortCheckpointLabel, bestEffortDisplay } from '@/features/fitness/light';
import { formatDecimal } from '@/shared/format';
import { M_TO_FT, formatFullDate } from '@/shared/format/format';
import { ABSENT } from '@/shared/format/absent';

/** The race distances the engine names, in metres, as `persistence/screens/bests.rs` lists them. */
const NAMED_DISTANCES: readonly (readonly [number, FfiBestEffortKind])[] = [
  [1609.34, FfiBestEffortKind.Mile],
  [21097.5, FfiBestEffortKind.HalfMarathon],
  [42195, FfiBestEffortKind.Marathon],
];

const SPORT_OF: Record<string, 'Cycling' | 'Running' | 'Swimming'> = {
  Ride: 'Cycling',
  Run: 'Running',
  Swim: 'Swimming',
};

/** What one line of the Best efforts card says about a holder's end, as a key and its fields. */
interface ActivityBestRow {
  key: string;
  /** The checkpoint, such as `20 min` or `5 km`, and the figure beside it. */
  label: string;
  figure: string;
  /** The period, and whether the activity holds it still or gave it up. */
  status: string;
  /** The activity that took the best over; absent when it is removed or the library lost it. */
  nextActivityId: string | null;
}

function checkpointLabel(best: FfiActivityBest, t: TFunction): string {
  if (best.kind === 'pace') {
    const named = NAMED_DISTANCES.find(([metres]) => Math.abs(metres - best.checkpoint) < 1);
    return bestEffortCheckpointLabel(
      { kind: named?.[1] ?? FfiBestEffortKind.Distance, checkpoint: best.checkpoint },
      t
    );
  }
  return bestEffortCheckpointLabel(
    { kind: FfiBestEffortKind.Duration, checkpoint: best.checkpoint },
    t
  );
}

/** A figure in the unit its kind keeps: watts, a finish time, or climbing rate in the athlete's units. */
function bestFigureText(
  best: Pick<FfiActivityBest, 'kind' | 'sport'>,
  figure: number,
  t: TFunction,
  isMetric: boolean
): string {
  if (!Number.isFinite(figure)) return ABSENT;
  if (best.kind === 'climb') {
    return isMetric
      ? `${formatDecimal(figure, 0)} ${t('units.metresPerHour')}`
      : `${formatDecimal(figure * M_TO_FT, 0)} ${t('units.feetPerHour')}`;
  }
  const sport = best.kind === 'pace' ? (SPORT_OF[best.sport] ?? 'Running') : 'Cycling';
  return bestEffortDisplay(
    { value: figure, time: figure, wattsPerKg: null, paceMetricText: null, paceImperialText: null },
    sport,
    t('units.watts'),
    t('units.wattsPerKg'),
    isMetric
  ).lead;
}

function dayText(epochSeconds: number): string {
  // true-instant: when Veloq noticed a change
  return formatFullDate(new Date(epochSeconds * 1000)); // true-instant: a noticed-at time
}

/** Where a best stands: held still, or until a day and why it was given up. */
function statusText(best: FfiActivityBest, t: TFunction, isMetric: boolean): string {
  const period = t(
    best.days === 0 ? 'activityDetail.bestHeld.allTime' : 'activityDetail.bestHeld.oneYear'
  );
  if (best.until == null || best.reason == null) {
    // A first recorded holder has no `since`, and no day is claimed for it.
    return best.since == null
      ? t('activityDetail.bestHeld.stillHeld', { period })
      : t('activityDetail.bestHeld.heldSince', { period, day: dayText(best.since) });
  }
  const day = dayText(best.until);
  switch (best.reason) {
    case 'beaten': {
      if (best.nextName == null) return t('activityDetail.bestHeld.beatenGone', { period, day });
      const figure =
        best.nextFigure == null ? '' : `, ${bestFigureText(best, best.nextFigure, t, isMetric)}`;
      return t('activityDetail.bestHeld.beaten', { period, day, by: `${best.nextName}${figure}` });
    }
    case 'removed':
      return t('activityDetail.bestHeld.removed', { period, day });
    case 'source_changed':
      return t('activityDetail.bestHeld.sourceChanged', { period, day });
    case 'aged_out':
      return t('activityDetail.bestHeld.agedOut', { period, day });
    default:
      return t('activityDetail.bestHeld.stillHeld', { period });
  }
}

/** The card's rows, in the order the engine gave them (all time first). */
export function activityBestRows(
  bests: readonly FfiActivityBest[],
  t: TFunction,
  isMetric: boolean
): ActivityBestRow[] {
  return bests.map((best) => ({
    key: `${best.kind}:${best.sport}:${best.checkpoint}:${best.days}`,
    label: checkpointLabel(best, t),
    figure: bestFigureText(best, best.figure, t, isMetric),
    status: statusText(best, t, isMetric),
    // Only a beaten best opens its next holder, and only while the library still holds it.
    nextActivityId:
      best.reason === 'beaten' && best.nextName != null ? (best.nextActivityId ?? null) : null,
  }));
}
