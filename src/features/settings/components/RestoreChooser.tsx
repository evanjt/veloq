/**
 * The ways a library comes back, offered wherever a restore is: a file, a
 * WebDAV server entered inline, Veloq's own Google Drive folder on Android,
 * the earlier backups in Veloq's iCloud Drive folder on iPhone, which are read
 * and never written, and a line on the phone's own backup, which the app can
 * neither list nor fetch because the platform returns it only while a new
 * phone is set up. Signed out, a chosen backup is held for the sign-in.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button, Txt } from '@/shared/ui';
import { spacing } from '@/theme';

import { useImportDatabaseBackup } from '../hooks/useBackup';
import { webdavBackend, type BackupEntry, type RestoreSource } from '../lib/autobackup/backends';
import {
  googleDriveBackend,
  isGoogleDriveSupported,
  signInToGoogleDrive,
} from '../lib/autobackup/backends/googleDriveBackend';
import { icloudBackend, isIcloudSupported } from '../lib/autobackup/backends/icloudBackend';
import { describeBackupFailure } from '../lib/backup/backupFailure';
import { restoreBackendEntry } from '../lib/backup/restoreBackendEntry';
import { useRestoredPacks } from '../hooks/useRestoredPacks';
import { deleteActionFor } from '../lib/backup/deleteBackupEntry';
import { BackupEntryRow } from './BackupEntryRow';
import { WebdavConfigForm, type WebdavConfigFormHandle } from './WebdavConfigForm';
import { inform } from '@/shared/ui/dialog';
import { showRestoreNotice } from '../lib/backup/restoreNotice';

interface RestoreChooserProps {
  /** A backup was restored, or held for the sign-in. */
  onRestored?: () => void;
  /** A restore started or settled, so the host can hold its own controls. */
  onBusyChange?: (busy: boolean) => void;
}

