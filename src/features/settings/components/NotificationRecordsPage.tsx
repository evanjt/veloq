import React from 'react';
import { useTranslation } from 'react-i18next';
import { Row, Txt } from '@/shared/ui';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { PR_SOURCE_CHOICES } from '@/features/settings/lib/notifications/notificationPages';
import { SettingsCard } from './SettingsCard';

/** Which personal bests are announced: routes and sections, sections only or routes only. */
export function NotificationRecordsPage() {
  const { t } = useTranslation();
  const options = useNotificationPreferences((s) => s.options);
  const setOptions = useNotificationPreferences((s) => s.setOptions);
  return (
    <SettingsCard>
      {PR_SOURCE_CHOICES.map(({ id, source, labelKey }) => {
        const label = t(labelKey);
        return (
          <Row
            key={source}
            testID={`notification-records-${id}`}
            behaviour="select"
            selected={options.prSource === source}
            accessibilityLabel={label}
            onPress={() => setOptions({ ...options, prSource: source })}
          >
            <Txt>{label}</Txt>
          </Row>
        );
      })}
    </SettingsCard>
  );
}
