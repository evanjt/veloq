/**
 * The Garmin pull's status line, as the catalogue key each phase names. The
 * settings screen and the Connect page both read it, so a phase has one set of
 * words. Pure: no engine, no device formatting.
 */

/** Where a pass stands, by the name the link and the catalogue use. */
type GarminPullPhaseName = 'idle' | 'running' | 'paused' | 'done' | 'stopped';

/** Why a pass stopped, by the name the link uses. */
type GarminHaltName = 'keyRejected' | 'noActivityAccess' | 'unreachable' | 'unstorable';

/** The catalogue key of a pull's status line. */
type GarminPullKey =
  | 'garmin.pullRunning'
  | 'garmin.pullPaused'
  | 'garmin.pullDone'
  | 'garmin.pullIdle'
  | 'garmin.pullStoppedKey'
  | 'garmin.statusNoActivityAccess'
  | 'garmin.pullStoppedUnreachable'
  | 'garmin.pullStoppedStorage';

const STOPPED_KEY: Record<GarminHaltName, GarminPullKey> = {
  keyRejected: 'garmin.pullStoppedKey',
  // The connect screen's wording, so the one fact reads alike in both places.
  noActivityAccess: 'garmin.statusNoActivityAccess',
  unreachable: 'garmin.pullStoppedUnreachable',
  unstorable: 'garmin.pullStoppedStorage',
};

/**
 * The status line for a pass. A stopped pass with no reason reads as
 * unreachable, and an idle pass reads as done once its history has been walked.
 */
export function garminPullKey(
  phase: GarminPullPhaseName,
  halt: GarminHaltName | null,
  backfillDone: boolean
): GarminPullKey {
  switch (phase) {
    case 'running':
      return 'garmin.pullRunning';
    case 'paused':
      return 'garmin.pullPaused';
    case 'done':
      return 'garmin.pullDone';
    case 'stopped':
      return STOPPED_KEY[halt ?? 'unreachable'];
    default:
      return backfillDone ? 'garmin.pullDone' : 'garmin.pullIdle';
  }
}

/** The month `YYYY-MM` as the locale writes it, or the text itself when it does not parse. */
export function formatPullMonth(month: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  return date.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}
