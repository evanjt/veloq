/**
 * The status pills with nothing to count: the device being offline, and a sync
 * the engine has paused and will resume on its own.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';

import { FfiSourceKind } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useIsOnline, useNetwork } from '@/shared/app/NetworkContext';
import { formatClockOrDate } from '@/shared/format/format';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import { FloatingPill } from './FloatingPill';

/**
 * Shows while the provider's indicator is the pill: after the offline
 * reading's delay, until the hold ends and the badge takes over, and not a
 * render past the device coming back.
 */
export function OfflinePill() {
  const { t } = useTranslation();
  const { offlineIndicator } = useNetwork();

  if (offlineIndicator !== 'pill') return null;

  const title = t('emptyState.offline.title');
  const detail = t('emptyState.offline.description');
  return (
    <FloatingPill
      icon="cloud-off-outline"
      title={title}
      detail={detail}
      announcement={`${title}. ${detail}`}
      testID="offline-pill"
    />
  );
}

/**
 * The source that is paused and the time it resumes, while a run that ended on
 * a refusal waits for it. It asks nothing of the athlete, so it is a pill and
 * not a banner. It gives way to being offline, since no sync runs
 * offline, and draws nothing signed out or in demo mode, where there is no
 * account sync.
 */
export function usePausedSync(): { until: number; source: FfiSourceKind | null } | null {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const isOnline = useIsOnline();
  const { pausedUntilMs, pausedSource } = useSyncHealth();

  if (!isAuthenticated || isDemoMode || !isOnline || pausedUntilMs === null) return null;
  return { until: pausedUntilMs, source: pausedSource };
}

export function PausedSyncPill() {
  const { t } = useTranslation();
  const paused = usePausedSync();

  if (paused === null) return null;

  const title = t('emptyState.syncError.paused', {
    source: t(SOURCE_NAME_KEY[paused.source ?? FfiSourceKind.Intervals]),
    time: formatClockOrDate(paused.until),
  });
  const detail = t('emptyState.syncError.pausedDetail');
  return (
    <FloatingPill
      icon="timer-sand"
      title={title}
      detail={detail}
      announcement={`${title}. ${detail}`}
      testID="paused-sync-pill"
    />
  );
}
