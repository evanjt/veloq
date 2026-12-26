/**
 * Hook to get the user's current location for proximity sorting.
 * Uses cached/last-known position first, falls back to a balanced GPS fix.
 * Reads without prompting; `requestPermission` is the tap that may prompt, and
 * says so when location is off for good rather than doing nothing.
 *
 * The fix carries the time it was taken. A fix held for the life of the process
 * sorted a travelling athlete's routes against the city they left, and only a
 * force-quit cleared it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { i18n } from '@/i18n';
import type { LatLngShort } from '@/shared/geo/distance';
import { inform } from '@/shared/ui/dialog';
import { requestForegroundFix } from './foregroundFix';
import { askForegroundLocation, readLocationGrant } from './permissions';

/**
 * How long a fix stands. Proximity sorting is coarse, so a fix is worth reusing
 * across a session's screens, but not across the ride that moved the athlete.
 */
export const LOCATION_TTL_MS = 10 * 60 * 1000;

interface Fix {
  value: LatLngShort;
  at: number;
}

let cachedFix: Fix | null = null;
let requestInFlight = false;

/** A fix nobody has taken, or one older than the window, has to be asked again. */
export function fixIsStale(fix: Fix | null, now: number): boolean {
  return fix === null || now - fix.at >= LOCATION_TTL_MS;
}

/** Test seam: the module cache outlives a render, so a test has to clear it. */
export function forgetCachedLocation(): void {
  cachedFix = null;
}

/**
 * The OS keeps its last position for as long as it likes, so the cache is only
 * trusted when it was itself taken inside the window, and the fix keeps the
 * time the OS took it rather than the time it was read.
 */
async function fetchFix(): Promise<Fix | null> {
  const last = await Location.getLastKnownPositionAsync({ maxAge: LOCATION_TTL_MS });
  if (last) {
    const now = Date.now();
    const held: Fix = {
      value: { lat: last.coords.latitude, lng: last.coords.longitude },
      at: Math.min(last.timestamp, now),
    };
    if (!fixIsStale(held, now)) return held;
  }
  const current = await requestForegroundFix(Location.Accuracy.Balanced);
  if (current === null) return null;
  return {
    value: { lat: current.latitude, lng: current.longitude },
    at: Date.now(),
  };
}

/**
 * The position the phone already holds, read without asking for the grant and
 * without starting a fix: the fix held here while it stands, else the OS's own
 * taken inside the window. Null when location is not allowed or none is held.
 */
export async function readHeldPosition(): Promise<LatLngShort | null> {
  if (!(await readLocationGrant()).granted) return null;
  const now = Date.now();
  if (cachedFix && !fixIsStale(cachedFix, now)) return cachedFix.value;
  const last = await Location.getLastKnownPositionAsync({ maxAge: LOCATION_TTL_MS });
  if (!last) return null;
  const held: Fix = {
    value: { lat: last.coords.latitude, lng: last.coords.longitude },
    at: Math.min(last.timestamp, now),
  };
  return fixIsStale(held, now) ? null : held.value;
}

/**
 * Said when permission is given and no fix came in time, so a tap on Nearby
 * that orders nothing does not look like a control that does not work.
 */
function noPositionFound(): void {
  inform({
    title: i18n.t('permissionNotice.noPositionTitle'),
    message: i18n.t('permissionNotice.noPosition'),
  });
}

export function useUserLocation(): {
  location: LatLngShort | null;
  /** When the held position was taken, epoch milliseconds, or null without one. */
  locationAt: number | null;
  isLoading: boolean;
  requestPermission: () => Promise<LatLngShort | null>;
} {
  const [shown, setShown] = useState<Fix | null>(cachedFix);
  const [isLoading, setIsLoading] = useState(cachedFix === null);
  const mountedRef = useRef(true);
  const location = shown?.value ?? null;
  const locationAt = shown?.at ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (isCancelled: () => boolean) => {
    try {
      // The grant is read on every foreground, not only when the fix is stale, so
      // a permission withdrawn in Settings clears the position at once. An
      // approximate grant is enough to sort the insights by distance.
      if (!(await readLocationGrant()).granted) {
        cachedFix = null;
        if (!isCancelled()) {
          setShown(null);
          setIsLoading(false);
        }
        return;
      }
      if (!fixIsStale(cachedFix, Date.now())) return;

      // A fix that fails to arrive keeps the one held, with the time it was taken.
      const fix = await fetchFix();
      if (!isCancelled()) {
        if (fix) {
          cachedFix = fix;
          setShown(fix);
        }
        setIsLoading(false);
      }
    } catch {
      if (!isCancelled()) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    // Deferred so the first fix does not set state inside the effect body.
    const initial = setTimeout(() => void refresh(isCancelled), 0);

    // The screen stays mounted across a backgrounding, so foreground is the one
    // moment a stale fix can be noticed without a timer.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh(isCancelled);
    });

    return () => {
      cancelled = true;
      clearTimeout(initial);
      sub.remove();
    };
  }, [refresh]);

  const requestPermission = useCallback(async (): Promise<LatLngShort | null> => {
    const held = cachedFix;
    if (held && !fixIsStale(held, Date.now())) return held.value;
    if (requestInFlight) return null;

    requestInFlight = true;
    try {
      if ((await askForegroundLocation()) !== 'granted') {
        cachedFix = null;
        if (mountedRef.current) setShown(null);
        return null;
      }

      const fix = await fetchFix();
      if (fix === null) {
        noPositionFound();
        return null;
      }
      cachedFix = fix;
      if (mountedRef.current) {
        setShown(fix);
        setIsLoading(false);
      }
      return fix.value;
    } catch {
      noPositionFound();
      return null;
    } finally {
      requestInFlight = false;
    }
  }, []);

  return { location, locationAt, isLoading, requestPermission };
}
