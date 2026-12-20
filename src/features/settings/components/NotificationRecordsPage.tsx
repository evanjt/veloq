import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { settings } from 'veloqrs';
import { fromEngineSportFamily } from '@/shared/activity/engineSportFamily';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { spacing, typography } from '@/theme';
import { Row, SwitchRow, Txt } from '@/shared/ui';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import {
  PR_SOURCE_CHOICES,
  sportFamilyRows,
  withSportFamily,
} from '@/features/settings/lib/notifications/notificationPages';
import { SettingsCard } from './SettingsCard';
import { SubsectionHeader } from './SubsectionHeader';

/**
 * Which personal bests are announced: routes and sections, sections only or routes only, and for
 * each sport family the library holds, whether its personal bests are announced.
 */
export function NotificationRecordsPage() {
  const { t } = useTranslation();
  const options = useNotificationPreferences((s) => s.options);
  const setOptions = useNotificationPreferences((s) => s.setOptions);
  // Re-read when the settings or the library change, so the switches show what the engine holds.
  const readEngine = useEngineRead(['settings', 'activities']);
  const sports = useMemo(
    () => sportFamilyRows(readEngine(() => settings.notificationSportFamilies()).prSports),
    [readEngine]
  );
  return (
    <>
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

      {sports.length > 0 ? (
        <>
          <SubsectionHeader icon="run" label={t('sections.sportFilter')} />
          <SettingsCard>
            {sports.map((row) => (
              <SwitchRow
                key={row.family}
                title={t(row.labelKey)}
                value={row.value}
                onValueChange={(next) =>
                  setOptions(withSportFamily(options, 'prSports', row.family, next))
                }
                testID={`notification-records-sport-${fromEngineSportFamily(row.family).toLowerCase()}`}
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
      ) : null}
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
