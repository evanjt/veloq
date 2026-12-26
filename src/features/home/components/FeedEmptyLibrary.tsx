/**
 * What the feed shows when the library is empty and no sync is filling it.
 *
 * A first sync that stopped short used to read "No activities found" to an
 * athlete with hundreds of rides on intervals.icu. Each cause is named here
 * with the action that fills the feed: a paused sync resumes by itself, a
 * refused login needs signing in again, and a failed sync is retried. The line
 * under a failure is the engine's classified reason, the one the sync banner
 * reads. Only a sync that settled clean over nothing says the library is
 * empty, and it says where activities come from.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';

import { FfiSourceKind } from 'veloqrs';
import { useTourOnDemand } from '@/features/settings';
import { EmptyLibraryState } from '@/shared/app/source/EmptyLibraryState';
import { navigateTo } from '@/shared/app/navigation';
import { SOURCE_NAME_KEY, failureAction, syncErrorLine } from '@/shared/format/syncErrorReason';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import { EmptyState } from '@/shared/ui/EmptyState';

import type { FeedEmptyState } from '../lib/feedEmptyState';

interface FeedEmptyLibraryProps {
  state: Extract<FeedEmptyState, 'paused' | 'authExpired' | 'failed' | 'empty'>;
  /** Start the sync again. */
  onRetry: () => void;
}

export function FeedEmptyLibrary({ state, onRetry }: FeedEmptyLibraryProps) {
  const takeTour = useTourOnDemand();
  const { t } = useTranslation();
  const { failed, pausedSource } = useSyncHealth();
  const reasons = failed.map((f) => syncErrorLine(t, f.kind, f.reason));
  const reasonText = reasons.length > 0 ? reasons.join('\n') : undefined;
  // The action follows the first failed source that has one of its own.
  const garminRefused = failed.some((f) => failureAction(f) === 'garminConnector');

  switch (state) {
    case 'paused':
      return (
        <EmptyState
          icon="pause-circle-outline"
          title={t('feed.emptyLibrary.pausedTitle')}
          description={
            reasonText ??
            t('feed.emptyLibrary.pausedBody', {
              source: t(SOURCE_NAME_KEY[pausedSource ?? FfiSourceKind.Intervals]),
            })
          }
        />
      );
    case 'authExpired':
      return (
        <EmptyState
          icon="account-alert-outline"
          title={t('feed.emptyLibrary.authExpiredTitle')}
          description={t('emptyState.syncError.reason.unauthorized', {
            source: t(SOURCE_NAME_KEY[FfiSourceKind.Intervals]),
          })}
          actionLabel={t('feed.emptyLibrary.signInAgain')}
          onAction={() => navigateTo('/login')}
        />
      );
    case 'failed':
      return (
        <EmptyState
          icon="cloud-alert"
          title={t('feed.emptyLibrary.failedTitle')}
          description={reasonText ?? t('feed.emptyLibrary.failedBody')}
          actionLabel={garminRefused ? t('settings.authGarmin') : t('common.retry')}
          onAction={garminRefused ? () => navigateTo('/garmin-connector') : onRetry}
        />
      );
    case 'empty':
      return <EmptyLibraryState onTakeTour={takeTour} />;
  }
}
