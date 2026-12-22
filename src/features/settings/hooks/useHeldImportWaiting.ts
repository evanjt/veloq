/**
 * The held backup that waits for its recovery key, and the two answers the athlete gives it:
 * enter the key, or discard the backup after a short confirm.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { confirmAction } from '@/shared/ui/dialog';
import {
  discardHeldImport,
  enterKeyForHeldImport,
  heldImportWaiting,
  type WaitingHeldImport,
} from '../lib/heldImport';

export function useHeldImportWaiting() {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState<WaitingHeldImport | null>(null);
  const entering = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    const next = await heldImportWaiting().catch(() => null);
    if (mounted.current) setWaiting(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  const enterKey = useCallback(async () => {
    if (entering.current) return;
    entering.current = true;
    try {
      await enterKeyForHeldImport(t);
    } finally {
      entering.current = false;
      await refresh();
    }
  }, [t, refresh]);

  const discard = useCallback(() => {
    confirmAction({
      title: t('backup.heldKeyDiscardTitle'),
      message: t('backup.heldKeyDiscardMessage'),
      confirmLabel: t('backup.discardImport'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: async () => {
        await discardHeldImport();
        await refresh();
      },
    });
  }, [t, refresh]);

  return { waiting, enterKey, discard };
}
