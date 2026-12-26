import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { lineName } from '@/features/fitness';
import { goBack, navigateTo } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { Button, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';
import { FfiPlanOwner } from 'veloqrs';

function PlanDaySheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-day'>();
  if (!input) return null;

  const { day, entries } = input;
  const title = day ? formatShortDateWithWeekday(day) : t('weekPlan.anyDay');
  const close = { onCancel: () => goBack(), cancelTestID: 'plan-day-cancel' };

  return (
    <SheetScrollView testID="plan-day-sheet">
      <SheetHeader title={title} {...close} />
      <View style={styles.body}>
        <Stack gap="md">
          {entries.map((entry) => {
            const own = entry.owner === FfiPlanOwner.Athlete;
            const name = entry.line ? lineName(entry.line, t) : entry.name;
            const activity = entry.activity;
            return (
              <Stack key={entry.key} gap="xs" testID={`plan-day-entry-${entry.key}`}>
                <Txt role="bodyBold">{name}</Txt>
                <Txt role="caption" tone="secondary">
                  {own ? t('weekPlan.yours') : t('weekPlan.source')}
                </Txt>
                {activity ? (
                  <Button
                    testID={`plan-day-activity-${activity.id}`}
                    label={t('weekPlan.recorded', { name: activity.name })}
                    variant="ghost"
                    onPress={() => {
                      goBack();
                      navigateTo({ pathname: '/activity/[id]', params: { id: activity.id } });
                    }}
                  />
                ) : null}
                {entry.editable && entry.line ? (
                  <Stack row gap="sm">
                    <Button
                      testID={`plan-day-edit-${entry.key}`}
                      label={t('weekPlan.edit')}
                      variant="ghost"
                      onPress={() => resolve({ kind: 'edit', line: entry.line! })}
                    />
                    {entry.line.day != null ? (
                      <Button
                        testID={`plan-day-next-${entry.key}`}
                        label={t('weekPlan.moveNextDay')}
                        variant="ghost"
                        onPress={() => resolve({ kind: 'next-day', line: entry.line! })}
                      />
                    ) : null}
                  </Stack>
                ) : null}
              </Stack>
            );
          })}
          <Button
            testID="plan-day-add"
            label={t('weekPlan.add')}
            onPress={() => resolve({ kind: 'add' })}
          />
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});

export default withScreenBoundary(PlanDaySheetContent, 'PlanDay');
