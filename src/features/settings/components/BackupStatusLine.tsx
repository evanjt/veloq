import React from 'react';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { FfiBackupScope, type FfiBackupScreenData } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { textStyle } from '@/shared/ui';
import { formatFullDate } from '@/shared/format/format';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';
import { settingsStyles } from './settingsStyles';

/** The fields of the engine's backup screen read that the status line prints. */
export type BackupStatus = Pick<
  FfiBackupScreenData,
  | 'lastBackupAt'
  | 'destinations'
  | 'sealed'
  | 'ridesTotal'
  | 'ridesBackedUp'
  | 'monthsPending'
  | 'wellnessUnprotected'
  | 'scopes'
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
  // Rides are held only while the backup carries activity data.
  if (status.ridesBackedUp > 0 && status.scopes.includes(FfiBackupScope.Activity))
    parts.push(t('backup.statusRides', { count: status.ridesBackedUp }));
  if (running && status.monthsPending > 0) {
    parts.push(
      t('backup.statusUploading', { done: status.ridesBackedUp, total: status.ridesTotal })
    );
  }
  return parts.join(', ');
}

const WELLNESS_SOURCE_NAMES: Record<string, string> = {
  garmin: 'Garmin',
  health_connect: 'Health Connect',
  apple_health: 'Apple Health',
};

/**
 * The wellness days no source could give back, which the engine reads while
 * the backup holds no wellness. Null when the engine names none.
 */
export function wellnessUnprotectedText(
  t: TFunction,
  status: BackupStatus | undefined
): string | null {
  const held = status?.wellnessUnprotected ?? [];
  if (held.length === 0) return null;
  const sources = held
    .map((entry) => WELLNESS_SOURCE_NAMES[entry.source] ?? t('backup.wellnessSourceFiles'))
    .join(', ');
  const oldest = held.map((entry) => entry.oldestDate).sort()[0];
  return t('backup.wellnessUnprotected', {
    sources,
    date: formatFullDate(new Date(`${oldest}T00:00:00`)),
  });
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
  const wellness = wellnessUnprotectedText(t, status);
  const style = [textStyle('body', 'primary', isDark), settingsStyles.actionRowFill];
  return (
    <>
      <Text testID={testID} style={style}>
        {text}
      </Text>
      {wellness !== null && (
        <Text testID={testID ? `${testID}-wellness` : undefined} style={style}>
          {wellness}
        </Text>
      )}
    </>
  );
}
