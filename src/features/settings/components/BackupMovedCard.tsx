/**
 * The feed card that says automatic backups no longer go to iCloud Drive.
 *
 * It asks once, of an iPhone athlete whose earlier runs wrote there: the old
 * copies stay in the Veloq folder of iCloud Drive, in Files, and can still be
 * restored, and a folder or WebDAV server keeps a copy off the phone. When one of those is
 * already set the card names it instead of asking for one. Either answer ends
 * it. Whether it shows is the session's one ask.
 */
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { answerBackupMovedNotice, getBackupFolderName, getWebdavConfig } from '../lib/autobackup';
import { carrierName } from '../lib/backup/restorePoints';
import { useBackupMovedEligible } from '../hooks/useFeedAsk';

export function BackupMovedCard() {
  const eligible = useBackupMovedEligible();
  const { t } = useTranslation();
  const destinations = [
    ...(getBackupFolderName() ? [carrierName(t, 'folder')] : []),
    ...(getWebdavConfig() ? [carrierName(t, 'webdav')] : []),
  ].join(', ');

  const choose = useCallback(() => {
    answerBackupMovedNotice();
    navigateTo('/backup-destinations');
  }, []);

  if (!eligible) return null;
  return (
    <BackupMovedCardView
      destinations={destinations}
      choose={choose}
      dismiss={answerBackupMovedNotice}
    />
  );
}

interface ViewProps {
  /** The destinations already set, named, or empty when none is. */
  destinations: string;
  choose: () => void;
  dismiss: () => void;
}

export function BackupMovedCardView({ destinations, choose, dismiss }: ViewProps) {
  const { t } = useTranslation();
  return (
    <OfferCard
      testID="backup-moved-card"
      icon="cloud-off-outline"
      title={t('feed.backupMovedTitle')}
      dismiss={{
        testID: 'backup-moved-dismiss',
        label: t('feed.backupMovedDismiss'),
        onPress: dismiss,
      }}
      actions={[
        {
          testID: 'backup-moved-choose',
          label: t(destinations ? 'feed.backupMovedReview' : 'feed.backupMovedChoose'),
          onPress: choose,
        },
      ]}
    >
      <OfferLine testID="backup-moved-body">
        {destinations ? t('feed.backupMovedBodySet', { destinations }) : t('feed.backupMovedBody')}
      </OfferLine>
    </OfferCard>
  );
}
