// The insights page's reads: the settings its cards depend on and the bundle
// over the windows those settings choose, asked together. A phone without the settings read
// gets the defaults; one without the bundle read says so in the page.

import {
  INSIGHT_SETTING_KEYS,
  insightsAsk,
  insightsSettings,
  type InsightsParts,
} from './insights';
import type { ReadError } from './query';
import { localDay, plannedWindow, sourceEvents, type PlannedEvent } from './insightsPage';
import { useRead } from './useRead';
import { useMemo } from 'react';

export type InsightsRead = {
  parts: InsightsParts | undefined;
  /** Why the bundle has no answer, with nothing held. */
  error: ReadError | null;
  loading: boolean;
  retry: () => void;
};

/**
 * Both reads go out in one round. The bundle is asked with the route switch
 * on until the settings answer, and asked again only when they say it is off.
 */
export function useInsights(): InsightsRead {
  const settings = useRead('settings.get', { keys: INSIGHT_SETTING_KEYS });
  const chosen = insightsSettings(settings.data, '');
  const data = useRead('insights.data', insightsAsk(chosen));
  const held = settings.data !== undefined || data.data !== undefined;
  return {
    parts: held ? { settings: settings.data, data: data.data } : undefined,
    error: data.data === undefined ? data.error : null,
    loading: data.loading,
    retry: data.retry,
  };
}

/** How many days ahead the planned events list reaches. */
const PLANNED_DAYS = 14;

/** The planned events of the coming fortnight, asked for the day the page is on. */
export function usePlannedEvents(): { events: PlannedEvent[] | undefined } {
  const today = localDay(new Date());
  const ask = useMemo(() => plannedWindow(new Date(`${today}T12:00:00`), PLANNED_DAYS), [today]);
  const read = useRead('insights.plannedEvents', ask);
  const events = useMemo(() => read.data && sourceEvents(read.data.events), [read.data]);
  return { events };
}
