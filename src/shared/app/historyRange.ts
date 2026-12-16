import { useEffect, useMemo } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FfiSourceKind, FfiSourceState, settings } from 'veloqrs';

import { useEngineRead } from '@/shared/native/useEngineSubscription';

import { HISTORY_RANGE_PARAM } from './historyRangeParam';
import { openSheet } from './sheetRequest';

export { HISTORY_RANGE_PARAM };

/**
 * Opens the activity history sheet over the screen that asked for it. Every control that offers
 * to widen the downloaded range calls this, so none of them navigates away from where the athlete
 * is.
 */
export function openHistoryRange(): void {
  void openSheet('sheets/history-range', {});
}

/**
 * Whether the sheet is offered: the library has a connected source whose history is fetched over
 * a chosen range, which is intervals.icu. Every control that opens the sheet renders only while
 * this holds. A source that needs sign-in is not connected, and a list the engine cannot give
 * offers nothing.
 */
export function useHistoryRangeOffered(): boolean {
  const readSources = useEngineRead(['settings', 'activities']);
  return useMemo(
    () =>
      readSources(() => settings.getLibrarySources())?.some(
        (source) =>
          source.kind === FfiSourceKind.Intervals && source.state === FfiSourceState.Connected
      ) ?? false,
    [readSources]
  );
}

/**
 * Settings' side of the retired history range link: a request in the query opens the sheet once
 * and is cleared, so returning to Settings does not open it again.
 */
export function useOpenHistoryRangeFromLink(): void {
  const params = useLocalSearchParams<Record<string, string | undefined>>();
  const { setParams } = useRouter();
  const requested = params[HISTORY_RANGE_PARAM] === '1';
  const offered = useHistoryRangeOffered();
  useEffect(() => {
    if (!requested || !offered) return;
    openHistoryRange();
    setParams({ [HISTORY_RANGE_PARAM]: undefined });
  }, [requested, offered, setParams]);
}
