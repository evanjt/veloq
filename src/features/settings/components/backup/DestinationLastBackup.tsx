import React from 'react';
import { useTranslation } from 'react-i18next';
import { Txt } from '@/shared/ui';
import { formatFullDate } from '@/shared/format/format';

/** When one destination last took a backup, or that it has not yet. */
export function DestinationLastBackup({ at, testID }: { at: number | null; testID: string }) {
  const { t } = useTranslation();
  return (
    <Txt testID={testID} role="caption" tone="secondary">
      {at === null
        ? t('backup.lastBackupNever')
        : t('backup.lastBackup', { date: formatFullDate(new Date(at)) })}
    </Txt>
  );
}
