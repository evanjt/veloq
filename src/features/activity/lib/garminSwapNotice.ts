import { FfiSwapOutcome } from 'veloqrs';

import type { StatusTone } from '@/shared/ui';

/** What the athlete asked for: Garmin's file in, or intervals.icu's earlier file back. */
export type GarminSwapAction = 'swap' | 'undo';

type NoticeKey =
  | 'activity.garminSwap.replaced'
  | 'activity.garminSwap.restored'
  | 'activity.garminSwap.unchanged'
  | 'activity.garminSwap.refused'
  | 'activity.garminSwap.permission'
  | 'activity.garminSwap.signedOut'
  | 'activity.garminSwap.notEligible'
  | 'activity.garminSwap.mismatch'
  | 'activity.garminSwap.inDoubt'
  | 'activity.garminSwap.garminUnavailable'
  | 'activity.garminSwap.failed'
  | 'activity.garminSwap.undoFailed';

export interface GarminSwapNotice {
  /** The locale key of the line shown under the button. */
  key: NoticeKey;
  tone: StatusTone;
  /** Whether intervals.icu's file changed, so the activity is read again. */
  rereads: boolean;
}

/** The outcome token each stop of the automatic swap stores, as the engine writes it. */
const AUTO_SWAP_STOP_OUTCOMES = new Map<string, FfiSwapOutcome>([
  ['mismatch', FfiSwapOutcome.Mismatch],
  ['refused', FfiSwapOutcome.Refused],
  ['permissionblocked', FfiSwapOutcome.PermissionBlocked],
  ['authexpired', FfiSwapOutcome.AuthExpired],
]);

/**
 * The line for why the automatic swap switched off. The stored value is the
 * engine's outcome token; a value that is not one of those tokens, such as the
 * English a row held before tokens were stored, is the failed line.
 */
export function garminAutoSwapStoppedNotice(stored: string): GarminSwapNotice {
  return garminSwapNotice(AUTO_SWAP_STOP_OUTCOMES.get(stored) ?? FfiSwapOutcome.Failed, 'swap');
}

/**
 * The line an outcome is shown as. The engine decides the outcome and this only
 * words it, so a refusal is told apart from a failure: a refusal means
 * intervals.icu would not take the file and nothing changed.
 */
export function garminSwapNotice(
  outcome: FfiSwapOutcome,
  action: GarminSwapAction
): GarminSwapNotice {
  const line = (key: NoticeKey, tone: StatusTone, rereads = false): GarminSwapNotice => ({
    key,
    tone,
    rereads,
  });
  switch (outcome) {
    case FfiSwapOutcome.Replaced:
      return line('activity.garminSwap.replaced', 'success', true);
    case FfiSwapOutcome.Restored:
      return line('activity.garminSwap.restored', 'success', true);
    case FfiSwapOutcome.Unchanged:
      return line('activity.garminSwap.unchanged', 'info');
    case FfiSwapOutcome.Refused:
      return line('activity.garminSwap.refused', 'error');
    case FfiSwapOutcome.PermissionBlocked:
      return line('activity.garminSwap.permission', 'error');
    case FfiSwapOutcome.AuthExpired:
      return line('activity.garminSwap.signedOut', 'error');
    case FfiSwapOutcome.NotEligible:
      return line('activity.garminSwap.notEligible', 'error');
    case FfiSwapOutcome.Mismatch:
      return line('activity.garminSwap.mismatch', 'error', true);
    case FfiSwapOutcome.InDoubt:
      return line('activity.garminSwap.inDoubt', 'error', true);
    case FfiSwapOutcome.GarminUnavailable:
      return line('activity.garminSwap.garminUnavailable', 'error');
    case FfiSwapOutcome.Failed:
    default:
      return line(
        action === 'undo' ? 'activity.garminSwap.undoFailed' : 'activity.garminSwap.failed',
        'error'
      );
  }
}
