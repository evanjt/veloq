import React from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ActivityPlacesList } from '@/features/activity';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SheetHeader } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { spacing } from '@/theme';

/** Where one activity sits, opened from its "Where it is" row and answered with a key after an unpair. */
function ActivityChangesSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/activity-changes'>();
  if (!input) return null;
  return (
    <SheetScrollView testID="activity-changes-sheet" contentContainerStyle={styles.body}>
      <SheetHeader title={t('activity.places.title')} onClose={() => goBack()} />
      <ActivityPlacesList activityId={input.activityId} onUnpaired={resolve} />
    </SheetScrollView>
  );
}

export default withScreenBoundary(ActivityChangesSheetContent, 'Activity places');

const styles = StyleSheet.create({
  body: { paddingBottom: spacing.md },
});
