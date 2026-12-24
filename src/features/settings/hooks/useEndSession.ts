import { useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { endSession, SessionEndError, type SessionEndStage } from '@/features/auth';
import { useUploadPermissionStore } from '@/features/recording/light';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { inform } from '@/shared/ui/dialog';

/**
 * What the athlete is told when a session end stops, by the stage it stopped at. The wipe
 * can fail with the athlete still signed in, or after the library is gone, so one line
 * for all three would be wrong for at least one of them.
 */
function failureNotice(t: TFunction, stage: SessionEndStage): { title: string; message: string } {
  switch (stage) {
    case 'wipe':
      return {
        title: t('alerts.libraryNotDeletedTitle'),
        message: t('alerts.libraryNotDeletedMessage'),
      };
    case 'signOut':
      return { title: t('alerts.notSignedOutTitle'), message: t('alerts.stillSignedInMessage') };
    default:
      return { title: t('alerts.notSignedOutTitle'), message: t('alerts.libraryDeletedMessage') };
  }
}

/**
 * The one path that ends the session, shared by every account row that signs out. `clearAll`
 * also wipes the library; a failure reports itself and leaves the session as it was.
 */
export function useEndSession() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const resetSyncDateRange = useSyncDateRange((s) => s.reset);

  return async (clearAll: boolean) => {
    try {
      await endSession(
        {
          queryClient,
          resetSyncDateRange,
          resetUploadPermission: () => useUploadPermissionStore.getState().reset(),
        },
        clearAll
      );
    } catch (error) {
      // An error raised outside the session end is read as the step the athlete chose:
      // the wipe when clearing, the sign-out otherwise.
      const stage: SessionEndStage =
        error instanceof SessionEndError ? error.stage : clearAll ? 'wipe' : 'signOut';
      inform(failureNotice(t, stage));
    }
  };
}
