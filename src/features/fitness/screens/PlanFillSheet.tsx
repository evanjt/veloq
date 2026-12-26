import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, FfiWeekPlanSource } from 'veloqrs';

import { copyWeeksCommand, fillCommand, lineName, shiftWeek, weekRange } from '@/features/fitness';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { formatShortDate, formatShortDateWithWeekday } from '@/shared/format/format';
import {
  Button,
  PressTarget,
  SegmentedSwitch,
  SheetActions,
  SheetHeader,
  Stack,
  Txt,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, opacity, spacing } from '@/theme';

export function PlanFillSheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-fill'>();
  const [dropped, setDropped] = useState<ReadonlySet<number>>(new Set());
  const [to, setTo] = useState(input?.week ?? '');
  const [source, setSource] = useState<'planned' | 'received'>('planned');
  const received = source === 'received';
  const first = input?.fill;
  // Re-read from the engine so the lines are the ones it would write for that source,
  // dated into the week the athlete has chosen.
  const readPlan = useEngineRead(['settings', 'calendar', 'activities']);
  const reread = useMemo(
    () =>
      received && to && first
        ? readPlan(() => fitness.weekPlanFill(to, first.fromWeek, FfiWeekPlanSource.Received))
        : null,
    [received, to, first, readPlan]
  );
  if (!input) return null;

  const fill = reread ?? input.fill;
  // The row is offered only for a week that holds something received.
  const from = input.fill.weeks.find((w) => w.week === input.fill.fromWeek);
  const offersReceived = (from?.received ?? 0) > 0;
  const other = to !== input.week && !fill.fromActivities;
  // Another week takes the whole source week, so the lines cannot be ticked off one by one.
  // Received lines are re-read for that week instead, so they stay tickable.
  const elsewhere = other && !received;
  const command = elsewhere ? copyWeeksCommand(fill.fromWeek, to) : fillCommand(fill, dropped);
  const count = elsewhere ? fill.lines.length : fill.lines.length - dropped.size;
  const pickWeek = (next: string) => {
    setTo(next);
    // Received lines are re-read for the new week, so the ticks no longer line up.
    if (received) setDropped(new Set());
  };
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
      label: other
        ? t('weekPlan.fillAddOther', { count, week: weekRange(to, t) })
        : t('weekPlan.fillAdd', { count }),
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
          {offersReceived ? (
            <SegmentedSwitch<'planned' | 'received'>
              testID="plan-fill-source"
              value={source}
              options={[
                { value: 'planned', label: t('weekPlan.sourcePlanned') },
                { value: 'received', label: t('weekPlan.sourceReceived') },
              ]}
              onChange={(next) => {
                setSource(next);
                setDropped(new Set());
              }}
            />
          ) : null}
          <Txt role="caption" tone="secondary">
            {t(fill.fromActivities ? 'weekPlan.fillFromActivities' : 'weekPlan.fillFrom', {
              from: formatShortDate(fill.fromWeek),
              to: formatShortDate(fill.fromEnd),
            })}
          </Txt>
          {fill.fromActivities ? null : (
            <Stack row gap="sm">
              <Button
                testID="plan-fill-earlier"
                label={t('weekPlan.earlierWeek')}
                variant="ghost"
                onPress={() => pickWeek(shiftWeek(to, -1))}
              />
              <Txt role="body" testID="plan-fill-to">
                {weekRange(to, t)}
              </Txt>
              <Button
                testID="plan-fill-later"
                label={t('weekPlan.laterWeek')}
                variant="ghost"
                onPress={() => pickWeek(shiftWeek(to, 1))}
              />
            </Stack>
          )}
          {fill.lines.length === 0 ? (
            <Txt role="body" tone="secondary" testID="plan-fill-empty">
              {t('weekPlan.fillEmpty')}
            </Txt>
          ) : (
            fill.lines.map((draft, index) => {
              const kept = elsewhere || !dropped.has(index);
              return (
                <PressTarget
                  key={`${draft.day ?? 'any'}-${index}`}
                  testID={`plan-fill-line-${index}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: kept }}
                  onPress={() => (elsewhere ? undefined : toggle(index))}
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
