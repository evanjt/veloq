import React, { useState } from 'react';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { FfiBackupScope, type FfiBackupScreenData } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { Button, ProgressRow, textStyle } from '@/shared/ui';
import { objectFailureId, type BackupFailure } from '@/features/settings/lib/autobackup';
import { formatFullDate } from '@/shared/format/format';
import { SOURCE_NAME_KEY, sourceKindOfWord } from '@/shared/format/syncErrorReason';
import { carrierName } from '@/features/settings/lib/backup/restorePoints';
import { OWED_NOTICE_AFTER_MS } from '@/features/settings/lib/autobackup/backends/errors';
import { settingsStyles } from './settingsStyles';

/** The fields of the engine's backup screen read that the status line prints. */
type BackupStatus = Pick<
  FfiBackupScreenData,
  | 'lastBackupAt'
  | 'destinations'
  | 'recordSealed'
  | 'ridesTotal'
  | 'ridesBackedUp'
  | 'monthsPending'
  | 'monthsTotal'
  | 'resealing'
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
 * backup happened; the months still on their way are a progress row of their
 * own, `monthsProgress`.
 */
function backupStatusText(t: TFunction, status: BackupStatus | undefined): string | null {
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
  if (status.recordSealed) parts.push(t('backup.statusEncrypted'));
  // Rides are held only while the backup carries activity data.
  if (status.ridesBackedUp > 0 && status.scopes.includes(FfiBackupScope.Activity))
    parts.push(t('backup.statusRides', { count: status.ridesBackedUp }));
  return parts.join(', ');
}

/**
 * The months every destination holds of the library's total, while some are
 * still owed: after a key change, the months sealed again under the new key.
 * Shown whether or not a run is going, since months move over several runs.
 * Before the first backup nothing is owed until a run starts.
 */
function monthsProgress(
  t: TFunction,
  status: BackupStatus | undefined,
  running: boolean
): { label: string; done: number; total: number; counts: string } | null {
  if (!status || status.monthsPending <= 0 || status.monthsTotal <= 0) return null;
  if (status.lastBackupAt === undefined && !running) return null;
  const total = status.monthsTotal;
  const done = Math.max(0, total - status.monthsPending);
  return {
    label: status.resealing ? t('backup.statusResealing') : t('backup.statusMonthsOwed'),
    done,
    total,
    counts: t('backup.statusMonthsSent', { done, total }),
  };
}

/**
 * The wellness days no source could give back, which the engine reads while
 * the backup holds no wellness. Null when the engine names none.
 */
function wellnessUnprotectedText(t: TFunction, status: BackupStatus | undefined): string | null {
  const held = status?.wellnessUnprotected ?? [];
  if (held.length === 0) return null;
  const sources = held
    .map((entry) => {
      const kind = sourceKindOfWord(entry.source);
      return kind === undefined ? t('backup.wellnessSourceFiles') : t(SOURCE_NAME_KEY[kind]);
    })
    .join(', ');
  const oldest = held.map((entry) => entry.oldestDate).sort()[0];
  return t('backup.wellnessUnprotected', {
    sources,
    date: formatFullDate(new Date(`${oldest}T00:00:00`)),
  });
}

/**
 * The destinations whose objects stopped for want of space, from the failures
 * the athlete is told about. Only a full destination is named: a failure that
 * passes on its own shows through the months count alone.
 */
function fullDestinations(failures: Record<string, BackupFailure>, status: BackupStatus): string[] {
  const ids = (status.destinations ?? []).map((destination) => destination.id);
  return Object.keys(failures)
    .filter((key) => key.endsWith(':objects') && failures[key]?.kind === 'quota')
    .map(
      (key) => ids.find((id) => objectFailureId(id) === key) ?? key.slice(0, -':objects'.length)
    );
}

interface BackupStatusLineProps {
  status: BackupStatus | undefined;
  /** The failures told to the athlete, by carrier id. */
  failures?: Record<string, BackupFailure>;
  /** Starts a run again, for a destination that was full. */
  onTryAgain?: () => void;
  /** A backup run is in progress. */
  running: boolean;
  /** Whether the months still to send are shown. Off where no destination is sending them. */
  monthsShown?: boolean;
  testID?: string;
}

export function BackupStatusLine({
  status,
  failures,
  onTryAgain,
  running,
  monthsShown = true,
  testID,
}: BackupStatusLineProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // Each place's age is read when the line mounts, so the line is not re-dated while it stays on screen.
  const [mountedAt] = useState(() => Date.now());
  const text = backupStatusText(t, status);
  if (text === null) return null;
  const behind = behindDestinations(status?.destinations ?? [], mountedAt);
  const wellness = wellnessUnprotectedText(t, status);
  const months = monthsShown ? monthsProgress(t, status, running) : null;
  const style = [textStyle('body', 'primary', isDark), settingsStyles.actionRowFill];
  const full = status && failures ? fullDestinations(failures, status) : [];
  const sent = Math.max(0, (status?.monthsTotal ?? 0) - (status?.monthsPending ?? 0));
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
      {full.map((id) => (
        <React.Fragment key={id}>
          <Text testID={testID ? `${testID}-full-${id}` : undefined} style={style}>
            {t('backup.statusDestinationFull', {
              destination: destinationName(t, id),
              done: sent,
              total: status?.monthsTotal ?? 0,
            })}
          </Text>
          {onTryAgain ? (
            <Button
              {...(testID ? { testID: `${testID}-full-${id}-retry` } : {})}
              label={t('backup.statusTryAgain')}
              variant="secondary"
              size="sm"
              onPress={onTryAgain}
            />
          ) : null}
        </React.Fragment>
      ))}
      {wellness !== null && (
        <Text testID={testID ? `${testID}-wellness` : undefined} style={style}>
          {wellness}
        </Text>
      )}
      {months !== null && (
        <ProgressRow
          label={months.label}
          done={months.done}
          total={months.total}
          counts={months.counts}
          labelStyle={textStyle('body', 'primary', isDark)}
          labelTestID={testID ? `${testID}-months-label` : undefined}
          countsTestID={testID ? `${testID}-months-counts` : undefined}
          barTestID={testID ? `${testID}-months-bar` : undefined}
        />
      )}
    </>
  );
}
