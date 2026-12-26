import { useEffect } from 'react';

import { getEngine } from '@/shared/native/engine';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';

import { scheduleWidgetSnapshot } from '../lib/widgetBridge';

/**
 * Asks for a widget rewrite whenever the plan changes: an entry written here or on a linked
 * computer, or a source's planned workouts stored by a pull. The Plan widget draws the plan from
 * the snapshot alone, so without this it would keep the plan as it stood at the last sync.
 */
export function usePlanWidgetRewrite(): void {
  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    const stops = [
      engine.subscribe('calendar', () => scheduleWidgetSnapshot()),
      engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
        if (payloadKind(payload) === 'calendar') scheduleWidgetSnapshot();
      }),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, []);
}
