import React from 'react';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { FfiBackupScreenData } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { formatFullDate } from '@/shared/format/format';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';
import { settingsStyles } from './settingsStyles';

/** The fields of the engine's backup screen read that the status line prints. */
export type BackupStatus = Pick<
  FfiBackupScreenData,
  'lastBackupAt' | 'destinations' | 'sealed' | 'ridesTotal' | 'ridesBackedUp' | 'monthsPending'
>;

/**
 * The one line that says where the library stands: when the last backup ran,
 * where it went, whether it is encrypted and how many rides the destination
 * holds. The record's own stamp decides that a backup happened; rides still on
 * their way show only while a run is going, as a count beside it.
 */
function backupStatusText(
  t: TFunction,
  status: BackupStatus | undefined,
  running: boolean
): string | null {
  if (!status) return null;
  if (status.lastBackupAt === undefined) {
    return t('backup.lastBackupNever');
  }
  const date = formatFullDate(new Date(status.lastBackupAt));
  const destinations = status.destinations
    .map((destination) =>
      destination.id === 'device' ? t('backupDestinations.device') : carrierName(t, destination.id)
    )
    .join(', ');
  const parts = [
    destinations
      ? t('backup.statusBackedUp', { date, destinations })
      : t('backup.lastBackup', { date }),
  ];
  if (status.sealed) parts.push(t('backup.statusEncrypted'));
  if (status.ridesBackedUp > 0)
    parts.push(t('backup.statusRides', { count: status.ridesBackedUp }));
  if (running && status.monthsPending > 0) {
    parts.push(
      t('backup.statusUploading', { done: status.ridesBackedUp, total: status.ridesTotal })
    );
  }
  return parts.join(', ');
}

interface BackupStatusLineProps {
  status: BackupStatus | undefined;
  /** A backup run is in progress. */
  running: boolean;
  testID?: string;
}

export function BackupStatusLine({ status, running, testID }: BackupStatusLineProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const text = backupStatusText(t, status, running);
  if (text === null) return null;
  return (
    <Text
      testID={testID}
      style={[settingsStyles.actionRowText, isDark && settingsStyles.textLight]}
    >
      {text}
    </Text>
  );
}
