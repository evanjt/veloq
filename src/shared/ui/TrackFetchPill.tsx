/**
 * The line that says the engine gave up on some routes' downloads.
 *
 * `SyncErrorBanner` covers the engine's own sync and `OfflinePill` a dead
 * radio. Neither covers this: the tracks are fetched outside the sync service,
 * so tracks the engine has stopped asking for leave sync health clean and every
 * banner silent. The list comes from the engine, so a download still catching
 * up, which the sync progress already shows, never raises it. It is dismissible,
 * and it comes back if the engine gives up on an activity it was not closed for.
 *
 * Retry asks the engine to download again. The engine's governor refuses a press
 * while a hold stands, and the notice then says when it lifts. The pill names
 * the activities, and a long press opens the one activity when only one is held.
 *
 * It floats as a pill in the bottom stack rather than taking the top slot and
 * pushing every screen down.
 */

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { elevation, type FfiHoldCause } from 'veloqrs';

import { useTrackFetchNoticeRefresh } from '@/features/routes/hooks/useTrackFetchNoticeRefresh';
import { failureKey, useTrackFetchNotice } from '@/features/routes/lib/trackFetchNotice';
import { navigateTo } from '@/shared/app/navigation';
import { holdKey } from '@/shared/format/downloadHold';
import { formatClockOrDate } from '@/shared/format/format';
import { FloatingPill } from './FloatingPill';

/** How many activity names the detail spells out before it counts the rest. */
const NAMES_SHOWN = 2;

/** What the last press of Retry came to, until the held list next changes. */
type Asked = { setKey: string } & (
  { kind: 'asking' } | { kind: 'held'; untilMs: number; cause: FfiHoldCause }
);

export function TrackFetchPill() {
  const { t } = useTranslation();
  useTrackFetchNoticeRefresh();
  const failedIds = useTrackFetchNotice((s) => s.failedIds);
  const failedNames = useTrackFetchNotice((s) => s.failedNames);
  const failedCount = useTrackFetchNotice((s) => s.failedCount);
  const dismissed = useTrackFetchNotice((s) => s.dismissed);
  const dismiss = useTrackFetchNotice((s) => s.dismiss);
  const [lastAsked, setAsked] = useState<Asked | null>(null);

  const setKey = failureKey(failedIds);
  // An answer belongs to the set it was given for, so a new read of the list drops it.
  const asked = lastAsked?.setKey === setKey ? lastAsked : null;

  if (failedCount === 0 || dismissed) return null;

  const retry = () => {
    try {
      const answer = elevation.retryDownloadsNow();
      if (!answer) return;
      if (answer.started) {
        setAsked({ setKey, kind: 'asking' });
      } else if (answer.heldUntilMs !== undefined && answer.heldCause !== undefined) {
        setAsked({ setKey, kind: 'held', untilMs: answer.heldUntilMs, cause: answer.heldCause });
      }
    } catch (e) {
      console.error('[Engine] retryDownloadsNow threw:', e);
    }
  };

  const title = t('emptyState.tracksMissing.title', { count: failedCount });
  const state =
    asked?.kind === 'asking'
      ? t('emptyState.tracksMissing.asking')
      : asked?.kind === 'held'
        ? t(holdKey(asked.cause), { time: formatClockOrDate(asked.untilMs) })
        : t('emptyState.tracksMissing.detail');
  const names = namesLine(t, failedNames, failedCount);
  const detail = names ? `${state} ${names}` : state;
  return (
    <FloatingPill
      icon="map-marker-alert"
      title={title}
      detail={detail}
      announcement={`${title}. ${detail}`}
      action={{
        label: t('backgroundJobs.retryNow'),
        onPress: retry,
        testID: 'track-fetch-pill-retry',
      }}
      secondaryAction={
        failedIds.length === 1
          ? {
              label: t('activitySummary.openActivity'),
              onAction: () => navigateTo(`/activity/${failedIds[0]}`),
            }
          : undefined
      }
      onDismiss={dismiss}
      testID="track-fetch-pill"
    />
  );
}

/** The activities that failed, by name: all of one or two, then the first two and a count. */
function namesLine(t: TFunction, names: readonly string[], total: number): string {
  const named = names.filter((n) => n !== '');
  const [first, second] = named;
  if (first === undefined) return '';
  if (total === 1 || second === undefined) return t('emptyState.tracksMissing.namesOne', { first });
  if (total <= NAMES_SHOWN) return t('emptyState.tracksMissing.namesTwo', { first, second });
  return t('emptyState.tracksMissing.namesMore', { first, second, count: total - NAMES_SHOWN });
}
