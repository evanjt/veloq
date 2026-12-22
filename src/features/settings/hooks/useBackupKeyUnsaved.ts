import { useEffect, useState } from 'react';

import { isAutoBackupEnabled } from '@/features/settings/lib/autobackup';
import { backupKey } from '@/features/settings/lib/backup/backupKey';

/**
 * Whether automatic backup is on and the recovery key is not saved. Null while
 * the key is read, and when the read fails, so a slide or line that depends on
 * it shows nothing on a guess.
 */
export function useBackupKeyUnsaved(): boolean | null {
  const [unsaved, setUnsaved] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const read = () => {
      backupKey
        .recoveryStatus()
        .then((status) => {
          if (active) setUnsaved(isAutoBackupEnabled() && !status.saved);
        })
        .catch(() => {});
    };
    read();
    const unsubscribe = backupKey.onRecoveryStatusChanged(read);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return unsaved;
}
