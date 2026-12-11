import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import { settings } from 'veloqrs';

import {
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
  subscribeBackupPausedForKey,
} from '@/features/settings/lib/autobackup';

/**
 * When the last backup ran, from the engine's backup screen read, once each time the screen appears. Undefined
 * until the first read, so a row cannot show `Never` for a backup it has not
 * yet looked for.
 *
 * The settings screen subscribes to eight preference stores, so it re-renders
 * on any of them, and the read underneath is an engine call holding the write
 * lock on the JavaScript thread. Focus is the right moment instead: a backup
 * is started from a screen this one pushes, so coming back is exactly when the
 * answer can have changed.
 */
export function useLastBackupTimestamp(): number | null | undefined {
  const [at, setAt] = useState<number | null | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      setAt(settings.getBackupScreenData()?.lastBackupAt ?? null);
    }, [])
  );

  return at;
}

/**
 * Whether automatic backup is on, read on focus beside the timestamp. Undefined
 * until the first read, so a row cannot show `Off` for a switch that is on.
 *
 * The switch lives on a screen this one pushes, so coming back is when it can
 * have changed.
 */
export function useAutoBackupEnabled(): boolean | undefined {
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      setEnabled(isAutoBackupEnabled());
    }, [])
  );

  return enabled;
}

/**
 * Whether automatic backup is held until the recovery key is saved. A scheduled
 * run has no screen to report to, so the settings row follows the pause as it
 * starts and lifts rather than when the screen is focused.
 */
export function useBackupPausedForKey(): boolean {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const read = () => setPaused(isBackupPausedForRecoveryKey());
    read();
    return subscribeBackupPausedForKey(read);
  }, []);

  return paused;
}
