import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Row, Spinner, Txt } from '@/shared/ui';
import { SettingsCard } from './SettingsCard';
import { RowDivider } from '@/shared/ui/RowGroup';
import { Icon } from '@/shared/ui/Icon';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, spacing } from '@/theme';
import { inform } from '@/shared/ui/dialog';
import { describeBackupFailure } from '@/features/settings/lib/backup/backupFailure';
import { useImportDatabaseBackup } from '@/features/settings/hooks/exportIndex';
import {
  folderBackend,
  getBackupFolderName,
  useWebdavConfigState,
  icloudBackend,
  isIcloudSupported,
  isSharedBackupFolder,
  localBackend,
  webdavBackend,
  type RestoreSource,
  type BackupEntry,
} from '@/features/settings/lib/autobackup';
import {
  googleDriveBackend,
  isGoogleDriveSupported,
  loadGoogleDriveAccount,
} from '@/features/settings/lib/autobackup/backends/googleDriveBackend';
import {
  carrierName,
  listRestorePoints,
  type RestorePointCandidate,
  type RestorePointGroup,
} from '@/features/settings/lib/backup/restorePoints';
import { useRestoredPacks } from '@/features/settings/hooks/useRestoredPacks';
import { restoreBackendEntry } from '@/features/settings/lib/backup/restoreBackendEntry';
import { showRestoreNotice } from '@/features/settings/lib/backup/restoreNotice';
import { deleteActionFor } from '@/features/settings/lib/backup/deleteBackupEntry';
import { BackupEntryRow } from './BackupEntryRow';

/**
 * Every restore point the carriers list, newest first under each carrier's
 * name. A tap restores that point through the same checked path the backup
 * screen used, and the listing is read again once the restore has run.
 */
export function BackupHistoryScreen() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [groups, setGroups] = useState<RestorePointGroup[] | null>(null);
  const [setUpDestination, setSetUpDestination] = useState(false);
  const [restoringEntry, setRestoringEntry] = useState<string | null>(null);
  const [restoreGeneration, setRestoreGeneration] = useState(0);
  const restoreRunning = useRef(false);
  const { packCard, onPackOffer } = useRestoredPacks();
  const { importDatabaseBackup, importing: dbImporting } = useImportDatabaseBackup();

  const describeBackupError = useCallback(
    (error: unknown): string => {
      const described = describeBackupFailure(error);
      return described.kind === 'key' ? t(described.key) : described.message;
    },
    [t]
  );

  // A WebDAV server that settles after the screen opened is listed when it does,
  // so the list is read again then.
  const webdavSet = useWebdavConfigState().config !== null;
  useEffect(() => {
    let active = true;
    (async () => {
      const icloudSupported = isIcloudSupported();
      const driveAccount = isGoogleDriveSupported() ? await loadGoogleDriveAccount() : null;
      const candidates: RestorePointCandidate[] = [
        ...(webdavSet ? [{ backend: webdavBackend, quiet: false }] : []),
        ...(getBackupFolderName() ? [{ backend: folderBackend, quiet: false }] : []),
        ...(driveAccount ? [{ backend: googleDriveBackend, quiet: false }] : []),
        // The backups an earlier build wrote to iCloud Drive are still there, read only.
        ...(icloudSupported ? [{ backend: icloudBackend, quiet: true }] : []),
        { backend: localBackend, quiet: false },
      ];
      const listing = await listRestorePoints(candidates, { t });
      if (!active) return;
      setGroups(listing.groups);
      setSetUpDestination(listing.setUpDestination);
      if (listing.firstError) {
        inform({
          title: t('backup.notListedTitle'),
          message: describeBackupError(listing.firstError),
        });
      }
    })().catch((error: unknown) => {
      if (active) {
        inform({ title: t('backup.notListedTitle'), message: describeBackupError(error) });
      }
    });
    return () => {
      active = false;
    };
  }, [t, describeBackupError, restoreGeneration, webdavSet]);

  const handleRestoreEntry = useCallback(
    async (backend: RestoreSource, entry: BackupEntry) => {
      if (restoreRunning.current) return;
      restoreRunning.current = true;
      setRestoringEntry(entry.id);
      try {
        const outcome = await restoreBackendEntry(backend, entry, t, onPackOffer);
        if (outcome !== 'declined') showRestoreNotice(outcome, t);
      } catch (error) {
        inform({ title: t('backup.notRestoredTitle'), message: describeBackupError(error) });
      } finally {
        restoreRunning.current = false;
        setRestoringEntry(null);
        setRestoreGeneration((generation) => generation + 1);
      }
    },
    [describeBackupError, t, onPackOffer]
  );

  const handleImportBackup = useCallback(async () => {
    await importDatabaseBackup();
    setRestoreGeneration((generation) => generation + 1);
  }, [importDatabaseBackup]);

  const anyBusy = restoringEntry !== null;
  const shown = groups?.filter((group) => group.entries.length > 0) ?? [];
  const sharedFolder = isSharedBackupFolder();
  const divider = <RowDivider />;
  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <SettingsCard>
      {packCard ? <Row>{packCard}</Row> : null}
      {groups === null ? (
        <Row>
          <Spinner label={t('common.loading')} testID="backup-history-loading" />
        </Row>
      ) : null}
      {groups !== null && groups.every((group) => group.entries.length === 0) ? (
        <Row>
          {/* The iPhone's device backup cannot be read from here: the platform
              hands it back only while a new phone is set up. */}
          <Txt testID="backup-none-found" role="caption" tone="secondary">
            {setUpDestination
              ? t('backup.noBackupsAtDestination')
              : Platform.OS === 'ios'
                ? t('backup.noBrowsableDestination')
                : t('backup.noDestinationSetUp')}
          </Txt>
        </Row>
      ) : null}
      {shown.map(({ backend, entries }, index) => (
        <View key={backend.id} testID={`backup-group-${backend.id}`}>
          {index > 0 ? divider : null}
          <View style={styles.groupLabel}>
            <Txt role="caption" tone="secondary">
              {carrierName(t, backend.id)}
            </Txt>
          </View>
          {entries.map((entry) => (
            <BackupEntryRow
              key={entry.id}
              entry={entry}
              testID={`backup-entry-${backend.id}-${entry.id}`}
              onPress={() => handleRestoreEntry(backend, entry)}
              busy={restoringEntry === entry.id}
              disabled={anyBusy}
              onDelete={deleteActionFor(backend, entry, t, () =>
                setRestoreGeneration((generation) => generation + 1)
              )}
            />
          ))}
        </View>
      ))}
      {sharedFolder && groups?.some((group) => group.backend.id === 'folder') ? (
        <>
          {divider}
          {/* The media store lists only this install's own files, so the zips
              an earlier install left there are reached through the picker. */}
          <Row testID="backup-shared-folder-hint">
            <Icon name="information-outline" size={iconSize.lg} color={iconColor} />
            <View style={styles.fill}>
              <Txt role="caption" tone="secondary">
                {t('backup.sharedFolderRestoreHint')}
              </Txt>
              <View style={styles.actions}>
                <Button
                  testID="backup-shared-folder-import"
                  label={t('backup.importBackup')}
                  variant="secondary"
                  size="sm"
                  onPress={handleImportBackup}
                  disabled={dbImporting}
                />
              </View>
            </View>
          </Row>
        </>
      ) : null}
    </SettingsCard>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  groupLabel: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
});
