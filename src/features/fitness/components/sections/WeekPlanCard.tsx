import React, { useCallback, useEffect, useMemo, useReducer } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  fitness,
  strength,
  FfiWeekPlanCommand,
  type FfiPlannedEvent,
  type FfiWeekPlanChange,
  type FfiWeekPlanLine,
} from 'veloqrs';

import type { DayActivity } from '@/features/activity/light';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { getEngine } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';
import { dayEndEpochSeconds, dayStartEpochSeconds } from '@/shared/time/startDate';
import {
  Button,
  CardHeader,
  Icon,
  IconButton,
  PressTarget,
  Stack,
  textTone,
  Txt,
} from '@/shared/ui';
import { showNotice } from '@/shared/ui/Notice';
import { iconSize, layout, spacing } from '@/theme';

import {
  lineName,
  sportName,
  undoOf,
  weekOf,
  weekPlanView,
  type WeekPlanEntry,
} from '../../lib/weekPlanView';

interface WeekPlanCardProps {
  /** The athlete's local day now, which names the week the card draws. */
  today: string;
  /** The activities of the week, for the day each is on. */
  activities: readonly DayActivity[];
}

function readEvents(monday: string, sunday: string): FfiPlannedEvent[] {
  return fitness.getPlannedEvents(dayStartEpochSeconds(monday), dayEndEpochSeconds(sunday));
}

/**
 * The week's plan beside what was done: the athlete's own lines and the source's events, each day
 * with its activities. A line never prints a state. Moving a line asks the engine, which answers
 * the lines as they were and as they are, and Undo puts the former back. Add, a line and Fill
 * each open a sheet that answers the commands to write.
 */
