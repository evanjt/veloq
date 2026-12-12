/**
 * The one-time offer to restore on an empty signed-in library.
 *
 * A card on the feed rather than a sheet, so it never stacks over the tour on a
 * first launch and a stray swipe cannot lose it. It names the backup it found,
 * where and when, and restores that one. Only a finished restore or a tap on the
 * dismiss answers it for good: leaving the feed mid-restore does not.
 */
import React, { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { inform } from '@/shared/ui/dialog';

import { backupEntryLabel } from '../lib/backup/backupEntryLabel';
import { describeBackupFailure } from '../lib/backup/backupFailure';
import {
  answerRestorePrompt,
  restoreFoundBackup,
  type BackupSource,
  type FoundBackup,
} from '../lib/backup/restorePrompt';
import { showRestoreNotice } from '../lib/backup/restoreNotice';
import { useWhatsNewStore } from '../stores/WhatsNewStore';

const FOUND_KEYS = {
  device: 'backup.restoreOfferFoundDevice',
  webdav: 'backup.restoreOfferFoundWebdav',
  googleDrive: 'backup.restoreOfferFoundGoogleDrive',
  icloud: 'backup.restoreOfferFoundIcloud',
} as const satisfies Record<BackupSource, string>;

/**
 * Where the card says the backup was found. Android's own backup is off for the
 * app, so a record zip found there is the one Veloq last wrote on this phone.
 */
function foundKey(source: BackupSource) {
  return source === 'device' && Platform.OS === 'android'
    ? 'backup.restoreOfferFoundOnPhone'
    : FOUND_KEYS[source];
}

export function RestoreOfferCard() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const found = useWhatsNewStore((s) => s.restoreOffer);

  const handleRestore = useCallback(async () => {
    if (!found || running.current) return;
    running.current = true;
    try {
      setBusy(true);
      const outcome = await restoreFoundBackup(found, t);
      if (outcome === 'declined') return;
      // Answered here rather than by the card, which the athlete may have left.
      showRestoreNotice(outcome, t);
      answerRestorePrompt();
    } catch (error) {
      const described = describeBackupFailure(error);
      inform({
        title: t('backup.notRestoredTitle'),
        message: described.kind === 'key' ? t(described.key) : described.message,
      });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [found, t]);

  if (!found) return null;

  return <RestoreOfferCardView found={found} busy={busy} onRestore={handleRestore} />;
}

interface ViewProps {
  found: FoundBackup;
  busy: boolean;
  onRestore: () => void;
}

export function RestoreOfferCardView({ found, busy, onRestore }: ViewProps) {
  const { t } = useTranslation();
  return (
    <OfferCard
      testID="restore-offer-card"
      icon="backup-restore"
      title={t('backup.restorePromptTitle')}
      dismiss={{
        testID: 'restore-offer-dismiss',
        label: t('backup.restorePromptDismiss'),
        onPress: answerRestorePrompt,
        disabled: busy,
      }}
      actions={[
        {
          testID: 'restore-offer-restore',
          label: t('common.restore'),
          onPress: onRestore,
          loading: busy,
          disabled: busy,
        },
      ]}
    >
      <OfferLine>{t(foundKey(found.source))}</OfferLine>
      <OfferLine testID="restore-offer-entry" tone="primary">
        {backupEntryLabel(found.entry, t)}
      </OfferLine>
      {busy ? (
        <OfferLine testID="restore-offer-progress">{t('backup.restoreOfferRestoring')}</OfferLine>
      ) : (
        <OfferLine>{t('backup.restoreOfferLater')}</OfferLine>
      )}
    </OfferCard>
  );
}
