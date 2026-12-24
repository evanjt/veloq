import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { fillCommand, lineName } from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { formatShortDate, formatShortDateWithWeekday } from '@/shared/format/format';
import { PressTarget, SheetActions, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, opacity, spacing } from '@/theme';

function PlanFillSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-fill'>();
  const [dropped, setDropped] = useState<ReadonlySet<number>>(new Set());
  if (!input) return null;

  const { fill } = input;
  const command = fillCommand(fill, dropped);
  const toggle = (index: number) =>
    setDropped((prev) => {
      const next = new Set(prev);
      if (!next.delete(index)) next.add(index);
      return next;
    });

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-fill-cancel',
    confirm: {
      label: t('weekPlan.fillAdd'),
      onPress: () => {
        if (command) resolve(command);
      },
      disabled: command == null,
      testID: 'plan-fill-confirm',
    },
  };

  return (
    <SheetScrollView testID="plan-fill-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t('weekPlan.fill')} {...actions} />
      <View style={styles.body}>
        <Stack gap="sm">
          <Txt role="caption" tone="secondary">
            {t(fill.fromActivities ? 'weekPlan.fillFromActivities' : 'weekPlan.fillFrom', {
              from: formatShortDate(fill.fromWeek),
              to: formatShortDate(fill.fromEnd),
            })}
          </Txt>
          {fill.lines.length === 0 ? (
            <Txt role="body" tone="secondary" testID="plan-fill-empty">
              {t('weekPlan.fillEmpty')}
            </Txt>
          ) : (
            fill.lines.map((draft, index) => {
              const kept = !dropped.has(index);
              return (
                <PressTarget
                  key={`${draft.day ?? 'any'}-${index}`}
                  testID={`plan-fill-line-${index}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: kept }}
                  onPress={() => toggle(index)}
                >
                  <Txt role="bodyBold" style={kept ? undefined : styles.dropped}>
                    {lineName(draft, t)}
                  </Txt>
                  <Txt role="caption" tone="secondary">
                    {draft.day ? formatShortDateWithWeekday(draft.day) : t('weekPlan.anyDay')}
                  </Txt>
                </PressTarget>
              );
            })
          )}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  dropped: { textDecorationLine: 'line-through', opacity: opacity.dim },
});

export default withScreenBoundary(PlanFillSheetContent, 'PlanFill');
