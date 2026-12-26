import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiStartableEntry } from 'veloqrs';
import { Button, WorkoutStepBar, composeAccessibilityLabel } from '@/shared/ui';
import { Stack as UiStack } from '@/shared/ui/Stack';
import { NameText } from '@/shared/ui/NameText';
import { SportIcon } from '@/shared/activity/SportIcon';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { formatDuration } from '@/shared/format/format';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import type { ActivityType } from '@/types';

interface Props {
  entry: FfiStartableEntry;
  /** The sport Start begins, which the icon and the spoken label also read. */
  sport: ActivityType;
  sportName: string;
  isDark: boolean;
  stacked: boolean;
  onStart: () => void;
}

/**
 * One entry Start can begin. Every entry, the source's or the athlete's, draws the same cells:
 * sport, name, time, bar and Start. A cell with nothing to say stays, blank, so rows never differ.
 */
export function StartableRow({ entry, sport, sportName, isDark, stacked, onStart }: Props) {
  const { t } = useTranslation();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const time = entry.plannedSeconds != null ? formatDuration(entry.plannedSeconds) : undefined;
  return (
    <UiStack
      row={!stacked}
      align={stacked ? 'stretch' : undefined}
      gap="sm"
      testID={`record-entry-${entry.key}`}
    >
      <UiStack row gap="sm" style={!stacked && styles.details}>
        <SportIcon
          type={sport}
          size={iconSize.lg}
          color={sportMarkColour(sport, isDark)}
          style={styles.icon}
        />
        <View style={styles.details}>
          <UiStack row={!stacked} gap="sm" align={stacked ? 'start' : 'baseline'}>
            <NameText
              style={[styles.name, { color: textPrimary }]}
              {...(stacked && { numberOfLines: 0 })}
            >
              {entry.name}
            </NameText>
            <Text style={[styles.meta, { color: textSecondary }]}>{time ?? ' '}</Text>
          </UiStack>
          <View style={styles.bar}>
            {entry.bar.length > 0 && <WorkoutStepBar blocks={entry.bar} height={spacing.md} />}
          </View>
        </View>
      </UiStack>
      <Button
        testID={`record-entry-start-${entry.key}`}
        label={t('recording.startWithPlan')}
        variant="secondary"
        size="sm"
        onPress={onStart}
        accessibilityLabel={composeAccessibilityLabel(
          entry.name,
          time,
          t('recording.startWithPlan'),
          sportName
        )}
      />
    </UiStack>
  );
}

const styles = StyleSheet.create({
  icon: { marginRight: spacing.sm },
  details: { flex: 1 },
  name: { ...typography.bodyBold },
  meta: { ...typography.caption },
  bar: { height: spacing.md },
});
