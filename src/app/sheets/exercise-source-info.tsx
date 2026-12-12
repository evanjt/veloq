import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ExerciseSourceInfo } from '@/features/strength';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SheetHeader } from '@/shared/ui';
import { spacing } from '@/theme';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** Where the muscle groups and the body type come from, a sheet route opened with its input and answered with nothing. */
function ExerciseSourceInfoContent() {
  const { t } = useTranslation();
  const { input } = useSheetRequest<'sheets/exercise-source-info'>();
  if (!input) return null;

  return (
    <View testID="exercise-source-info-sheet" style={styles.sheet}>
      <SheetHeader title={t('strength.muscleDataInfo')} onClose={() => goBack()} />
      <ExerciseSourceInfo {...input} />
    </View>
  );
}

export default withScreenBoundary(ExerciseSourceInfoContent, 'Exercise source info');

const styles = StyleSheet.create({
  sheet: { paddingBottom: spacing.md },
});
