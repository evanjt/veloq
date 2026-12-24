/**
 * The small feed card that asks for personalised notifications.
 *
 * It asks from the second launch while notifications are off, and not at all
 * where pushes cannot arrive, once the tour's notification slide was answered
 * Never, or after Never remind me here. Enable raises the system prompt, and
 * only a grant records consent and turns them on. Whether it shows is the
 * session's one ask.
 */
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { openExternal } from '@/shared/app/openExternal';
import { VELOQ_PRIVACY_URL } from '@/shared/app/supportLinks';
import { PermissionNotice, TextLink } from '@/shared/ui';
import { OfferCard, OfferLine } from '@/shared/ui/OfferCard';

import { useNotificationsEligible } from '../hooks/useFeedAsk';
import { useNotifyAnswer } from '../hooks/useNotifyAnswer';
import {
  NOTIFICATION_LINE_KEY,
  notificationLine,
  timingFor,
  type NotificationLine,
} from '../lib/notifications/notificationAvailability';
import { requestNotificationPermission } from '../lib/notifications/notificationService';
import { useNotificationPreferences } from '../stores/NotificationPreferencesStore';
import { useNotificationPrompt } from '../stores/NotificationPromptStore';

export function NotificationsCard() {
  const setEnabled = useNotificationPreferences((s) => s.setEnabled);
  const acceptPrivacy = useNotificationPreferences((s) => s.acceptPrivacy);
  const dismiss = useNotificationPrompt((s) => s.dismiss);
  const [enabling, setEnabling] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const authMethod = useAuthStore((s) => s.authMethod);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const source = sourceFor({ authMethod, isDemoMode });
  const { canEnable, garminKeyLost, garminSupplies, timing } = useNotifyAnswer(source);
  const line = notificationLine({
    source,
    canNotify: canEnable,
    timing: timingFor(source, timing),
    garminSupplies,
    garminKeyLost,
  });

  const eligible = useNotificationsEligible();

  // Turning on registers the athlete id and a push token on our server, so the
  // disclosure is one tap away here and the tap that turns on is the consent.
  const enable = useCallback(async () => {
    setEnabling(true);
    try {
      const outcome = await requestNotificationPermission();
      if (outcome === 'granted') {
        acceptPrivacy();
        setEnabled(true);
      }
      setBlocked(outcome === 'blocked');
    } finally {
      setEnabling(false);
    }
  }, [acceptPrivacy, setEnabled]);

  if (!eligible) return null;

  return (
    <NotificationsCardView
      enable={enable}
      dismiss={dismiss}
      enabling={enabling}
      blocked={blocked}
      line={line}
    />
  );
}

interface ViewProps {
  enable: () => void;
  dismiss: () => void;
  enabling: boolean;
  blocked: boolean;
  /** How the athlete will hear of a ride, once the card can announce one. */
  line?: NotificationLine;
}

export function NotificationsCardView({ enable, dismiss, enabling, blocked, line }: ViewProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  return (
    <OfferCard
      testID="notifications-card"
      icon="bell-outline"
      title={t('feed.notificationsTitle')}
      dismiss={{
        testID: 'notifications-card-never',
        label: t('whatsNew.tutorial.neverRemind'),
        onPress: dismiss,
      }}
      actions={[
        {
          testID: 'notifications-card-enable',
          label: t('whatsNew.tutorial.turnOn'),
          onPress: enable,
          disabled: enabling,
        },
      ]}
    >
      <OfferLine>{t('feed.notificationsBody')}</OfferLine>
      {line ? <OfferLine>{t(NOTIFICATION_LINE_KEY[line])}</OfferLine> : null}
      {expanded ? (
        <>
          <OfferLine>{t('notifications.privacy.brief')}</OfferLine>
          <TextLink
            label={t('login.privacyPolicy')}
            onPress={() => {
              void openExternal(VELOQ_PRIVACY_URL);
            }}
          />
        </>
      ) : null}
      <TextLink
        label={t('notifications.prompt.howItWorks')}
        onPress={() => setExpanded((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        testID="notifications-card-details"
      />
      {blocked ? (
        <PermissionNotice
          testID="notifications-card-blocked"
          outcome="blocked"
          icon="bell-off-outline"
          reason={t('permissionNotice.notificationsOff')}
          onAllow={enable}
        />
      ) : null}
    </OfferCard>
  );
}
