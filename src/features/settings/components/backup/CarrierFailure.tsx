import React from 'react';
import { useTranslation } from 'react-i18next';
import { Txt } from '@/shared/ui';
import { failureMessageKey, type BackupFailure } from '@/features/settings/lib/autobackup';
import { formatFullDate } from '@/shared/format/format';

/** The failure a carrier's last run left, in words the athlete can act on. */
export function CarrierFailure({
  failure,
  testID,
}: {
  failure: BackupFailure | undefined;
  testID: string;
}) {
  const { t } = useTranslation();
  if (!failure) return null;
  return (
    <Txt testID={testID} role="caption" tone="danger">
      {t('backup.lastAttemptFailed', {
        date: formatFullDate(new Date(failure.at)),
      })}
      {'\n'}
      {t(failureMessageKey(failure.kind))}
    </Txt>
  );
}
