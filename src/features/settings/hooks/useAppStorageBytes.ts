import { useCallback, useSyncExternalStore } from 'react';
import { useFocusEffect } from 'expo-router';

import { getAppStorageSize } from '@/shared/storage/librarySize';

/** The app's total as the platform last reported it, zero before any answer. */
let totalBytes = 0;
let latestRead = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): number {
  return totalBytes;
}

/**
 * Reads the total again. A read is dropped when a later read has started, so
 * the figure never steps back to an earlier answer.
 */
async function refreshAppStorage(): Promise<void> {
  const read = ++latestRead;
  const size = await getAppStorageSize();
  if (read !== latestRead) return;
  totalBytes = size;
  listeners.forEach((listener) => listener());
}

/** Puts the shared total back to its state before any read. */
export function resetAppStorageBytes(): void {
  totalBytes = 0;
  latestRead = 0;
  listeners.forEach((listener) => listener());
}

/**
 * The app's total and a function that reads it again, shared by every caller:
 * the settings hub row and the Storage headline both take it from here, so they
 * print one figure, the one the read that answered last reported.
 */
export function useAppStorageTotal(): { bytes: number; refresh: () => Promise<void> } {
  const bytes = useSyncExternalStore(subscribe, snapshot, snapshot);
  return { bytes, refresh: refreshAppStorage };
}

/**
 * The app's total storage, read each time the screen is focused. The figure is
 * the one the Storage screen headline prints. Zero before the first answer.
 *
 * The hub stays mounted while the Storage screen is open above it, and the
 * total moves with the cache, so a read at mount alone leaves the row showing
 * the figure from before. Coming back is when it can have changed.
 */
export function useAppStorageBytes(): number {
  const { bytes, refresh } = useAppStorageTotal();

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  return bytes;
}