export function WeekPlanCard({ today, activities }: WeekPlanCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [version, refresh] = useReducer((n: number) => n + 1, 0);
  const { monday, sunday } = useMemo(() => weekOf(today), [today]);
  const read = useEngineRead(['settings', 'calendar'], [monday, version]);

  // A source's planned workouts that sync in are announced by kind, which a read of
  // channels alone does not hear.
  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    return engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (payloadKind(payload) === 'calendar') refresh();
    });
  }, []);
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

  const write = useCallback((command: FfiWeekPlanCommand): FfiWeekPlanChange => {
    const change = fitness.changeWeekPlan(command);
    refresh();
    return change;
  }, []);

  /** Tells the athlete the engine refused a change, which leaves the plan as it was. */
  const refuse = useCallback(
    (error: unknown) => {
      const full = engineErrorTag(error) === 'WeekPlanFull';
      showNotice({ message: t(full ? 'weekPlan.weekFull' : 'weekPlan.notSaved') });
    },
    [t]
  );

  const undo = useCallback(
    (change: FfiWeekPlanChange) => {
      const { remove, restore } = undoOf(change);
      for (const id of remove) write(FfiWeekPlanCommand.Remove.new({ id }));
      if (restore.length > 0) write(FfiWeekPlanCommand.Restore.new({ lines: restore }));
    },
    [write]
  );

  const openSheet = useSheetOpener();

  const run = useCallback(
    (commands: readonly FfiWeekPlanCommand[], message: string) => {
      const changes: FfiWeekPlanChange[] = [];
      try {
        for (const command of commands) changes.push(write(command));
      } catch (error) {
        refresh();
        refuse(error);
        if (changes.length === 0) return;
      }
      showNotice({
        message,
        action: {
          label: t('common.undo'),
          onPress: () => {
            for (const change of [...changes].reverse()) undo(change);
          },
        },
      });
    },
    [refuse, t, undo, write]
  );

  const savedWorkouts = () =>
    strength.getStrengthStartData(Math.floor(Date.now() / 1000)).workouts.map((w) => ({
      id: w.id,
      name: w.name,
    }));

  const openLine = useCallback(
    async (line: FfiWeekPlanLine | null) => {
      const answer = await openSheet('sheets/plan-line', {
        week: monday,
        line,
        workouts: savedWorkouts(),
      });
      if (answer.kind !== 'selected' || answer.value.length === 0) return;
      const removed = answer.value.some((c) => c.tag === 'Remove');
      const text = line ? lineName(line, t) : '';
      run(
        answer.value,
        t(removed ? 'weekPlan.removed' : line ? 'weekPlan.saved' : 'weekPlan.added', { text })
      );
    },
    [monday, openSheet, run, t]
  );

  const openFill = useCallback(async () => {
    const parts = parseDay(monday);
    if (!parts) return;
    const fromWeek = formatLocalDate(
      addLocalDays(new Date(parts.year, parts.month - 1, parts.day), -7)
    );
    const fill = fitness.weekPlanFill(monday, fromWeek);
    if (!fill) return;
    const answer = await openSheet('sheets/plan-fill', { week: monday, fill });
    if (answer.kind === 'selected') run([answer.value], t('weekPlan.filled'));
  }, [monday, openSheet, run, t]);

  const moveOneDay = useCallback(
    (line: FfiWeekPlanLine) => {
      let change: FfiWeekPlanChange;
      try {
        change = write(FfiWeekPlanCommand.Move.new({ id: line.id, days: 1, withLater: false }));
      } catch (error) {
        refuse(error);
        return;
      }
      const moved = change.after[0];
      showNotice({
        message: t('weekPlan.moved', {
          text: lineName(line, t),
          day: moved?.day ? formatShortDateWithWeekday(moved.day) : '',
        }),
        action: { label: t('common.undo'), onPress: () => undo(change) },
      });
    },
    [refuse, t, undo, write]
  );

  const empty = view.undated.length === 0 && view.days.length === 0;
  const ink = textTone('secondary', isDark);

  const renderLine = (line: FfiWeekPlanLine, recorded: DayActivity | undefined) => (
    <View key={line.id}>
      <Stack row align="center" gap="sm" testID={`week-plan-line-${line.id}`}>
        <PressTarget
          style={{ flex: 1, minHeight: layout.minTapTarget, justifyContent: 'center' }}
          testID={`week-plan-open-${line.id}`}
          accessibilityRole="button"
          onPress={() => void openLine(line)}
        >
          <Txt role="bodyBold">{lineName(line, t)}</Txt>
          <Txt role="caption" tone="secondary">
            {sportName(line.sport, t)}
          </Txt>
        </PressTarget>
        {line.day != null ? (
          <IconButton
            testID={`week-plan-move-${line.id}`}
            accessibilityLabel={t('weekPlan.moveOneDay', { text: lineName(line, t) })}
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
      <PressTarget
        key={`source-${entry.key}`}
        testID={`week-plan-source-${entry.key}`}
        accessibilityRole="text"
      >
        <Txt role="bodyBold">{entry.event.name}</Txt>
        <Txt role="caption" tone="secondary">
          {t('weekPlan.source')}
        </Txt>
      </PressTarget>
    ) : (
      renderLine(entry.line, entry.recorded)
    );

  const actions = (
    <Stack row gap="sm">
      <Button
        testID="week-plan-add"
        label={t('weekPlan.add')}
        variant="ghost"
        onPress={() => void openLine(null)}
      />
      <Button
        testID="week-plan-fill"
        label={t('weekPlan.fill')}
        variant="ghost"
        onPress={() => void openFill()}
      />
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
              {view.undated.map(({ line, recorded }) => renderLine(line, recorded))}
            </View>
          ) : null}
          {view.days.map((day) => (
            <View key={day.day} testID={`week-plan-day-${day.day}`}>
              <Txt role="captionBold" tone="secondary">
                {formatShortDateWithWeekday(day.day)}
              </Txt>
              {day.entries.map(renderEntry)}
              {day.activities.map((activity) => (
                <PressTarget
                  key={activity.id}
                  testID={`week-plan-activity-${activity.id}`}
                  accessibilityRole="button"
                  onPress={() => navigateTo(`/activity/${activity.id}`)}
                >
                  <Txt role="body">{activity.name}</Txt>
                </PressTarget>
              ))}
            </View>
          ))}
        </Stack>
      )}
    </View>
  );
}
