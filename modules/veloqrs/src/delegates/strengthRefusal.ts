/**
 * Why a strength file was refused, as a plain object with the place at fault.
 */

import { FfiStrengthDocumentRefusal_Tags } from '../generated/veloqrs';
import type { FfiStrengthDocumentRefusal } from '../generated/veloqrs';

export type StrengthRefusal =
  | {
      reason:
        | 'unreadable'
        | 'unknownFormat'
        | 'newerVersion'
        | 'noSets'
        | 'multiWeekProgram'
        | 'planNotDone'
        | 'notStrength'
        | 'activityFile';
    }
  | { reason: 'missingColumn' | 'outOfRange'; column: string; row?: number | undefined }
  | { reason: 'unknownExercise' | 'badRepeat'; row: number }
  | { reason: 'unmatchedExercise'; name: string }
  | { reason: 'tooManySteps'; limit: number };

export function strengthRefusal(refusal: FfiStrengthDocumentRefusal): StrengthRefusal {
  switch (refusal.tag) {
    case FfiStrengthDocumentRefusal_Tags.Unreadable:
      return { reason: 'unreadable' };
    case FfiStrengthDocumentRefusal_Tags.UnknownFormat:
      return { reason: 'unknownFormat' };
    case FfiStrengthDocumentRefusal_Tags.NewerVersion:
      return { reason: 'newerVersion' };
    case FfiStrengthDocumentRefusal_Tags.MissingColumn:
      return { reason: 'missingColumn', column: refusal.inner.column, row: refusal.inner.row };
    case FfiStrengthDocumentRefusal_Tags.OutOfRange:
      return { reason: 'outOfRange', column: refusal.inner.column, row: refusal.inner.row };
    case FfiStrengthDocumentRefusal_Tags.UnknownExercise:
      return { reason: 'unknownExercise', row: refusal.inner.row };
    case FfiStrengthDocumentRefusal_Tags.NoSets:
      return { reason: 'noSets' };
    case FfiStrengthDocumentRefusal_Tags.UnmatchedExercise:
      return { reason: 'unmatchedExercise', name: refusal.inner.name };
    case FfiStrengthDocumentRefusal_Tags.MultiWeekProgram:
      return { reason: 'multiWeekProgram' };
    case FfiStrengthDocumentRefusal_Tags.PlanNotDone:
      return { reason: 'planNotDone' };
    case FfiStrengthDocumentRefusal_Tags.BadRepeat:
      return { reason: 'badRepeat', row: refusal.inner.row };
    case FfiStrengthDocumentRefusal_Tags.ActivityFile:
      return { reason: 'activityFile' };
    case FfiStrengthDocumentRefusal_Tags.TooManySteps:
      return { reason: 'tooManySteps', limit: refusal.inner.limit };
    default:
      return { reason: 'notStrength' };
  }
}
