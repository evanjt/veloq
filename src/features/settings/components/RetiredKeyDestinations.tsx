import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { Txt } from '@/shared/ui';
import { readRetiredKeys } from '@/features/settings/lib/autobackup';
import { readHeldBackupKeyId } from '@/features/settings/lib/backup/backupSeal';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';

/** Names each destination still listed under a key the athlete has replaced. */
export function RetiredKeyDestinations() {
  const { t } = useTranslation();
  const readEngine = useEngineRead(['settings']);
  const names = useMemo(
    () =>
      readEngine(() => {
        const found = new Set<string>();
        for (const destinations of Object.values(readRetiredKeys(readHeldBackupKeyId()))) {
          for (const id of destinations) found.add(carrierName(t, id));
        }
        return found;
      }),
    [readEngine, t]
  );
  if (names.size === 0) return null;
  return (
    <Txt testID="recovery-key-retired-destinations" role="caption" tone="secondary">
      {t('backup.recoveryKeyRetiredDestinations', { destinations: [...names].join(', ') })}
    </Txt>
  );
}
