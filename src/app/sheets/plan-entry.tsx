import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { Row, SheetHeader, sheetScrollProps } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { sameAnswer } from '@/features/recording/lib/planAnswer';
import { colors, darkColors, spacing, typography } from '@/theme';

/**
 * The plan entry picker of a review, a sheet route answered with the entry chosen or none. None
 * is the first row. Nothing is asked and nothing holds Save: closing the sheet changes nothing.
 */
function PlanEntrySheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/plan-entry'>();
  if (!input) return null;
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <View style={styles.sheet} testID="plan-entry-sheet">
      <SheetHeader
        title={t('recording.plan.sheetTitle', 'Plan')}
        onCancel={() => goBack()}
        cancelTestID="plan-entry-cancel"
      />
      <ScrollView style={styles.list} {...sheetScrollProps}>
        <Row
          testID="plan-entry-none"
          behaviour="select"
          selected={input.selected?.kind === 'none'}
          accessibilityLabel={t('recording.plan.none', 'None')}
          onPress={() => resolve({ kind: 'none' })}
        >
          <Text style={[styles.label, { color: textPrimary }]}>
            {t('recording.plan.none', 'None')}
          </Text>
        </Row>
        {input.entries.map((entry) => (
          <Row
            key={`${entry.answer.kind === 'entry' ? entry.answer.owner : ''}-${entry.answer.kind === 'entry' ? entry.answer.key : ''}`}
            testID="plan-entry-option"
            behaviour="select"
            selected={sameAnswer(input.selected, entry.answer)}
            accessibilityLabel={entry.name}
            onPress={() => resolve(entry.answer)}
          >
            <View style={styles.text}>
              <Text style={[styles.label, { color: textPrimary }]} numberOfLines={1}>
                {entry.name}
              </Text>
              <Text style={[styles.detail, { color: textSecondary }]} numberOfLines={1}>
                {entry.detail}
              </Text>
            </View>
          </Row>
        ))}
      </ScrollView>
    </View>
  );
}

export default withScreenBoundary(PlanEntrySheetContent, 'Plan Entry');

const styles = StyleSheet.create({
  sheet: { flex: 1, paddingBottom: spacing.xl },
  list: { paddingHorizontal: spacing.sm },
  text: { flex: 1 },
  label: { ...typography.body, flex: 1 },
  detail: { ...typography.caption },
});
