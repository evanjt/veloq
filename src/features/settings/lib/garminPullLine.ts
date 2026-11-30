import type { FfiGarminPull } from 'veloqrs';
import { FfiGarminHalt, FfiGarminPullPhase } from 'veloqrs';

import { formatClockAt } from '@/shared/format/format';
import {
  type GarminHaltName,
  type GarminPullKey,
  type GarminPullPhaseName,
  garminPullKey,
} from '@/shared/net/garminPullKey';

/** The pull's status as a catalogue key and the time it names. */
interface GarminPullLine {
  key: GarminPullKey;
  time: string;
}

const PHASE_NAME: Record<FfiGarminPullPhase, GarminPullPhaseName> = {
  [FfiGarminPullPhase.Idle]: 'idle',
  [FfiGarminPullPhase.Running]: 'running',
  [FfiGarminPullPhase.Paused]: 'paused',
  [FfiGarminPullPhase.Done]: 'done',
  [FfiGarminPullPhase.Stopped]: 'stopped',
};

const HALT_NAME: Record<FfiGarminHalt, GarminHaltName> = {
  [FfiGarminHalt.KeyRejected]: 'keyRejected',
  [FfiGarminHalt.Unreachable]: 'unreachable',
  [FfiGarminHalt.Unstorable]: 'unstorable',
};

/** What the row says about the pass, in the connector's words. */
export function garminPullLine(pull: FfiGarminPull, locale: string): GarminPullLine {
  const key = garminPullKey(
    PHASE_NAME[pull.phase],
    pull.halt === undefined ? null : HALT_NAME[pull.halt],
    pull.backfillDone
  );
  if (pull.phase !== FfiGarminPullPhase.Paused || pull.resumeAt === undefined) {
    return { key, time: '' };
  }
  return { key, time: formatClockAt(new Date(pull.resumeAt), locale) };
}

/** Whether the retry of given-up rides is offered: some are given up and no pass is running or paused. */
export function offersRetryGivenUp(pull: FfiGarminPull): boolean {
  return (
    pull.givenUp > 0 &&
    pull.phase !== FfiGarminPullPhase.Running &&
    pull.phase !== FfiGarminPullPhase.Paused
  );
}

/** Whether Pull now is offered: a paused or stopped pass, or an idle one with history still to walk. */
export function offersPullNow(pull: FfiGarminPull): boolean {
  switch (pull.phase) {
    case FfiGarminPullPhase.Paused:
    case FfiGarminPullPhase.Stopped:
      return true;
    case FfiGarminPullPhase.Idle:
      return !pull.backfillDone;
    default:
      return false;
  }
}
