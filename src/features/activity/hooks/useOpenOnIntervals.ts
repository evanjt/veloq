import { useCallback } from 'react';

import { openExternal } from '@/shared/app/openExternal';
import { useSource } from '@/shared/app/source/useSource';

/**
 * The action that opens an activity's page on intervals.icu, or `undefined` when there is no page
 * to open: the source has no web links (a Garmin account), or intervals.icu has not named the
 * activity. The page is the one the engine's detail read names, never the row key.
 */
export function useOpenOnIntervals(
  intervalsId: string | null | undefined
): (() => void) | undefined {
  const links = useSource()?.links ?? null;
  const open = useCallback(() => {
    if (!intervalsId || !links) return;
    void openExternal(links.activityPage(intervalsId));
  }, [intervalsId, links]);
  return intervalsId && links ? open : undefined;
}
