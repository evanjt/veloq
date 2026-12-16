import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Speaks a rest's start and its end, once each. The end is the moment the rest
 * runs out, or the moment it is taken away if that comes first. The running
 * clock is never spoken.
 */
export function useRestAnnouncements(
  startedAt: number | undefined,
  endsAt: number | undefined,
  startMessage: string,
  endMessage: string
): void {
  const held = useRef<{ startedAt: number; over: boolean } | null>(null);
  useEffect(() => {
    const rest = held.current;
    if (startedAt == null) {
      if (rest && !rest.over) AccessibilityInfo.announceForAccessibility(endMessage);
      held.current = null;
      return undefined;
    }
    let current = rest;
    if (current?.startedAt !== startedAt) {
      current = { startedAt, over: endsAt != null && endsAt * 1000 <= Date.now() };
      held.current = current;
      AccessibilityInfo.announceForAccessibility(startMessage);
    }
    if (endsAt == null || current.over) return undefined;
    const running = current;
    const timer = setTimeout(
      () => {
        running.over = true;
        AccessibilityInfo.announceForAccessibility(endMessage);
      },
      Math.max(0, endsAt * 1000 - Date.now())
    );
    return () => clearTimeout(timer);
  }, [startedAt, endsAt, startMessage, endMessage]);
}
