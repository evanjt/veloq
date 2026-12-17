/**
 * The grade-adjusted view of the performance panel: whether its segment is
 * drawn, and the chart's attempts on the engine's adjusted scale. The engine
 * works out every adjusted figure; this only joins each to its attempt.
 */

import type { ParseKeys } from 'i18next';
import { FfiGradeAdjustedWithheld, type FfiGradeAdjusted } from 'veloqrs';

import { castOffScale } from '@/shared/ffi/ffiConversions';
import type { PerformanceDataPoint } from '@/types';

/** `offered` can be chosen, `withheld` is drawn disabled, `none` has no segment. */
type GradeAdjustedSegment = 'offered' | 'withheld' | 'none';

export function gradeAdjustedSegment(
  switchedOn: boolean,
  adjusted: FfiGradeAdjusted | undefined,
  withheld: FfiGradeAdjustedWithheld | undefined
): GradeAdjustedSegment {
  if (!switchedOn) return 'none';
  if (adjusted) return 'offered';
  // A sport with no running method is offered nothing at all.
  return withheld === undefined || withheld === FfiGradeAdjustedWithheld.Sport
    ? 'none'
    : 'withheld';
}

// A function rather than a table, so loading this module reads nothing from the binding.
function withheldKey(withheld: FfiGradeAdjustedWithheld): ParseKeys | null {
  switch (withheld) {
    case FfiGradeAdjustedWithheld.Sport:
      return null;
    case FfiGradeAdjustedWithheld.TooFewAttempts:
      return 'sections.gradeAdjustedTooFew';
    case FfiGradeAdjustedWithheld.OneDirection:
      return 'sections.gradeAdjustedOneDirection';
    case FfiGradeAdjustedWithheld.NoElevation:
      return 'sections.gradeAdjustedNoElevation';
    case FfiGradeAdjustedWithheld.LowCoverage:
      return 'sections.gradeAdjustedLowCoverage';
    case FfiGradeAdjustedWithheld.TooSteep:
      return 'sections.gradeAdjustedTooSteep';
    default:
      return withheld satisfies never;
  }
}

/** The line the info button adds for the segment, null when there is no segment. */
export function gradeAdjustedInfoKey(
  switchedOn: boolean,
  adjusted: FfiGradeAdjusted | undefined,
  withheld: FfiGradeAdjustedWithheld | undefined
): ParseKeys | null {
  const segment = gradeAdjustedSegment(switchedOn, adjusted, withheld);
  if (segment === 'offered') return 'sections.gradeAdjustedMethod';
  return segment === 'withheld' && withheld !== undefined ? withheldKey(withheld) : null;
}

/**
 * The attempts the engine adjusted, each at its adjusted speed, and time on a
 * route. An attempt with no adjusted figure is left out. The gaps to a record
 * and the rank are real figures of one direction, so none is carried over.
 */
export function gradeAdjustedPoints<T extends PerformanceDataPoint>(
  points: readonly T[],
  adjusted: FfiGradeAdjusted
): T[] {
  const byLap = new Map(adjusted.attempts.map((attempt) => [attempt.lapId, attempt]));
  return points.flatMap((point) => {
    const attempt = point.isExcluded ? undefined : byLap.get(point.id);
    if (!attempt) return [];
    return [
      {
        ...point,
        speed: attempt.speed,
        speedPace: attempt.speedPace,
        sectionTime: attempt.timeSecs ?? point.sectionTime,
        offScale: castOffScale(attempt.offScale),
        recordGapSecs: undefined,
        recordGapSpeed: undefined,
        recordGapPace: undefined,
        rank: undefined,
      },
    ];
  });
}
