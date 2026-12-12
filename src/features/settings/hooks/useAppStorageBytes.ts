import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';

import { useAppStorageStore } from '../stores/AppStorageStore';

/**
 * The app's total storage, read each time the screen is focused. The figure is
 * the one the Storage screen headline prints: both read the shared store, so
 * neither can show a total the other does not. Zero before the first answer.
 *
 * The hub stays mounted while the Storage screen is open above it, and the
 * total moves with the cache, so a read at mount alone leaves the row showing
 * the figure from before. Coming back is when it can have changed.
 */
export function useAppStorageBytes(): number {
  const bytes = useAppStorageStore((state) => state.bytes);
  const refresh = useAppStorageStore((state) => state.refresh);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  return bytes;
}
