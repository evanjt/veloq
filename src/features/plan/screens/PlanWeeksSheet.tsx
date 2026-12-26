import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiWeekPlanCommand, fitness, type FfiWeekPlanRelocation } from 'veloqrs';

import { shiftWeek, weekRange } from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { Button, SheetActions, SheetHeader, Stack, Txt } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

import { weeksBetween } from '../lib/weeksView';

/** The command that moves or copies the ticked weeks so the first lands on `target`. */
function weeksCommand(
  mode: 'move' | 'copy',
  weeks: readonly string[],
  target: string
): FfiWeekPlanCommand {
  if (mode === 'copy')
    return FfiWeekPlanCommand.CopyWeeks.new({ weeks: [...weeks], to: target }) as never;
  const first = weeks[0] ?? target;
  const by = target >= first ? weeksBetween(first, target) - 1 : -(weeksBetween(target, first) - 1);
  return FfiWeekPlanCommand.MoveWeeks.new({ weeks: [...weeks], by }) as never;
}

/** Move or copy ticked weeks: a stepper for the week the first one lands on, and what will change. */
export function PlanWeeksSheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-weeks'>();
  const [target, setTarget] = useState(input?.weeks[0] ?? '');
  const command = useMemo(
    () => (input && target ? weeksCommand(input.mode, input.weeks, target) : null),
    [input, target]
  );
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const answer = useMemo((): { preview: FfiWeekPlanRelocation } | { refused: string } | null => {
    if (!command) return null;
    try {
      return { preview: readPlan(() => fitness.weekPlanRelocation(command)) };
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
  }, [command, readPlan]);
  if (!input) return null;

  const copying = input.mode === 'copy';
  const preview = answer && 'preview' in answer ? answer.preview : null;
  const refused = answer && 'refused' in answer ? answer.refused : null;
  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-weeks-cancel',
    confirm: {
      label: t(copying ? 'weekPlan.copyConfirm' : 'weekPlan.moveConfirm'),
      onPress: () => {
        if (command) resolve(command);
      },
      disabled: command == null || preview == null,
      testID: 'plan-weeks-confirm',
    },
  };

  return (
    <SheetScrollView testID="plan-weeks-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader
        title={t(copying ? 'plan.weeks.copyTitle' : 'plan.weeks.moveTitle', {
          count: input.weeks.length,
        })}
        {...actions}
      />
      <View style={styles.body}>
        <Stack gap="sm">
          <Txt role="caption" tone="secondary">
            {t('plan.weeks.landsOn')}
          </Txt>
          <Stack row gap="sm">
            <Button
              testID="plan-weeks-earlier"
              label={t('weekPlan.earlierWeek')}
              variant="ghost"
              onPress={() => setTarget(shiftWeek(target, -1))}
            />
            <Txt role="body" testID="plan-weeks-target">
              {weekRange(target, t)}
            </Txt>
            <Button
              testID="plan-weeks-later"
              label={t('weekPlan.laterWeek')}
              variant="ghost"
              onPress={() => setTarget(shiftWeek(target, 1))}
            />
          </Stack>
          {/* Held at two lines so a changing answer never moves the sheet. */}
          <Txt role="caption" tone="secondary" numberOfLines={2} testID="plan-weeks-answer">
            {refused ??
              (preview
                ? [
                    copying
                      ? t('weekPlan.copyCount', { count: preview.copied })
                      : t('plan.weeks.moveCount', { count: preview.moved }),
                    preview.skipped > 0
                      ? t('weekPlan.copySkipped', { count: preview.skipped })
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')
                : ' ')}
          </Txt>
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