export function RestoreChooser({ onRestored, onBusyChange }: RestoreChooserProps) {
  const { t } = useTranslation();
  const { importDatabaseBackup, importing } = useImportDatabaseBackup();
  const { packCard, onPackOffer } = useRestoredPacks();
  const [showWebdav, setShowWebdav] = useState(false);
  const [entries, setEntries] = useState<BackupEntry[] | null>(null);
  const [listing, setListing] = useState(false);
  const [driveAccount, setDriveAccount] = useState<string | null>(null);
  const [driveEntries, setDriveEntries] = useState<BackupEntry[] | null>(null);
  const [driveListing, setDriveListing] = useState(false);
  const [icloudEntries, setIcloudEntries] = useState<BackupEntry[] | null>(null);
  const [icloudListing, setIcloudListing] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const running = useRef(false);
  const webdavForm = useRef<WebdavConfigFormHandle>(null);

  const busy = importing || restoring !== null;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const handleFile = useCallback(async () => {
    const result = await importDatabaseBackup();
    if (result?.success) onRestored?.();
  }, [importDatabaseBackup, onRestored]);

  const handleList = useCallback(async () => {
    setListing(true);
    try {
      // The form's own refusal names the field or address at fault, which an
      // unavailable destination would not.
      const committed = await webdavForm.current?.commit({ required: true });
      if (committed?.kind === 'refused') throw new Error(committed.message);
      if (!(await webdavBackend.isAvailable())) {
        throw new Error(t('backup.destinationUnavailable'));
      }
      setEntries(await webdavBackend.listBackups());
    } catch (error) {
      const described = describeBackupFailure(error);
      inform({
        title: t('backup.notListedTitle'),
        message: described.kind === 'key' ? t(described.key) : described.message,
      });
    } finally {
      setListing(false);
    }
  }, [t]);

  // Signing in here is what sets Google Drive up as a destination, so the
  // backups after sign-in to intervals.icu go there too.
  const handleGoogleDrive = useCallback(async () => {
    setDriveListing(true);
    try {
      let account: string | null;
      try {
        account = await signInToGoogleDrive();
      } catch {
        inform({
          title: t('backup.driveNotSetUpTitle'),
          message: t('backup.carrierGoogleDriveSignInFailed'),
        });
        return;
      }
      if (account === null) return;
      setDriveAccount(account);
      setDriveEntries(await googleDriveBackend.listBackups());
    } catch (error) {
      const described = describeBackupFailure(error);
      inform({
        title: t('backup.notListedTitle'),
        message: described.kind === 'key' ? t(described.key) : described.message,
      });
    } finally {
      setDriveListing(false);
    }
  }, [t]);

  // Nothing to sign in to: the iPhone's own iCloud account holds the folder,
  // and an install that was deleted and put back finds it again.
  const handleIcloud = useCallback(async () => {
    setIcloudListing(true);
    try {
      setIcloudEntries(await icloudBackend.listBackups());
    } catch (error) {
      const described = describeBackupFailure(error);
      inform({
        title: t('backup.notListedTitle'),
        message: described.kind === 'key' ? t(described.key) : described.message,
      });
    } finally {
      setIcloudListing(false);
    }
  }, [t]);

  const handleRestore = useCallback(
    async (backend: RestoreSource, entry: BackupEntry) => {
      if (running.current) return;
      running.current = true;
      setRestoring(entry.id);
      try {
        const outcome = await restoreBackendEntry(backend, entry, t, onPackOffer);
        if (outcome !== 'declined') {
          showRestoreNotice(outcome, t);
          onRestored?.();
        }
      } catch (error) {
        const described = describeBackupFailure(error, 'restore');
        inform({
          title: t('backup.notRestoredTitle'),
          message: described.kind === 'key' ? t(described.key) : described.message,
        });
      } finally {
        running.current = false;
        setRestoring(null);
      }
    },
    [t, onRestored, onPackOffer]
  );

  return (
    <View testID="restore-chooser" style={styles.chooser}>
      {packCard}
      <Button
        testID="restore-chooser-file"
        label={importing ? t('backup.importing') : t('backup.restoreFromFile')}
        variant="secondary"
        onPress={handleFile}
        disabled={busy}
      />
      <Button
        testID="restore-chooser-webdav"
        label={t('backup.restoreFromWebdav')}
        variant="secondary"
        onPress={() => setShowWebdav((shown) => !shown)}
        disabled={busy}
      />
      {showWebdav ? (
        <>
          <WebdavConfigForm
            ref={webdavForm}
            onConfigChange={() => setEntries(null)}
            onRemoved={() => setEntries(null)}
          />
          <Button
            testID="restore-chooser-list"
            label={t('backup.restoreFromDestination')}
            variant="secondary"
            onPress={handleList}
            loading={listing}
            disabled={busy}
          />
          {entries?.length === 0 && (
            <Txt testID="restore-chooser-none" role="caption" tone="secondary">
              {t('backup.noBackupsAtDestination')}
            </Txt>
          )}
          {entries?.map((entry) => (
            <BackupEntryRow
              key={entry.id}
              entry={entry}
              testID={`restore-chooser-entry-${entry.id}`}
              onPress={() => handleRestore(webdavBackend, entry)}
              busy={restoring === entry.id}
              disabled={busy}
              onDelete={deleteActionFor(webdavBackend, entry, t, () =>
                setEntries((list) => list?.filter((e) => e.id !== entry.id) ?? null)
              )}
              inset="none"
            />
          ))}
        </>
      ) : null}
      {isGoogleDriveSupported() && (
        <>
          <Button
            testID="restore-chooser-google-drive"
            label={t('backup.restoreFromGoogleDrive')}
            variant="secondary"
            onPress={handleGoogleDrive}
            loading={driveListing}
            disabled={busy}
          />
          {driveAccount !== null && (
            <Txt testID="restore-chooser-google-drive-account" role="caption" tone="secondary">
              {driveAccount}
            </Txt>
          )}
          {driveEntries?.length === 0 && (
            <Txt testID="restore-chooser-google-drive-none" role="caption" tone="secondary">
              {t('backup.noBackupsAtDestination')}
            </Txt>
          )}
          {driveEntries?.map((entry) => (
            <BackupEntryRow
              key={entry.id}
              entry={entry}
              testID={`restore-chooser-entry-${googleDriveBackend.id}-${entry.id}`}
              onPress={() => handleRestore(googleDriveBackend, entry)}
              busy={restoring === entry.id}
              disabled={busy}
              onDelete={deleteActionFor(googleDriveBackend, entry, t, () =>
                setDriveEntries((list) => list?.filter((e) => e.id !== entry.id) ?? null)
              )}
              inset="none"
            />
          ))}
        </>
      )}
      {isIcloudSupported() && (
        <>
          <Button
            testID="restore-chooser-icloud"
            label={t('backup.restoreFromIcloud')}
            variant="secondary"
            onPress={handleIcloud}
            loading={icloudListing}
            disabled={busy}
          />
          {icloudEntries?.length === 0 && (
            <Txt testID="restore-chooser-icloud-none" role="caption" tone="secondary">
              {t('backup.noBackupsAtDestination')}
            </Txt>
          )}
          {icloudEntries?.map((entry) => (
            <BackupEntryRow
              key={entry.id}
              entry={entry}
              testID={`restore-chooser-entry-${icloudBackend.id}-${entry.id}`}
              onPress={() => handleRestore(icloudBackend, entry)}
              busy={restoring === entry.id}
              disabled={busy}
              onDelete={deleteActionFor(icloudBackend, entry, t, () =>
                setIcloudEntries((list) => list?.filter((e) => e.id !== entry.id) ?? null)
              )}
              inset="none"
            />
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chooser: {
    gap: spacing.md,
  },
});
