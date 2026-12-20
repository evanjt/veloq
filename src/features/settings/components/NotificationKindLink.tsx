import React from 'react';
import { useTranslation } from 'react-i18next';
import { SwitchRow } from '@/shared/ui';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { notificationKindFor } from '@/features/settings/lib/notifications/notificationPages';

/**
 * The row on an Insights category that is also announced after an activity. It reads and writes
 * the notification kind's flag, which hiding the category does not touch. Nothing for a category
 * that never pushes.
 */
export function NotificationKindLink({ category }: { category: string }) {
  const { t } = useTranslation();
  const kind = notificationKindFor(category);
  const on = useNotificationPreferences((s) => (kind ? s.categories[kind] : false));
  const setCategoryEnabled = useNotificationPreferences((s) => s.setCategoryEnabled);
  if (!kind) return null;
  return (
    <SwitchRow
      title={t('notifications.settings.alsoAnnounced')}
      value={on}
      onValueChange={(next) => setCategoryEnabled(kind, next)}
      testID={`notification-kind-link-${category}`}
    />
  );
}
