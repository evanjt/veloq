import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Linking, PermissionsAndroid } from 'react-native';

import type { LiveStrengthSessionHandle } from '@/features/recording/hooks/useLiveStrengthSession';
import { applyWatchOutcome, followLiftOnWatch } from '@/features/recording/lib/liftWatch';
import {
  getStrengthWatchView,
  onStrengthWatchOutcome,
  stopStrengthWatch,
  subscribeStrengthWatch,
  undoWatchPress,
  type StrengthWatchView,
} from '@/features/recording/lib/strengthWatch';
import { useSheetOpener } from '@/shared/app/sheetRequest';

interface StrengthWatchHandle extends StrengthWatchView {
  /** Undo the last press from the watch. */
  undo: () => void;
}

/** Ask for the grant that keeps the link with the phone locked, and follow again once it is held. */
export function askNearbyGrant(): void {
  void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)
    .then((result) => {
      if (result === PermissionsAndroid.RESULTS.GRANTED) followLiftOnWatch();
      else if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) void Linking.openSettings();
    })
    .catch(() => {});
}

/**
 * The live lift's watch on screen. The link outlives the screen and ends with the lift, and what
 * the watch changes is applied by the link's owner: the screen only draws it.
 */
export function useStrengthWatch(live: LiveStrengthSessionHandle): StrengthWatchHandle {
  const { take } = live;
  const running = live.session != null && live.session.endedAt == null;
  const view = useSyncExternalStore(subscribeStrengthWatch, getStrengthWatchView);

  useEffect(() => {
    if (running) followLiftOnWatch();
  }, [running]);

  useEffect(() => onStrengthWatchOutcome(take), [take]);

  const undo = useCallback(() => {
    const outcome = undoWatchPress();
    if (!outcome) return;
    applyWatchOutcome(outcome);
    take(outcome);
  }, [take]);

  return { ...view, undo };
}

/** Opens the watch sheet, for the lift being followed or, with `lift` false, the start screen. */
export function useWatchSheet(lift: boolean): () => void {
  const open = useSheetOpener();
  return useCallback(() => {
    void open('sheets/strength-watch', { lift });
  }, [open, lift]);
}

/**
 * The start screen's watch: with no lift live the link stays up so the watch can list the start
 * entries and begin one. Leaving the screen with no lift begun lets the link go.
 */
export function useStrengthStartWatch(live: LiveStrengthSessionHandle): void {
  const { take } = live;
  const idle = live.session == null;
  const idleRef = useRef(idle);

  useEffect(() => {
    idleRef.current = idle;
  }, [idle]);

  useEffect(() => {
    if (!idle) return undefined;
    followLiftOnWatch();
    return onStrengthWatchOutcome(take);
  }, [idle, take]);

  useEffect(
    () => () => {
      if (idleRef.current) stopStrengthWatch();
    },
    []
  );
}

/**
 * A lift the watch holds paused: the link stays up and what the watch sends is drawn, so its
 * resume reaches the screen that shows the pause.
 */
export function useStrengthPausedWatch(live: LiveStrengthSessionHandle): void {
  const { take } = live;
  const paused = live.session?.watchPausedAt != null && live.session.endedAt != null;

  useEffect(() => {
    if (!paused) return undefined;
    followLiftOnWatch();
    return onStrengthWatchOutcome(take);
  }, [paused, take]);
}
