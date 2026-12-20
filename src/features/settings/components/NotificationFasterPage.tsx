import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';
import { fromEngineSportFamily } from '@/shared/activity/engineSportFamily';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { spacing, typography } from '@/theme';
import { SwitchRow, Txt } from '@/shared/ui';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import {
  sportFamilyRows,
  withSportFamily,
} from '@/features/settings/lib/notifications/notificationPages';
import { SettingsCard } from './SettingsCard';
import { SubsectionHeader } from './SubsectionHeader';

/** Which sport families a faster-than-usual push is announced for. */
export function NotificationFasterPage() {
  const { t } = useTranslation();
  const options = useNotificationPreferences((s) => s.options);
  const setOptions = useNotificationPreferences((s) => s.setOptions);
  // Re-read when the settings or the library change, so the switches show what the engine holds.
  const readEngine = useEngineRead(['settings', 'activities']);
  const sports = useMemo(
    () => sportFamilyRows(readEngine(() => settings.notificationSportFamilies()).fasterSports),
    [readEngine]
  );
  if (sports.length === 0) return null;
  return (
    <>
      <SubsectionHeader icon="run" label={t('sections.sportFilter')} />
      <SettingsCard>
        {sports.map((row) => (
          <SwitchRow
            key={row.family}
            title={t(row.labelKey)}
            value={row.value}
            onValueChange={(next) =>
              setOptions(withSportFamily(options, 'fasterSports', row.family, next))
            }
            testID={`notification-faster-sport-${fromEngineSportFamily(row.family).toLowerCase()}`}
          />
        ))}
        {sports.some((row) => !row.value) ? (
          <View style={styles.footnote}>
            <Txt tone="secondary" style={styles.footnoteText}>
              {t('notifications.settings.offFootnote')}
            </Txt>
          </View>
        ) : null}
      </SettingsCard>
    </>
  );
}

const styles = StyleSheet.create({
  footnote: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  footnoteText: {
    ...typography.label,
    textTransform: 'none',
  },
});
