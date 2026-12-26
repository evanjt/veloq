import React, { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  fitness,
  strength,
  FfiWeekPlanCommand,
  type FfiWeekPlanChange,
  type FfiWeekPlanEntry,
  type FfiWeekPlanLine,
  type FfiWeekPlanSlot,
} from 'veloqrs';

import { sportIcon } from '@/shared/activity/sportIcon';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { formatDuration, formatShortDate, formatWeekdayName } from '@/shared/format/format';
import { getEngine } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';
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
import { useTheme } from '@/shared/app';
import { showNotice } from '@/shared/ui/Notice';
import { iconSize, layout, spacing } from '@/theme';

import { clearLastChange, getLastChange, setLastChange } from '@/features/plan/lib/lastChange';

import { nextDayCommand } from '../../lib/weekPlanSheet';
import { lineName, weekOf } from '../../lib/weekPlanView';

interface WeekPlanCardProps {
  /** The athlete's local day now, which names the week the card opens on. */
  today: string;
}

/** The week's eight rows, Monday to Sunday then Any day: the engine lists Any day first. */
function rowsOf(monday: string, slots: readonly FfiWeekPlanSlot[]) {
  const parts = parseDay(monday);
  const start = parts ? new Date(parts.year, parts.month - 1, parts.day) : new Date();
  const byDay = new Map(slots.map((slot) => [slot.day ?? null, slot]));
  const days: (string | null)[] = Array.from({ length: 7 }, (_, i) =>
    formatLocalDate(addLocalDays(start, i))
  );
  return [...days, null].map((day) => ({ day, slot: byDay.get(day) }));
}

function shiftWeek(monday: string, weeks: number): string {
  const parts = parseDay(monday);
  if (!parts) return monday;
  return formatLocalDate(addLocalDays(new Date(parts.year, parts.month - 1, parts.day), weeks * 7));
}

/**
 * The week's plan in eight rows, one line high each, Monday to Sunday then Any day, for the
 * week the arrows have reached. A filled row opens its day and an empty row adds to it.
 * A line never prints a state. Add, a line and Copy a week each open a sheet that answers the
 * commands to write, and Undo puts the lines back as they were.
 */
