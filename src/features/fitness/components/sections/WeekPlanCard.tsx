import React, { useCallback, useMemo, useReducer } from 'react';
import { Pressable, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  fitness,
  FfiWeekPlanCommand,
  type FfiPlannedEvent,
  type FfiWeekPlanChange,
  type FfiWeekPlanLine,
} from 'veloqrs';

import type { DayActivity } from '@/features/activity/light';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { dayEndEpochSeconds, dayStartEpochSeconds } from '@/shared/time/startDate';
import { Button, CardHeader, Icon, IconButton, Stack, textTone, Txt } from '@/shared/ui';
import { showNotice } from '@/shared/ui/Notice';
import { iconSize, spacing } from '@/theme';

import { undoOf, weekOf, weekPlanView, type WeekPlanEntry } from '../../lib/weekPlanView';

interface WeekPlanCardProps {
  /** The athlete's local day now, which names the week the card draws. */
  today: string;
  /** The activities of the week, for the day each is on. */
  activities: readonly DayActivity[];
  /** Opens the sheet that adds a line, when one is built. */
  onAdd?: (() => void) | undefined;
  /** Opens a line's sheet, when one is built. */
  onOpenLine?: ((line: FfiWeekPlanLine) => void) | undefined;
  /** Opens the fill's preview, when one is built. */
  onFill?: (() => void) | undefined;
}

function readEvents(monday: string, sunday: string): FfiPlannedEvent[] {
  return fitness.getPlannedEvents(dayStartEpochSeconds(monday), dayEndEpochSeconds(sunday));
}

/**
 * The week's plan beside what was done: the athlete's own lines and the source's events, each day
 * with its activities. A line never prints a state. Moving a line asks the engine, which answers
 * the lines as they were and as they are, and Undo puts the former back.
 */
export function WeekPlanCard({ today, activities, onAdd, onOpenLine, onFill }: WeekPlanCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [version, refresh] = useReducer((n: number) => n + 1, 0);
  const { monday, sunday } = useMemo(() => weekOf(today), [today]);
  const read = useEngineRead(['settings'], [monday, version]);
  const view = useMemo(
    () =>
      read(() =>
        weekPlanView(
          fitness.getWeekPlan(monday),
          readEvents(monday, sunday),
          activities,
          monday,
          sunday
        )
      ),
    [read, monday, sunday, activities]
  );

  const write = useCallback(
    (command: FfiWeekPlanCommand): FfiWeekPlanChange => {
      const change = fitness.changeWeekPlan(command);
      refresh();
      return change;
    },
    []
  );

  const undo = useCallback(
    (change: FfiWeekPlanChange) => {
      const { remove, restore } = undoOf(change);
      for (const id of remove) write(FfiWeekPlanCommand.Remove.new({ id }));
      if (restore.length > 0) write(FfiWeekPlanCommand.Restore.new({ lines: restore }));
    },
    [write]
  );

  const moveOneDay = useCallback(
    (line: FfiWeekPlanLine) => {
      const change = write(FfiWeekPlanCommand.Move.new({ id: line.id, days: 1, withLater: false }));
      const moved = change.after[0];
      showNotice({
        message: t('weekPlan.moved', {
          text: lineText(line),
          day: moved?.day ? formatShortDateWithWeekday(moved.day) : '',
        }),
        action: { label: t('common.undo'), onPress: () => undo(change) },
      });
    },
    [t, undo, write]
  );

  const empty = view.undated.length === 0 && view.days.length === 0;
  const ink = textTone('secondary', isDark);

  const renderLine = (line: FfiWeekPlanLine, recorded: DayActivity | undefined) => (
    <View key={line.id}>
      <Stack row align="center" gap="sm" testID={`week-plan-line-${line.id}`}>
        <Pressable
          style={{ flex: 1 }}
          accessibilityRole={onOpenLine ? 'button' : undefined}
          disabled={!onOpenLine}
          onPress={() => onOpenLine?.(line)}
        >
          <Txt role="bodyBold">{lineText(line)}</Txt>
          <Txt role="caption" tone="secondary">
            {line.sport}
          </Txt>
        </Pressable>
        {line.day != null ? (
          <IconButton
            testID={`week-plan-move-${line.id}`}
            accessibilityLabel={t('weekPlan.moveOneDay', { text: lineText(line) })}
            onPress={() => moveOneDay(line)}
          >
            <Icon name="arrow-right" size={iconSize.md} color={ink} />
          </IconButton>
        ) : null}
      </Stack>
      {recorded ? (
        <Txt role="caption" tone="secondary" testID={`week-plan-recorded-${recorded.id}`}>
          {recorded.name}
        </Txt>
      ) : null}
    </View>
  );

  const renderEntry = (entry: WeekPlanEntry) =>
    entry.kind === 'source' ? (
      <Pressable
        key={`source-${entry.key}`}
        testID={`week-plan-source-${entry.key}`}
        accessibilityRole="text"
      >
        <Txt role="bodyBold">{entry.event.name}</Txt>
        <Txt role="caption" tone="secondary">
          {t('weekPlan.source')}
        </Txt>
      </Pressable>
    ) : (
      renderLine(entry.line, entry.recorded)
    );

  const actions = (
    <Stack row gap="sm">
      {onAdd ? (
        <Button testID="week-plan-add" label={t('weekPlan.add')} variant="ghost" onPress={onAdd} />
      ) : null}
      {onFill ? (
        <Button
          testID="week-plan-fill"
          label={t('weekPlan.fill')}
          variant="ghost"
          onPress={onFill}
        />
      ) : null}
    </Stack>
  );

  return (
    <View testID="week-plan-card">
      <CardHeader title={t('weekPlan.title')} accessory={actions} />
      {empty ? (
        <Txt role="body" tone="secondary" testID="week-plan-empty">
          {t('weekPlan.empty')}
        </Txt>
      ) : (
        <Stack gap="md" style={{ paddingTop: spacing.sm }}>
          {view.undated.length > 0 ? (
            <View testID="week-plan-undated">
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.anyDay')}
              </Txt>
              {view.undated.map((line) => renderLine(line, undefined))}
            </View>
          ) : null}
          {view.days.map((day) => (
            <View key={day.day} testID={`week-plan-day-${day.day}`}>
              <Txt role="captionBold" tone="secondary">
                {formatShortDateWithWeekday(day.day)}
              </Txt>
              {day.entries.map(renderEntry)}
              {day.activities.map((activity) => (
                <Pressable
                  key={activity.id}
                  testID={`week-plan-activity-${activity.id}`}
                  accessibilityRole="button"
                  onPress={() => navigateTo(`/activity/${activity.id}`)}
                >
                  <Txt role="body">{activity.name}</Txt>
                </Pressable>
              ))}
            </View>
          ))}
        </Stack>
      )}
    </View>
  );
}

function lineText(line: FfiWeekPlanLine): string {
  return line.text !== '' ? line.text : (line.savedWorkoutName ?? line.sport);
}
