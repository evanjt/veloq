/**
 * What each feed ask reads to say whether it has something to ask, held in one
 * place so the feed can report them all and mount only the card the session's
 * one ask names. A card holds no part in choosing: it draws what it is given.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import {
  useArchivedRetiredCount,
  useCutoverSummary,
  CUTOVER_FAILURE_KEYS,
} from '@/features/routes';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useSupportStore } from '@/shared/app/SupportStore';
import { sourceFor } from '@/shared/app/source';

import { backupMovedNoticeDue, subscribeBackupMovedNotice } from '../lib/autobackup';
import { useSurfaceShown } from '../lib/experimental';
import { setupSlidesAnswerable, tourOffer, type TourOffer } from '../lib/tour/tourOffer';
import type { LaunchAsk } from '../lib/launchSurfaces';
import { getTutorialSetupSlides } from '../components/whatsNew/slides';
import { useNotificationPreferences } from '../stores/NotificationPreferencesStore';
import { useNotificationPrompt } from '../stores/NotificationPromptStore';
import { useWhatsNewStore } from '../stores/WhatsNewStore';
import { useUsesGarmin } from './useGarminOffer';
import { useDaysOfUse, useLaunchSurfaces, useQuietPeriod } from './useLaunchSurfaces';
import { useStreamBackfill } from './useStreamBackfill';

/** The feed's tour offer, or null where it has nothing to offer. */
export function useTourOffer(): TourOffer | null {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const authMethod = useAuthStore((s) => s.authMethod);
  const isLoaded = useWhatsNewStore((s) => s.isLoaded);
  const lastSeenVersion = useWhatsNewStore((s) => s.lastSeenVersion);
  const record = useWhatsNewStore((s) => s.tourOffer);
  const settledThisSession = useWhatsNewStore((s) => s.tourOfferSettled);
  const quiet = useQuietPeriod();
  const usesGarmin = useUsesGarmin();
  const shown = useSurfaceShown();

  return isLoaded
    ? tourOffer({
        // Demo is not a sign-in: taking the tour there would mark it seen before the first real one.
        tourEligible: isAuthenticated && !isDemoMode,
        lastSeenVersion,
        record,
        settledThisSession,
        tourSetupSlides: setupSlidesAnswerable(getTutorialSetupSlides(shown), {
          push: sourceFor({ authMethod, isDemoMode })?.can.localNotify === true,
          garmin: usesGarmin,
        }),
        unavailableSlides: usesGarmin ? [] : ['garmin'],
        quietPeriod: quiet !== false,
      })
    : null;
}

/** The sections-changed notice has a state to show and its cutover is not running or failed. */
export function useSectionsChangedEligible(): boolean {
  const total = useArchivedRetiredCount();
  const { isRunning, phase, counts, countsOwed } = useCutoverSummary();
  const state = countsOwed ? 'owed' : 'final';
  const dismissed = useWhatsNewStore((s) => s.sectionsChangedDismissed.includes(state));
  return (
    (total > 0 || counts !== null || countsOwed) &&
    !isRunning &&
    !(phase in CUTOVER_FAILURE_KEYS) &&
    !dismissed
  );
}

/** The athlete is still owed the notice that automatic backups no longer go to iCloud Drive. */
export function useBackupMovedEligible(): boolean {
  return useSyncExternalStore(subscribeBackupMovedNotice, () => backupMovedNoticeDue(Platform.OS));
}

/** Notifications are off, can arrive, and were not turned away. */
export function useNotificationsEligible(): boolean {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const authMethod = useAuthStore((s) => s.authMethod);
  const preferencesLoaded = useNotificationPreferences((s) => s.isLoaded);
  const enabled = useNotificationPreferences((s) => s.enabled);
  const promptLoaded = useNotificationPrompt((s) => s.isLoaded);
  const dismissed = useNotificationPrompt((s) => s.dismissed);
  const tourAnswer = useWhatsNewStore((s) => s.tourOffer.answers.notifications);
  const canNotify =
    isAuthenticated && sourceFor({ authMethod, isDemoMode })?.can.localNotify === true;
  return (
    canNotify &&
    preferencesLoaded &&
    promptLoaded &&
    !enabled &&
    !dismissed &&
    tourAnswer !== 'never'
  );
}

/** The support card's own timing says it is due. */
export function useSupportEligible(): boolean {
  const { firstUseDate, useDays } = useDaysOfUse();
  return useSupportStore((s) => s.isLoaded && s.shouldShow({ firstUseDate, useDays }));
}

/**
 * Reports every ask's eligibility to the session and answers which ask the
 * session holds. `garmin` is the Garmin offer's own eligibility, which the feed
 * holds so the card and the verdict read one copy of its state.
 */
export function useFeedAsk(garmin: boolean): LaunchAsk | null {
  const setAskEligible = useWhatsNewStore((s) => s.setAskEligible);
  const { awaitingConsent } = useStreamBackfill();
  const eligible: Record<Exclude<LaunchAsk, 'restore'>, boolean> = {
    backupMoved: useBackupMovedEligible(),
    sectionsChanged: useSectionsChangedEligible(),
    seriesConsent: awaitingConsent,
    tourOffer: useTourOffer() !== null,
    notifications: useNotificationsEligible(),
    garmin,
    support: useSupportEligible(),
  };
  useEffect(() => {
    for (const [ask, on] of Object.entries(eligible)) setAskEligible(ask as LaunchAsk, on);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `eligible` is rebuilt every render, so its values are the deps
  }, [setAskEligible, ...Object.values(eligible)]);
  useEffect(
    () => () => {
      for (const ask of Object.keys(eligible)) setAskEligible(ask as LaunchAsk, false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cleanup clears every ask key, which are fixed
    [setAskEligible]
  );
  return useLaunchSurfaces().ask;
}
