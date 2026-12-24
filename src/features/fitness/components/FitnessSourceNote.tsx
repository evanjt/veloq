import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { InlineNotice } from '@/shared/ui';
import { openAddSource } from '@/shared/app/openAddSource';
import { spacing } from '@/theme';

/**
 * Says where load, fitness and form come from, once, on the Fitness tab of a library with no
 * source that brings them. The notice opens the sheet that adds one.
 */
export function FitnessSourceNote() {
  const { t } = useTranslation();
  return (
    <InlineNotice
      testID="fitness-source-note"
      tone="neutral"
      icon="chart-line"
      title={t('fitnessScreen.fromSourceTitle')}
      detail={t('fitnessScreen.fromSourceDetail')}
      onPress={openAddSource}
      style={styles.notice}
    />
  );
}

const styles = StyleSheet.create({
  notice: {
    marginBottom: spacing.md,
  },
});