export function WeekPlanCard({ today }: WeekPlanCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [version, refresh] = useReducer((n: number) => n + 1, 0);
  const [weeksOn, setWeeksOn] = useState(0);
  const thisMonday = useMemo(() => weekOf(today).monday, [today]);
  const monday = useMemo(() => shiftWeek(thisMonday, weeksOn), [thisMonday, weeksOn]);
  // Activities are on the list because the first sync's arrive after the card is first drawn.
  const read = useEngineRead(['settings', 'calendar', 'activities'], [monday, version]);

  // A source's planned workouts that sync in are announced by kind, which a read of
  // channels alone does not hear.
  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    return engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (payloadKind(payload) === 'calendar') refresh();
    });
  }, []);
  const view = useMemo(() => read(() => fitness.getWeekPlanScreen(monday)), [read, monday]);

  /** Tells the athlete the engine refused a change, which leaves the plan as it was. */
  const refuse = useCallback(
    (error: unknown) => {
      const tag = engineErrorTag(error);
      if (tag === 'WeekPlanChanged') {
        const id = (error as { inner?: { id?: string } }).inner?.id;
        const kept = getLastChange()?.change;
        const line = kept?.after.find((l) => l.id === id) ?? kept?.before.find((l) => l.id === id);
        showNotice({
          message: t('weekPlan.changedSince', { name: line ? lineName(line, t) : '' }),
        });
        return;
      }
      showNotice({ message: t(tag === 'WeekPlanFull' ? 'weekPlan.weekFull' : 'weekPlan.notSaved') });
    },
    [t]
  );

  /** Undoes the last change in one engine call, however long ago its notice went. */
  const undoLast = useCallback(() => {
    const last = getLastChange();
    if (!last) return;
    try {
      fitness.undoWeekPlan(last.change);
    } catch (error) {
      refuse(error);
      return;
    } finally {
      refresh();
    }
    clearLastChange();
  }, [refuse]);

  const openSheet = useSheetOpener();

  const run = useCallback(
    (commands: readonly FfiWeekPlanCommand[], message: string) => {
      let change: FfiWeekPlanChange;
      try {
        change = fitness.changeWeekPlanAll([...commands]);
      } catch (error) {
        refresh();
        refuse(error);
        return;
      }
      refresh();
      setLastChange(change, message);
      showNotice({
        message,
        action: { label: t('common.undo'), onPress: undoLast },
      });
    },
    [refuse, t, undoLast]
  );

  const savedWorkouts = () =>
    strength.getStrengthStartData(Math.floor(Date.now() / 1000)).workouts.map((w) => ({
      id: w.id,
      name: w.name,
    }));

  const openLine = useCallback(
    async (line: FfiWeekPlanLine | null, day?: string) => {
      const answer = await openSheet('sheets/plan-line', {
        week: monday,
        line,
        ...(day ? { day } : {}),
        workouts: savedWorkouts(),
        usualSport: view?.usualSport ?? null,
        hasIntervals: view?.hasIntervals ?? false,
        hasGarmin: view?.hasGarmin ?? false,
      });
      if (answer.kind !== 'selected' || answer.value.length === 0) return;
      const removed = answer.value.some((c) => c.tag === 'Remove');
      const text = line ? lineName(line, t) : '';
      run(
        answer.value,
        t(removed ? 'weekPlan.removed' : line ? 'weekPlan.saved' : 'weekPlan.added', { text })
      );
    },
    [monday, openSheet, run, t, view]
  );

  const openDay = useCallback(
    async (day: string | null, entries: readonly FfiWeekPlanEntry[]) => {
      const answer = await openSheet('sheets/plan-day', { week: monday, day, entries });
      if (answer.kind !== 'selected') return;
      const pick = answer.value;
      if (pick.kind === 'add') return openLine(null, day ?? undefined);
      if (pick.kind === 'edit') return openLine(pick.line);
      const move = nextDayCommand(pick.line);
      if (move) run([move], t('weekPlan.saved', { text: lineName(pick.line, t) }));
    },
    [monday, openLine, openSheet, run, t]
  );

  const openCopy = useCallback(async () => {
    const fill = fitness.weekPlanFill(monday, shiftWeek(monday, -1));
    if (!fill) return;
    const answer = await openSheet('sheets/plan-fill', {
      week: monday,
      thisWeek: thisMonday,
      fill,
    });
    if (answer.kind === 'selected') run([answer.value], t('weekPlan.filled'));
  }, [monday, thisMonday, openSheet, run, t]);

  const rows = rowsOf(monday, view?.slots ?? []);
  const ink = textTone('secondary', isDark);

  const { sunday } = weekOf(monday);
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
  const range = t('weekPlan.range', {
    from: sameMonth ? String(Number(monday.slice(8))) : formatShortDate(monday),
    to: formatShortDate(sunday),
  });
  // The separator is punctuation, shared by every locale, so it is not a string of its own.
  const caption = weeksOn === 0 ? `${t('weekPlan.thisWeek')} · ${range}` : range;

  const arrows = (
    <Stack row gap="xs">
      <IconButton
        testID="week-plan-previous"
        accessibilityLabel={t('weekPlan.previousWeek')}
        onPress={() => setWeeksOn((n) => n - 1)}
      >
        <IconButton.Glyph name="chevron-left" size={iconSize.md} />
      </IconButton>
      <IconButton
        testID="week-plan-next"
        accessibilityLabel={t('weekPlan.nextWeek')}
        onPress={() => setWeeksOn((n) => n + 1)}
      >
        <IconButton.Glyph name="chevron-right" size={iconSize.md} />
      </IconButton>
    </Stack>
  );

  const renderRow = ({ day, slot }: { day: string | null; slot: FfiWeekPlanSlot | undefined }) => {
    const entries = slot?.entries ?? [];
    const first = entries[0];
    const dayText = day == null ? t('weekPlan.anyDay') : formatWeekdayName(day, 'short');
    const dayLong = day == null ? t('weekPlan.anyDay') : formatWeekdayName(day);
    const key = day ?? 'any';

    const label = (
      <Txt role="captionBold" tone="secondary" numberOfLines={1} style={styles.day}>
        {dayText}
      </Txt>
    );

    if (!first) {
      return (
        <PressTarget
          key={key}
          style={styles.row}
          testID={`week-plan-row-${key}`}
          accessibilityRole="button"
          accessibilityLabel={t('weekPlan.addTo', { day: dayLong })}
          onPress={() => void openLine(null, day ?? undefined)}
        >
          {label}
          <View style={styles.fill} />
          <Icon name="plus" size={iconSize.sm} color={ink} />
        </PressTarget>
      );
    }

    const name = first.line ? lineName(first.line, t) : first.name;
    // Every activity that answered the entry counts toward its time.
    const joined = first.activities;
    const moving =
      joined.length > 0 ? joined.reduce((sum, activity) => sum + activity.movingTime, 0) : undefined;
    const more = entries.length - 1;
    const spoken = [
      dayLong,
      name,
      first.line ? undefined : t('weekPlan.source'),
      moving != null ? formatDuration(moving) : undefined,
      more > 0 ? `+${more}` : undefined,
    ]
      .filter((part) => part != null && part !== '')
      .join(', ');
    const body = (
      <>
        {label}
        <Icon name={sportIcon(first.sport).glyph} size={iconSize.sm} color={ink} />
        <Txt
          role="body"
          numberOfLines={1}
          style={styles.fill}
          testID={`week-plan-text-${first.key}`}
        >
          {name}
        </Txt>
        {more > 0 ? (
          <Txt role="caption" tone="secondary" numberOfLines={1}>
            {`+${more}`}
          </Txt>
        ) : null}
        {moving != null ? (
          <Txt
            role="caption"
            tone="secondary"
            numberOfLines={1}
            testID={`week-plan-recorded-${joined[0]?.id}`}
          >
            {formatDuration(moving)}
          </Txt>
        ) : null}
      </>
    );

    // A filled row opens its day, which reads every entry and offers what each allows.
    return (
      <PressTarget
        key={key}
        style={styles.row}
        testID={first.line ? `week-plan-open-${first.line.id}` : `week-plan-source-${first.key}`}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        onPress={() => void openDay(day, entries)}
      >
        {body}
      </PressTarget>
    );
  };

  return (
    <View testID="week-plan-card">
      <CardHeader title={t('weekPlan.title')} subtitle={caption} singleLine accessory={arrows} />
      <Stack gap="xs" style={{ paddingTop: spacing.sm }}>
        {rows.map(renderRow)}
      </Stack>
      <Stack row style={{ paddingTop: spacing.sm }}>
        <Button
          testID="week-plan-copy"
          label={t('weekPlan.copy')}
          variant="ghost"
          onPress={() => void openCopy()}
        />
      </Stack>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: layout.minTapTarget,
  },
  day: { width: layout.minTapTarget + spacing.md },
  fill: { flex: 1 },
});
