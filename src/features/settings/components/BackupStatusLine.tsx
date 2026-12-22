import React, { useState } from 'react';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { FfiBackupScope, type FfiBackupScreenData } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { textStyle } from '@/shared/ui';
import { formatFullDate } from '@/shared/format/format';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';
import { OWED_NOTICE_AFTER_MS } from '@/features/settings/lib/autobackup/backends/errors';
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

type Destination = BackupStatus['destinations'][number];

function destinationName(t: TFunction, id: string): string {
  return id === 'device' ? t('backupDestinations.device') : carrierName(t, id);
}

/** The date of the newest copy across the places that hold one. */
function newestCopy(destinations: Destination[]): number | undefined {
  return destinations.length > 0
    ? Math.max(...destinations.map((destination) => destination.lastAt))
    : undefined;
}

/**
 * The places behind the newest copy that have gone unanswered for
 * `OWED_NOTICE_AFTER_MS`, oldest first. The newest copy is the one the main line
 * dates, so a place holding it is never listed here.
 */
function behindDestinations(destinations: Destination[], now: number): Destination[] {
  const newest = newestCopy(destinations);
  if (newest === undefined) return [];
  return destinations
    .filter(
      (destination) =>
        destination.lastAt < newest && now - destination.lastAt >= OWED_NOTICE_AFTER_MS
    )
    .sort((a, b) => a.lastAt - b.lastAt);
}

/**
 * The line that says where the library stands: when the newest copy was made
 * and the places that hold it, whether it is encrypted and how many rides the
 * destination holds. A place behind the newest copy is named on a line of its
 * own with the date it last answered. The record's own stamp decides that a
 * backup happened; rides still on their way show only while a run is going, as
 * a count beside it.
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
  const newest = newestCopy(status.destinations) ?? status.lastBackupAt;
  const date = formatFullDate(new Date(newest));
  const holders = status.destinations
    .filter((destination) => destination.lastAt === newest)
    .map((destination) => destinationName(t, destination.id))
    .join(', ');
  const parts = [
    holders
      ? t('backup.statusBackedUp', { date, destinations: holders })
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
function wellnessUnprotectedText(t: TFunction, status: BackupStatus | undefined): string | null {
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
  // Each place's age is read when the line mounts, so the line is not re-dated while it stays on screen.
  const [mountedAt] = useState(() => Date.now());
  const text = backupStatusText(t, status, running);
  if (text === null) return null;
  const behind = behindDestinations(status?.destinations ?? [], mountedAt);
  const wellness = wellnessUnprotectedText(t, status);
  const style = [textStyle('body', 'primary', isDark), settingsStyles.actionRowFill];
  return (
    <>
      <Text testID={testID} style={style}>
        {text}
      </Text>
      {behind.map((destination) => (
        <Text
          key={destination.id}
          testID={testID ? `${testID}-behind-${destination.id}` : undefined}
          style={style}
        >
          {t('backup.statusBehind', {
            destination: destinationName(t, destination.id),
            date: formatFullDate(new Date(destination.lastAt)),
          })}
        </Text>
      ))}
      {wellness !== null && (
        <Text testID={testID ? `${testID}-wellness` : undefined} style={style}>
          {wellness}
        </Text>
      )}
    </>
  );
}
