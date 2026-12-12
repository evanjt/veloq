import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { Badge } from '@/shared/ui/Badge';
import { Stack } from '@/shared/ui/Stack';
import { layout } from '@/theme';

interface ActivityLabelRowProps {
  /** The labels the activity carries, as the library spells them. */
  labels: readonly string[];
}

/** The activity's labels as chips under its head. Nothing is drawn when it has none. */
export function ActivityLabelRow({ labels }: ActivityLabelRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  if (labels.length === 0) return null;
  return (
    <Stack
      row
      wrap
      gap="xs"
      paddingV="xs"
      testID="activity-labels"
      accessibilityLabel={t('activityDetail.labels.title')}
      style={styles.row}
    >
      {labels.map((label) => (
        <Badge
          key={label}
          tone="neutral"
          text={label}
          isDark={isDark}
          testID={`activity-label-${label}`}
        />
      ))}
    </Stack>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: layout.screenPadding },
});
