/**
 * What's New after an update, offered on the feed rather than opened over it.
 *
 * It names the version and how many slides were added since the seen one. Open
 * runs the What's New tour, which marks the version seen when it is closed, and
 * the dismiss marks it seen at once, so the card is never offered twice for one
 * version. Whether it shows is the launch verdict's to say.
 */
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { useBackupKeyUnsaved } from '../hooks/useBackupKeyUnsaved';
import { useLaunchSurfaces } from '../hooks/useLaunchSurfaces';
import { useWhatsNewStore } from '../stores/WhatsNewStore';

export function WhatsNewCard() {
  const card = useLaunchSurfaces().whatsNewCard;
  const startTour = useWhatsNewStore((s) => s.startTour);
  const markSeen = useWhatsNewStore((s) => s.markSeen);
  const cardVersion = card?.version;
  const backupWaiting = useBackupKeyUnsaved() === true;

  const open = useCallback(() => startTour('whatsNew'), [startTour]);
  const dismiss = useCallback(() => {
    if (cardVersion) markSeen(cardVersion);
  }, [markSeen, cardVersion]);

  if (!card) return null;

  return (
    <WhatsNewCardView
      version={card.version}
      slideCount={card.slideCount}
      backupWaiting={backupWaiting}
      open={open}
      dismiss={dismiss}
    />
  );
}

interface ViewProps {
  version: string;
  slideCount: number;
  /** Automatic backup is waiting on the recovery key, which the card says in one line. */
  backupWaiting?: boolean;
  open: () => void;
  dismiss: () => void;
}

export function WhatsNewCardView({
  version,
  slideCount,
  backupWaiting = false,
  open,
  dismiss,
}: ViewProps) {
  const { t } = useTranslation();
  return (
    <OfferCard
      testID="whats-new-update-card"
      actionsTestID="whats-new-update-actions"
      icon="new-box"
      title={t('whatsNew.updateCardTitle', { version })}
      dismiss={{
        testID: 'whats-new-update-dismiss',
        label: t('whatsNew.updateCardDismiss'),
        onPress: dismiss,
      }}
      actions={[
        { testID: 'whats-new-update-open', label: t('whatsNew.updateCardOpen'), onPress: open },
      ]}
    >
      <OfferLine>{t('whatsNew.updateCardBody', { count: slideCount })}</OfferLine>
      {backupWaiting ? <OfferLine>{t('whatsNew.tutorial.backupAwaitingKey')}</OfferLine> : null}
    </OfferCard>
  );
}
