import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { hideNotice, showNotice } from '@/shared/ui/Notice';

import { requestSyncRefresh } from './syncRefresh';

/** A refused pull is feedback to the gesture, so it shows briefly and goes. */
const NOTICE_MS = 3000;

/** Pulls to refresh, and says when a connected source needs signing in to. */
export function useSyncRefreshNotice() {
  const { t } = useTranslation();
  const shown = useRef<number | null>(null);

  const requestRefresh = useCallback(() => {
    // The next pull answers for itself, so an earlier refusal goes whatever it says.
    if (shown.current !== null) hideNotice(shown.current);
    shown.current = requestSyncRefresh({ askForRoutes: true })
      ? showNotice({ message: t('refresh.notConfigured'), duration: NOTICE_MS })
      : null;
  }, [t]);

  return { requestRefresh };
}
