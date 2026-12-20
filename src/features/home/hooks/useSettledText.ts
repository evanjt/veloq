import { useCallback, useEffect, useState } from 'react';

/**
 * The text once it has stopped changing for `delayMs`, and a way to take it at once.
 * An empty text is taken on the next tick, so clearing the field never leaves the last
 * search on screen.
 */
export function useSettledText(text: string, delayMs: number): [string, () => void] {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    if (text === settled) return undefined;
    const timer = setTimeout(() => setSettled(text), text === '' ? 0 : delayMs);
    return () => clearTimeout(timer);
  }, [text, settled, delayMs]);
  const settleNow = useCallback(() => setSettled(text), [text]);
  return [settled, settleNow];
}
