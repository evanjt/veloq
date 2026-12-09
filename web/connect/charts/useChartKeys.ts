// The keyboard handler every zoomable chart shares: `chartKey` decides, this
// keeps the range anchor and carries the effect out.

import { useEffect, useState, type KeyboardEvent } from 'react';

import { registerShortcuts } from '../shortcuts';
import { chartKey, type IndexRange } from './scale';

export type ChartKeysConfig = {
  /** The cursor, and the call that moves it. */
  at: number | null;
  setAt: (next: number | null) => void;
  /** How many samples the cursor steps through. */
  count: number;
  onZoom?: (range: IndexRange) => void;
  onReset?: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onPick?: (index: number) => void;
};

export function useChartKeys(config: ChartKeysConfig) {
  const [anchor, setAnchor] = useState<number | null>(null);
  useEffect(
    () =>
      registerShortcuts([
        { keys: ['+'], label: 'connectPage.chart.zoomIn', group: 'page' },
        { keys: ['-'], label: 'connectPage.chart.zoomOut', group: 'page' },
      ]),
    []
  );
  const range: IndexRange | null =
    config.at === null || anchor === null
      ? null
      : { from: Math.min(anchor, config.at), to: Math.max(anchor, config.at) };
  return {
    /** The range being grown from the keyboard, null when none is. */
    range,
    clear: () => setAnchor(null),
    onKeyDown: (event: KeyboardEvent<Element>) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const result = chartKey(
        { at: config.at, anchor },
        event.key,
        event.shiftKey,
        config.count,
        config.onPick !== undefined
      );
      if (!result.handled) return;
      event.preventDefault();
      config.setAt(result.state.at);
      setAnchor(result.state.anchor);
      const effect = result.effect;
      if (effect === 'reset') config.onReset?.();
      else if (effect === 'zoomIn') config.onZoomIn?.();
      else if (effect === 'zoomOut') config.onZoomOut?.();
      else if (effect && 'zoom' in effect) {
        config.onZoom?.(effect.zoom);
        setAnchor(null);
      } else if (effect && 'pick' in effect) config.onPick?.(effect.pick);
    },
  };
}
