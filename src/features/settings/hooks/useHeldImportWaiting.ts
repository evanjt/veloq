/**
 * What waits for a recovery key, and the two answers the athlete gives it: enter the key, or
 * discard it after a short confirm. A held import waits first. Failing that, an owed restore of
 * ride packs whose record key is not held waits, since it can never resume without one.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { confirmAction } from '@/shared/ui/dialog';
import {
  discardHeldImport,
  enterKeyForHeldImport,
  heldImportWaiting,
  onHeldImportChanged,
  type WaitingHeldImport,
} from '../lib/heldImport';
import { onOwedLedgerChanged } from '../lib/backup/owedPackLedger';

/** What waits: a held import, or the owed pack restore with no key. */
interface Waiting extends WaitingHeldImport {
  kind: 'import' | 'owed';
}

async function owedWaiting(): Promise<Waiting | null> {
  // Required here: the resume reaches the engine and native key modules.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { owedRestoreWaitingOnDevice } = require('../lib/backup/owedPackResume');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const owed = await owedRestoreWaitingOnDevice();
  return owed ? { kind: 'owed', day: null, carrierId: owed.carrierId } : null;
}

export function useHeldImportWaiting() {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const entering = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    // empty-on-error: a held import that cannot be read is a banner not shown, and the next refresh asks again.
    const held = await heldImportWaiting().catch(() => null);
    const next: Waiting | null = held
      ? { kind: 'import', ...held }
      : // empty-on-error: an owed restore that cannot be read is a banner not shown, and the next refresh asks again.
        await owedWaiting().catch(() => null);
    if (mounted.current) setWaiting(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const unsubscribe = onHeldImportChanged(() => void refresh());
    const unsubscribeOwed = onOwedLedgerChanged(() => void refresh());
    return () => {
      mounted.current = false;
      unsubscribe();
      unsubscribeOwed();
    };
  }, [refresh]);

  const enterKey = useCallback(async () => {
    if (entering.current) return;
    entering.current = true;
    try {
      if (waiting?.kind === 'owed') {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        await require('../lib/backup/owedPackResume').enterKeyForOwedRestore();
      } else {
        await enterKeyForHeldImport(t);
      }
    } finally {
      entering.current = false;
      await refresh();
    }
  }, [t, refresh, waiting?.kind]);

  const discard = useCallback(() => {
    confirmAction({
      title: t('backup.heldKeyDiscardTitle'),
      message: t('backup.heldKeyDiscardMessage'),
      confirmLabel: t('backup.discardImport'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: async () => {
        if (waiting?.kind === 'owed') {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          require('../lib/backup/restorePackOffer').discardOwedRestore();
        } else {
          await discardHeldImport();
        }
        await refresh();
      },
    });
  }, [t, refresh, waiting?.kind]);

  return { waiting, enterKey, discard };
}
