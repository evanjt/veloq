import { useCallback, useEffect, useRef, useState } from 'react';

import type { RecordingStatus } from '../types';

/**
 * Lock state for the recording screen. The screen locks itself when a
 * recording starts so pocket and rain touches are ignored, and unlocking is
 * only possible via the slide track, or its activate action for a screen
 * reader, a switch or a keyboard.
 *
 * An idle screen opens unlocked, so its Start button is what the rider meets
 * rather than a slide in front of it. Start is the step that locks the screen.
 * A reset back to idle on a mounted screen unlocks it, so the next Start is
 * visible too. A rider who locks an idle screen gets the track back, and it
 * stays until they slide.
 *
 * Locking is deliberately tied to the start of a recording rather than to the
 * status being `recording`. Resuming sets the same status, so re-locking there
 * would throw the lock back on the moment the rider pressed resume, and with
 * auto-pause on it would do that at every traffic light while they were still
 * using the screen. An unlock the rider asked for survives until they lock it
 * again or start a new recording. A screen mounted on a session already under
 * way, at `recording`, `paused` or `stopped`, starts locked.
 */
export function useRecordingLock(status: RecordingStatus) {
  const [isLocked, setIsLocked] = useState(status !== 'idle');
  const previousStatus = useRef<RecordingStatus>(status);

  useEffect(() => {
    // A reset session reads `idle`, so a screen still mounted across a reset
    // starts its next recording from `idle` as well as from `stopped`.
    const wasOver = previousStatus.current === 'stopped' || previousStatus.current === 'idle';
    const startedRecording = wasOver && status === 'recording';
    const becameIdle = status === 'idle' && previousStatus.current !== 'idle';
    previousStatus.current = status;
    if (startedRecording) setIsLocked(true);
    if (becameIdle) setIsLocked(false);
  }, [status]);

  const lock = useCallback(() => setIsLocked(true), []);
  const unlock = useCallback(() => setIsLocked(false), []);

  return { isLocked, lock, unlock };
}
