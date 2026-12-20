import React from 'react';
import { useTranslation } from 'react-i18next';
import { SwitchRow } from '@/shared/ui';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import {
  milestoneFamilyRows,
  withFamily,
} from '@/features/settings/lib/notifications/notificationPages';
import { SettingsCard } from './SettingsCard';

/** Which fitness families announce a step: one switch for each family the engine announces. */
export function NotificationMilestonesPage() {
  const { t } = useTranslation();
  const options = useNotificationPreferences((s) => s.options);
  const setOptions = useNotificationPreferences((s) => s.setOptions);
  return (
    <SettingsCard>
      {milestoneFamilyRows(options).map((row) => (
        <SwitchRow
          key={row.key}
          title={t(row.labelKey)}
          value={row.value}
          onValueChange={(next) => setOptions(withFamily(options, row.key, next))}
          testID={`notification-milestone-${row.key}`}
        />
      ))}
    </SettingsCard>
  );
}
