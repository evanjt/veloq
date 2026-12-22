import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Linking, PermissionsAndroid, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { LiveStrengthSessionHandle } from '@/features/recording/hooks/useLiveStrengthSession';
import {
  followStrengthWatch,
  getStrengthWatchView,
  onStrengthWatchOutcome,
  stopStrengthWatch,
  subscribeStrengthWatch,
  takeLockedAsk,
  undoWatchPress,
  type StrengthWatchView,
} from '@/features/recording/lib/strengthWatch';
import { confirmAction } from '@/shared/ui/dialog';

// From Android 14 the service that keeps the link with the phone locked needs this grant.
const LOCKED_GRANT_FROM_SDK = 34;

export interface StrengthWatchHandle extends StrengthWatchView {
  /** Undo the last press from the watch. */
  undo: () => void;
  /** Ask for the grant that keeps the link with the phone locked. Absent when nothing is missing. */
  askLocked: (() => void) | undefined;
}

function needsLockedGrant(view: StrengthWatchView): boolean {
  return (
    view.mark != null &&
    !view.heldLocked &&
    Platform.OS === 'android' &&
    Number(Platform.Version) >= LOCKED_GRANT_FROM_SDK
  );
}

/** The live lift's watch on screen. The link outlives the screen and ends with the lift. */
export function useStrengthWatch(live: LiveStrengthSessionHandle): StrengthWatchHandle {
  const { t } = useTranslation();
  const { take } = live;
  const running = live.session != null && live.session.endedAt == null;
  const view = useSyncExternalStore(subscribeStrengthWatch, getStrengthWatchView);

  useEffect(() => {
    if (running) followStrengthWatch();
  }, [running]);

  useEffect(() => onStrengthWatchOutcome(take), [take]);

  const undo = useCallback(() => {
    const outcome = undoWatchPress();
    if (outcome) take(outcome);
  }, [take]);

  // Refused, the link still works while the screen is on, so the ask is not repeated unasked.
  const askLocked = useCallback(() => {
    confirmAction({
      title: t('strength.watch.lockedTitle'),
      message: t('strength.watch.lockedMessage'),
      confirmLabel: t('strength.watch.lockedAllow'),
      cancelLabel: t('strength.watch.lockedNotNow'),
      onConfirm: () => {
        void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)
          .then((result) => {
            if (result === PermissionsAndroid.RESULTS.GRANTED) followStrengthWatch();
            else if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)
              void Linking.openSettings();
          })
          .catch(() => {});
      },
    });
  }, [t]);

  const needsGrant = needsLockedGrant(view);
  useEffect(() => {
    if (!needsGrant || view.mark !== 'connected' || !takeLockedAsk()) return;
    void PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)
      .then((held) => {
        if (held) followStrengthWatch();
        else askLocked();
      })
      .catch(() => {});
  }, [needsGrant, view.mark, askLocked]);

  return { ...view, undo, askLocked: needsGrant ? askLocked : undefined };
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
    followStrengthWatch();
    return onStrengthWatchOutcome(take);
  }, [idle, take]);

  useEffect(
    () => () => {
      if (idleRef.current) stopStrengthWatch();
    },
    []
  );
}
