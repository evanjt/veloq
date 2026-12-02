// The live strength session as every surface reads it: the one read of
// `strength.live`, so the top bar, the strength page and the palette agree on
// whether a session runs.

import { liveNow, type LiveAnswer, type LiveNow } from './liveSession';
import { useRead, type Read } from './useRead';

/** The read of the session the phone records, shared by every view that shows it. */
export function useLiveRead(): Read<LiveAnswer> {
  return useRead('strength.live', { unused: null });
}

/** The session now, or null when none runs or the phone does not answer. */
export function useLiveNow(): LiveNow | null {
  return liveNow(useLiveRead().data);
}
