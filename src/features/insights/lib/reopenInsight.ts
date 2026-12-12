import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';

/**
 * The insight whose sheet was left for a tab's own screen. A tab's screen cannot sit over the
 * sheet, so the sheet closes and Insights reopens it when it regains focus, once.
 */
let pending: string | undefined;

export function rememberInsightToReopen(id: string): void {
  pending = id;
}

/** The remembered insight id, forgotten as it is read. */
function takeInsightToReopen(): string | undefined {
  const id = pending;
  pending = undefined;
  return id;
}

/** Calls `onReopen` with the remembered insight id each time the screen gains focus holding one. */
export function useReopenInsightOnFocus(onReopen: (id: string) => void): void {
  useFocusEffect(
    useCallback(() => {
      const id = takeInsightToReopen();
      if (id) onReopen(id);
    }, [onReopen])
  );
}
