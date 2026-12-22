/**
 * Turns the auth store's expiry flag into a notice the login screen can show.
 *
 * A session ending is not a login failure. `handleSessionExpired` deletes two
 * SecureStore keys and touches nothing else, so the activities, sections and
 * settings are all still on the device and a sign-in as the same athlete
 * brings them straight back. The screen has to say so. Whether a library is
 * kept is read from the library's own id and its count, which is async with
 * the engine closed, and the athlete is the one whose session ended. A ride
 * the sign-out held for that athlete is named too, since it reopens only when
 * they sign in again.
 */

import { useCallback, useEffect, useState } from 'react';

import { useAuthStore, type SessionExpiredReason } from '@/shared/app/AuthStore';
import { readLibraryOnDevice } from '@/features/auth/lib/storedActivityCount';
import { heldRideStart, ownLibraryId } from '@/features/recording';

export interface SessionExpiryNotice {
  reason: Exclude<SessionExpiredReason, null>;
  /**
   * The athlete whose kept library a sign-in restores, or null when no library
   * is kept or nothing names them.
   */
  athleteId: string | null;
  /** When the ride held for that athlete started, or null when none is held. */
  heldRideStart: number | null;
}

/** Whether a library is on the device: its own id, or activities without one. */
async function libraryKept(): Promise<boolean> {
  const library = await readLibraryOnDevice();
  return !!library.libraryId || library.storedActivityCount > 0 || library.unreadable === true;
}

/** The notice to show, and the dismissal a fresh login failure owes it. */
export function useSessionExpiryNotice(): [SessionExpiryNotice | null, () => void] {
  const sessionExpired = useAuthStore((state) => state.sessionExpired);
  const clearSessionExpired = useAuthStore((state) => state.clearSessionExpired);
  const [notice, setNotice] = useState<SessionExpiryNotice | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (sessionExpired) {
      const reason = sessionExpired;
      const expiredAthleteId = useAuthStore.getState().expiredAthleteId;
      // The flag is consumed only once the notice is ready. Clearing it first
      // would retire this effect, and its cleanup would then cancel the very
      // lookup the notice is waiting on.
      void libraryKept().then(async (kept) => {
        const athleteId = kept ? expiredAthleteId : null;
        // The session is gone by now, but the library it ended in still owns the held ride.
        const owner = athleteId ? ownLibraryId() : null;
        const heldRide = owner ? await heldRideStart(owner) : null;
        if (cancelled) return;
        setNotice({ reason, athleteId, heldRideStart: heldRide });
        clearSessionExpired();
      });
    }

    return () => {
      cancelled = true;
    };
  }, [sessionExpired, clearSessionExpired]);

  const dismiss = useCallback(() => setNotice(null), []);

  return [notice, dismiss];
}
