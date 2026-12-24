/**
 * Banner for a connected but degraded network.
 *
 * The offline banner covers a dead radio. This one covers the case that is both
 * more common and more confusing: the device is connected, the sync keeps
 * failing, and every screen just looks empty. It names the engine's error and,
 * beside it, the last time that source's data actually arrived, so missing
 * activities read as a sync problem rather than an empty account.
 *
 * The engine's classified reason picks a translated line, never its English
 * message. The message stays as the fallback for a reason a shipped build has
 * no string for, which is what an engine newer than the bundle produces.
 *
 * Every fault offers a next step. A login the engine cannot use offers to
 * sign in again, and a refused Garmin key opens the Garmin connector. A full device is the one reason the athlete can fix from
 * here, so it carries an action to the screen where space is freed. Any other
 * failure offers a retry, which asks the engine for a sync and leaves the
 * running of it to the engine: a defect that clears after an update or on its
 * own then clears without the athlete doing more.
 *
 * The banner reads the library's sum of its sources, so a rejected Garmin key
 * draws it as an intervals.icu failure does. It is one banner: each failed
 * source has a line naming it, and the actions follow the sources and their
 * reasons.
 *
 * The banner can be closed. Closing hides it for the failed sources, their
 * reasons and their own last successes it was closed on. A different set, or
 * a failed source that answers and then fails again, shows it again, so closing
 * never hides a new fault. A healthy source's sync does not reopen it.
 *
 * A source paused until a time resumes on its own. That is not a fault and
 * asks nothing of the athlete, so the paused-sync pill reports it and the
 * banner does not list it. A failed source beside it still draws.
 */

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useNetwork } from '@/shared/app/NetworkContext';
import { navigateTo } from '@/shared/app/navigation';
import { sourceKindKey } from '@/shared/app/source/sourceKindKey';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { formatDateTime } from '@/shared/format';
import { failureAction, syncErrorLine, type FailureAction } from '@/shared/format/syncErrorReason';
import { NoticeBanner, type NoticeAction } from './NoticeBanner';

function retry() {
  requestSyncRefresh();
}

export function SyncErrorBanner() {
  const { t } = useTranslation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const authMethod = useAuthStore((s) => s.authMethod);
  const { offlineIndicator } = useNetwork();
  const { failed } = useSyncHealth();
  const [closedOn, setClosedOn] = useState<string | null>(null);

  // The offline pill already owns the no-connection case, and a sync cannot
  // progress offline, so this one gives way when the pill shows and stays away while the badge
  // stands, and not before: an offline reading still inside the pill's delay
  // leaves it up. A logged-out user has no sync to report on, and the engine
  // keeps the error from the session that just ended. Demo data needs no
  // account sync.
  if (!isAuthenticated || isDemoMode || offlineIndicator !== 'none' || failed.length === 0) {
    return null;
  }

  // What a close applies to: each failed source, its reason and its own last
  // clean sync. A healthy source's sync moves none of these, so it leaves a
  // closed banner closed.
  const failure = failed.map((f) => `${f.kind}:${f.reason}:${f.lastSuccessAt ?? ''}`).join(',');
  if (closedOn === failure) return null;

  const wanted = new Set<FailureAction>(failed.map(failureAction));
  const actions: NoticeAction[] = [];
  if (wanted.has('freeSpace')) {
    actions.push({
      label: t('common.freeUpSpace'),
      onPress: () => navigateTo('/cache-settings'),
      testID: 'sync-error-free-space',
    });
  }
  if (wanted.has('signIn')) {
    actions.push({
      label: t('feed.emptyLibrary.signInAgain'),
      // A library another source keeps open holds no intervals.icu session, so
      // the login screen has nothing to return to: sign in from the source.
      onPress: () =>
        authMethod === 'files' && failed.some((f) => f.kind === FfiSourceKind.Intervals)
          ? navigateTo({
              pathname: '/source/[kind]',
              params: { kind: sourceKindKey(FfiSourceKind.Intervals) },
            })
          : navigateTo('/login'),
      testID: 'sync-error-sign-in',
    });
  }
  if (wanted.has('garminConnector')) {
    actions.push({
      label: t('settings.authGarmin'),
      onPress: () => navigateTo('/garmin-connector'),
      testID: 'sync-error-garmin-connector',
    });
  }
  if (wanted.has('sources')) {
    actions.push({
      label: t('sources.title'),
      onPress: () => navigateTo('/sources'),
      testID: 'sync-error-sources',
    });
  }
  if (wanted.has('retry')) {
    actions.push({ label: t('common.retry'), onPress: retry, testID: 'sync-error-banner-retry' });
  }

  return (
    <NoticeBanner
      slot="syncError"
      tone="error"
      icon="cloud-alert"
      title={t('emptyState.syncError.title')}
      detail={failed.flatMap((f) => [
        syncErrorLine(t, f.kind, f.reason),
        f.lastSuccessAt != null
          ? t('emptyState.syncError.lastSynced', {
              when: formatDateTime(f.lastSuccessAt * 1000),
            })
          : t('emptyState.syncError.neverSynced'),
      ])}
      actions={actions}
      onDismiss={() => setClosedOn(failure)}
      testID="sync-error-banner"
    />
  );
}
