/**
 * The status pills with nothing to count: the device being offline, a source
 * refusing sign-in, and a sync the engine has paused and will resume on its own.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';

import { FfiSourceKind, FfiSyncErrorReason, type FfiSourceFailure } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useStoppedJobs } from '@/shared/app/stoppedJobs';
import { useIsOnline, useNetwork } from '@/shared/app/NetworkContext';
import { formatClockOrDate } from '@/shared/format/format';
import { SOURCE_NAME_KEY, syncErrorLine } from '@/shared/format/syncErrorReason';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import { FloatingPill, type StatusNotice } from './FloatingPill';

/**
 * The offline notice, from the offline reading's delay until the device comes
 * back. How long it stays out is the notice phase's to decide.
 */
export function useOfflineNotice(): StatusNotice | null {
  const { t } = useTranslation();
  const { offlineIndicator } = useNetwork();

  if (offlineIndicator === 'none') return null;

  const title = t('notice.offline');
  const detail = t('emptyState.offline.description');
  return {
    icon: 'cloud-off-outline',
    title,
    detail,
    announcement: `${title}. ${detail}`,
    testID: 'offline-pill',
  };
}

/**
 * The offline notice as a standalone pill: while the provider's indicator is
 * the pill, after the offline reading's delay and until its hold ends.
 */
export function OfflinePill() {
  const { offlineIndicator } = useNetwork();
  const notice = useOfflineNotice();

  if (offlineIndicator !== 'pill' || notice === null) return null;
  return <FloatingPill {...notice} />;
}

/**
 * The first connected source whose last run was refused its sign-in, or null
 * while every source signs in. It needs the athlete, so it folds out of the
 * jobs mark once and then rests on the mark as its error ring.
 */
export function useSignInRefused(): FfiSourceFailure | null {
  const { failed } = useSyncHealth();
  return failed.find((failure) => failure.reason === FfiSyncErrorReason.Unauthorized) ?? null;
}

/** The refused sign-in's notice, naming the source that refused it. */
export function useSignInNotice(): StatusNotice | null {
  const { t } = useTranslation();
  const refused = useSignInRefused();

  if (refused === null) return null;

  const title = syncErrorLine(t, refused.kind, refused.reason);
  return {
    icon: 'account-alert-outline',
    title,
    announcement: title,
    testID: 'sign-in-refused-pill',
  };
}

/** The notice for background jobs that ended early, while any rests stopped. */
export function useStoppedJobNotice(): StatusNotice | null {
  const { t } = useTranslation();
  const count = useStoppedJobs((s) => s.count);

  if (count === 0) return null;

  const title = t('backgroundJobs.headerStopped', { count });
  return {
    icon: 'progress-alert',
    title,
    announcement: title,
    testID: 'job-stopped-pill',
  };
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

/** The paused sync's notice, while the sync waits out its pause. */
export function usePausedNotice(): StatusNotice | null {
  const { t } = useTranslation();
  const paused = usePausedSync();

  if (paused === null) return null;

  // The title is the short word; the sentence with the source and the time is
  // spoken with it, so the athlete hears what the word leaves out.
  const title = t('notice.paused');
  const sentence = t('emptyState.syncError.paused', {
    source: t(SOURCE_NAME_KEY[paused.source ?? FfiSourceKind.Intervals]),
    time: formatClockOrDate(paused.until),
  });
  const detail = `${sentence}. ${t('emptyState.syncError.pausedDetail')}`;
  return {
    icon: 'timer-sand',
    title,
    detail,
    announcement: `${title}. ${detail}`,
    testID: 'paused-sync-pill',
  };
}

export function PausedSyncPill() {
  const notice = usePausedNotice();
  return notice === null ? null : <FloatingPill {...notice} />;
}
