import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Stack as RouterStack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import { fitness, FfiPlanOwner, type FfiPlanWeekDay, type FfiPlanWeekEntry } from 'veloqrs';

import {
  addStartDay,
  lineName,
  PlanRow,
  raceLabel,
  shiftWeek,
  useWeekPlanActions,
  useWeekPlanVersion,
  weekOf,
  weekRange,
} from '@/features/fitness';
import { navigateTo } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { useOpenDayActivities } from '@/features/activity/light';
import { useTheme } from '@/shared/app';
import { ABSENT } from '@/shared/format/absent';
import { formatDuration, formatDurationHuman, formatWeekdayName } from '@/shared/format/format';
import { engineErrorMessage } from '@/shared/native/engineError';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { formatLocalDate, parseDay } from '@/shared/time/localDay';
import {
  Button,
  Divider,
  Icon,
  IconButton,
  NavRow,
  PressTarget,
  SegmentedSwitch,
  Stack,
  StatTile,
  textTone,
  Txt,
} from '@/shared/ui';
import type { AccessibleAction } from '@/shared/ui/accessibleActions';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { chromeMenuIcon } from '@/shared/ui/ChromeIcon';
import { confirmAction } from '@/shared/ui/dialog';
import { showNotice } from '@/shared/ui/Notice';
import { ScreenSafeAreaView } from '@/shared/ui/ScreenSafeAreaView';
import { useLargeText } from '@/shared/ui/useLargeText';
import { useScrollEndInset } from '@/shared/ui/tabBarClearance';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { iconSize, layout, spacing, surface } from '@/theme';

import { PlanWeeksView } from './PlanWeeksView';
import { ArrangeRow } from '../components/ArrangeRow';
import {
  ANY_SLOT,
  arrangeCommands,
  arrangedEntries,
  canArrange,
  changedMeanwhile,
  edgeScrollOffset,
  originOf,
  place,
  slotAtOffset,
  slotOf,
  slotsOf,
  stepSlot,
  type Slot,
} from '../lib/arrange';
import { getLastChange } from '../lib/lastChange';
import { ownWeekNote, receivedWeekNotes, targetCell } from '../lib/weekTargets';
import {
  dayActivityOf,
  daySheetActivities,
  daySheetEntries,
  entryPassed,
  hasFigures,
} from '../lib/planWeek';
import { opensRace } from '../lib/race';

const noop = () => undefined;
/** How often a held drag at an edge scrolls the list again, in milliseconds. */
const EDGE_SCROLL_TICK_MS = 16;

/** The Monday `week` names, or the one holding `today` when it names no day. */
function mondayOf(week: string | undefined, today: string): string {
  return weekOf(week && parseDay(week) ? week : today).monday;
}

/**
 * The Plan screen's Week view: one week, planned beside done. Its figures, its note row and the bar
 * at its foot hold their place whatever the week holds, so stepping a week or a sync moves nothing
 * but the number of entry rows. Past the dense text cap the pinned parts scroll with the rest.
 */
function PlanScreen() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const large = useLargeText();
  const scrollEnd = useScrollEndInset();
  const params = useLocalSearchParams<{ week?: string; day?: string }>();
  const today = formatLocalDate(new Date());
  const thisMonday = weekOf(today).monday;
  // A day opens its week, and then its day sheet.
  const linkedDay = params.day && parseDay(params.day) ? params.day : undefined;
  const named = linkedDay ?? params.week;
  // A link to a week or a day opens the Week view; the Weeks view opens on this week.
  const [view, setView] = useState<'week' | 'weeks'>('week');
  // The week a race's "Show the weeks before it" puts at the foot of Weeks.
  const [footWeek, setFootWeek] = useState<string | null>(null);
  const [monday, setMonday] = useState(() => mondayOf(named, today));
  // A second link to the open screen with another week or day opens that one.
  const [linked, setLinked] = useState(named);
  if (named !== linked) {
    setLinked(named);
    if (named) {
      setMonday(mondayOf(named, today));
      setView('week');
    }
  }

  const openSheet = useSheetOpener();
  const [version, refresh] = useWeekPlanVersion();
  const read = useEngineRead(['settings', 'calendar', 'activities'], [monday, today, version]);
  const week = useMemo(() => read(() => fitness.getPlanWeek(monday, today)), [read, monday, today]);
  const {
    openLine,
    openDay,
    openRace,
    openMove,
    openMoveWeek,
    quickChange,
    openCopy,
    openWeek,
    openWeeks,
    undoLast,
    applyCommands,
  } = useWeekPlanActions({
    monday,
    today,
    thisMonday,
    usualSport: week?.usualSport,
    refresh,
  });
  const openActivities = useOpenDayActivities();
  // The ticked weeks become a plan for reuse: sessions and notes on a day, as a copy takes them.
  const saveAsPlan = async (weeks: readonly string[]) => {
    const saved: { plan: { id: string; name: string } | null } = { plan: null };
    const answer = await openSheet('sheets/rename', {
      title: t('planLibrary.saveAsPlan'),
      label: t('planLibrary.name'),
      initial: '',
      help: t('planLibrary.saveAsPlanHelp'),
      save: async (name) => {
        try {
          saved.plan = fitness.saveWeeksAsPlan([...weeks], name.trim());
          return { saved: true };
        } catch (error) {
          return { saved: false, reason: engineErrorMessage(error) || t('weekPlan.notSaved') };
        }
      },
    });
    const { plan } = saved;
    if (answer.kind !== 'selected' || !plan) return false;
    showNotice({
      message: t('planLibrary.savedAsPlan', { name: plan.name }),
      action: {
        label: t('planLibrary.open'),
        onPress: () => navigateTo({ pathname: '/plan-template', params: { id: plan.id } }),
      },
    });
    return true;
  };
  const showRace = async (owner: FfiPlanOwner, key: string, week: string, day: string | null) => {
    const foot = await openRace(owner, key, week, day);
    if (foot == null) return;
    setFootWeek(foot);
    setView('weeks');
  };

  // Arrange mode works on a copy of the week read when it opened, so a sync moves no row.
  const [arrange, setArrange] = useState<{
    base: FfiPlanWeekDay[];
    moved: Record<string, Slot>;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [blockAt] = useState(() => new Map<Slot, { y: number; height: number }>());
  const rowAt = useRef(new Map<string, { y: number; height: number }>());
  // The list's scroll, kept here so a drag reads it without a render.
  const listRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const viewportRef = useRef<React.ComponentRef<typeof View>>(null);
  const listOffset = useRef(0);
  const listSpan = useRef(0);
  // Where the list sat when a drag began, and the list's place on screen, in window points.
  const dragFrame = useRef<{ top: number; height: number; startOffset: number } | null>(null);
  const fingerY = useRef<number | null>(null);
  // How far the list has scrolled under the drag; the lifted row follows it.
  const listShift = useSharedValue(0);
  // A held drag scrolls the list while its finger is in an edge band, so a row reaches any day.
  useEffect(() => {
    if (!dragging) return undefined;
    const timer = setInterval(() => {
      const frame = dragFrame.current;
      const at = fingerY.current;
      if (!frame || at == null) return;
      const next = edgeScrollOffset({
        at,
        top: frame.top,
        height: frame.height,
        offset: listOffset.current,
        maxOffset: listSpan.current - frame.height,
      });
      if (next === listOffset.current) return;
      listOffset.current = next;
      listRef.current?.scrollTo({ y: next, animated: false });
      listShift.set(next - frame.startOffset);
    }, EDGE_SCROLL_TICK_MS);
    return () => clearInterval(timer);
  }, [dragging, listShift]);
  const arranging = arrange != null;
  const changes = arrange ? Object.keys(arrange.moved).length : 0;
  const leaveArrange = () => {
    setDragging(false);
    setArrange(null);
  };
  const cancelArrange = () => {
    if (changes === 0) {
      leaveArrange();
      return;
    }
    confirmAction({
      title: t('plan.arrange.discardTitle'),
      message: t('plan.arrange.discardMessage'),
      confirmLabel: t('plan.arrange.discard'),
      cancelLabel: t('plan.arrange.keep'),
      destructive: true,
      onConfirm: leaveArrange,
    });
  };
  useBackIntercept(arranging, () => cancelArrange());
  const finishArrange = () => {
    if (!arrange) return;
    if (changes === 0) {
      leaveArrange();
      return;
    }
    // A closed engine reads no week, so every moved entry reads as gone and nothing is written.
    const gone = changedMeanwhile(
      arrange.base,
      fitness.getPlanWeek(monday, today)?.days ?? [],
      arrange.moved
    );
    leaveArrange();
    if (gone != null) {
      showNotice({ message: t('plan.arrange.changedMeanwhile', { name: gone }) });
      refresh();
      return;
    }
    applyCommands(
      arrangeCommands(monday, slotsOf(arrange.base), arrange.moved),
      t('plan.arrange.saved')
    );
  };
  // The day sheet opens once per linked day, when its week has been read.
  const openedDay = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!linkedDay || !week || openedDay.current === linkedDay) return;
    const slot = week.days.find((day) => day.day === linkedDay);
    if (!slot) return;
    openedDay.current = linkedDay;
    void openDay(
      linkedDay,
      daySheetEntries(slot.entries),
      daySheetActivities(slot.otherActivities)
    );
  }, [linkedDay, week, openDay]);

  const range = weekRange(monday, t);
  const step = useCallback(
    (next: string) => {
      setMonday(next);
      AccessibilityInfo.announceForAccessibility(weekRange(next, t));
    },
    [t]
  );

  const ink = textTone('secondary', isDark);
  const head = week?.head;
  const sunday = weekOf(monday).sunday;
  const ownNote = head ? ownWeekNote(head.notes) : undefined;
  const received = head ? receivedWeekNotes(head.notes) : [];
  const note = ownNote ?? received[0];
  const targets = head?.targets ?? [];
  const cell = targetCell(targets);
  const openWeekSheet = () => {
    if (!head) return;
    void openWeek({
      note: ownNote?.name ?? '',
      noteId: ownNote?.line?.id,
      receivedNotes: received,
      targets,
    });
  };
  const unplanned = week?.days.flatMap((day) => day.otherActivities) ?? [];
  const last = getLastChange();

  const figures = (
    <Stack row={!large} gap="sm" testID="plan-figures">
      <View style={styles.figure}>
        <StatTile
          testID="plan-planned"
          label={t('plan.planned')}
          value={head ? formatDurationHuman(head.plannedSeconds) : ABSENT}
          caption={head ? t('plan.timed', { timed: head.timed, total: head.sessions }) : ''}
          captionLines={1}
        />
      </View>
      <View style={styles.figure}>
        <StatTile
          testID="plan-done"
          label={t('plan.done')}
          value={head ? formatDurationHuman(head.doneSeconds) : ABSENT}
          caption={t('plan.allActivities')}
          captionLines={1}
        />
      </View>
      <View style={styles.figure}>
        {/* One cell, one size: the absent mark, one all-sport time figure, or a count. */}
        <PressTarget
          testID="plan-target-press"
          accessibilityRole="button"
          accessibilityLabel={t('plan.target')}
          onPress={openWeekSheet}
        >
          <StatTile
            testID="plan-target"
            label={t('plan.target')}
            value={
              cell.kind === 'time'
                ? formatDurationHuman(cell.seconds)
                : cell.kind === 'count'
                  ? t('plan.targets', { count: cell.count })
                  : ABSENT
            }
            caption=""
            captionLines={1}
          />
        </PressTarget>
      </View>
    </Stack>
  );

  const top = (
    <Stack gap="sm" style={styles.top} testID="plan-head">
      <Stack row justify="between" gap="sm">
        <Txt role="bodyBold" numberOfLines={1} testID="plan-range">
          {range}
        </Txt>
        <Txt role="caption" tone="secondary" numberOfLines={1} testID="plan-this-week">
          {monday === thisMonday ? t('weekPlan.thisWeek') : ''}
        </Txt>
      </Stack>
      {figures}
      <PressTarget
        testID="plan-note-press"
        accessibilityRole="button"
        accessibilityLabel={t('plan.weekNote')}
        onPress={openWeekSheet}
      >
        <Stack row justify="between" gap="sm" style={styles.noteRow} testID="plan-note">
          <Txt role="caption" tone="secondary" numberOfLines={1}>
            {t('plan.weekNote')}
          </Txt>
          <Txt
            role="body"
            numberOfLines={1}
            style={styles.fill}
            accessibilityLabel={note ? undefined : t('common.noData')}
          >
            {note ? note.name : ABSENT}
          </Txt>
        </Stack>
      </PressTarget>
    </Stack>
  );

  const bar = (
    <Stack row gap="sm" style={[styles.bar, surface('page', isDark)]} testID="plan-bar">
      <IconButton
        testID="plan-previous"
        accessibilityLabel={t('weekPlan.previousWeek')}
        onPress={() => step(shiftWeek(monday, -1))}
      >
        <IconButton.Glyph name="chevron-left" size={iconSize.md} />
      </IconButton>
      <Button
        testID="plan-this-week-button"
        label={t('weekPlan.thisWeek')}
        variant="ghost"
        disabled={monday === thisMonday}
        onPress={() => step(thisMonday)}
      />
      <IconButton
        testID="plan-next"
        accessibilityLabel={t('weekPlan.nextWeek')}
        onPress={() => step(shiftWeek(monday, 1))}
      >
        <IconButton.Glyph name="chevron-right" size={iconSize.md} />
      </IconButton>
      <View style={styles.fill} />
      <Button
        testID="plan-add"
        label={t('weekPlan.add')}
        icon="plus"
        onPress={() => void openLine(null, addStartDay(monday, today))}
      />
    </Stack>
  );

  const arrangeBar = (
    <Stack row gap="sm" style={[styles.bar, surface('page', isDark)]} testID="plan-arrange-bar">
      <Button
        testID="plan-arrange-cancel"
        label={t('common.cancel')}
        variant="ghost"
        onPress={cancelArrange}
      />
      <Txt role="bodyBold" numberOfLines={1} style={styles.fill} testID="plan-arrange-title">
        {t('plan.arrange.title')}
      </Txt>
      <Button testID="plan-arrange-done" label={t('common.done')} onPress={finishArrange} />
    </Stack>
  );

  // A day as its row names it, such as "Mon 21".
  const dayShort = (day: string | null) =>
    day == null
      ? t('weekPlan.anyDay')
      : `${formatWeekdayName(day, 'short')} ${Number(day.slice(8))}`;

  const figureCell = (text: string, spoken?: string) => (
    <Txt
      role="caption"
      tone="secondary"
      numberOfLines={1}
      style={styles.cell}
      accessibilityLabel={spoken}
    >
      {text}
    </Txt>
  );

  const slotLong = (slot: Slot) =>
    slot === ANY_SLOT ? t('weekPlan.anyDay') : formatWeekdayName(slot);

  const moveEntry = (entry: FfiPlanWeekEntry, to: Slot, name: string) => {
    setArrange((cur) =>
      cur ? { ...cur, moved: place(cur.moved, entry.key, originOf(cur.base, entry.key), to) } : cur
    );
    AccessibilityInfo.announceForAccessibility(
      t('plan.arrange.landed', { name, day: slotLong(to) })
    );
  };

  const startDrag = () => {
    setDragging(true);
    fingerY.current = null;
    dragFrame.current = null;
    listShift.set(0);
    const startOffset = listOffset.current;
    viewportRef.current?.measureInWindow((_x, top, _width, height) => {
      dragFrame.current = { top, height, startOffset };
    });
  };
  const endDrag = () => {
    fingerY.current = null;
    setDragging(false);
  };
  const trackFinger = (absoluteY: number) => {
    fingerY.current = absoluteY;
  };

  const dropEntry = (entry: FfiPlanWeekEntry, from: Slot, name: string, dy: number) => {
    const block = blockAt.get(from);
    const own = rowAt.current.get(entry.key);
    if (!block || !own) return;
    const blocks = [...blockAt].map(([slot, b]) => ({ slot, ...b }));
    // The list may have scrolled under the drag, so the drop is measured where the list is now.
    const scrolled = listOffset.current - (dragFrame.current?.startOffset ?? listOffset.current);
    const target = slotAtOffset(blocks, block.y + own.y + own.height / 2 + dy + scrolled);
    if (target != null && target !== from) moveEntry(entry, target, name);
  };

  const entryRow = (day: FfiPlanWeekDay, entry: FfiPlanWeekEntry, index: number) => {
    const dayDate = day.day ?? null;
    const dayText = index > 0 ? '' : dayShort(dayDate);
    const dayLong = dayDate == null ? t('weekPlan.anyDay') : formatWeekdayName(dayDate);
    const raceShown = opensRace(entry);
    const title = entry.line ? lineName(entry.line, t) : entry.name;
    const name = raceShown ? `${raceLabel(entry.priority, t)} \u00B7 ${title}` : title;
    const figuresShown = hasFigures(entry);
    const planned = entry.plannedSeconds != null ? formatDuration(entry.plannedSeconds) : ABSENT;
    const passed = entryPassed(entry, sunday, today);
    const done =
      entry.doneSeconds != null ? formatDuration(entry.doneSeconds) : passed ? ABSENT : '';
    const unpaired = entry.doneSeconds == null && passed;
    const spoken = [
      dayLong,
      name,
      entry.owner === FfiPlanOwner.Source ? t('weekPlan.source') : undefined,
      figuresShown
        ? `${t('plan.planned')} ${entry.plannedSeconds != null ? planned : t('common.noData')}`
        : undefined,
      figuresShown && entry.doneSeconds != null ? `${t('plan.done')} ${done}` : undefined,
      figuresShown && unpaired ? t('plan.noActivityPaired') : undefined,
    ]
      .filter((part) => part != null && part !== '')
      .join(', ');
    const slot = slotOf(day.day);
    const row = (hold?: () => void, actions?: AccessibleAction[]) => (
      <PlanRow
        key={entry.key}
        dayText={dayText}
        sport={entry.sport === '' ? undefined : entry.sport}
        name={name}
        nameTestID={`plan-entry-name-${entry.key}`}
        testID={`plan-entry-${entry.key}`}
        accessibilityLabel={spoken}
        onPress={
          arranging
            ? noop
            : raceShown
              ? () => void showRace(entry.owner, entry.key, monday, dayDate)
              : () => void openDay(dayDate, daySheetEntries(day.entries))
        }
        onHold={hold}
        actions={actions}
        stacked={large}
        trailing={
          arranging ? undefined : figuresShown ? (
            <>
              {figureCell(planned)}
              {figureCell(done, unpaired ? t('plan.noActivityPaired') : undefined)}
            </>
          ) : (
            <>
              {figureCell('')}
              {figureCell('')}
            </>
          )
        }
      />
    );
    if (arrange) {
      if (!canArrange(entry)) {
        return (
          <View key={entry.key} style={styles.fixedRow}>
            {row()}
          </View>
        );
      }
      const slots = slotsOf(arrange.base);
      const up = stepSlot(slots, slot, -1);
      const down = stepSlot(slots, slot, 1);
      return (
        <View key={entry.key} onLayout={(e) => rowAt.current.set(entry.key, e.nativeEvent.layout)}>
          <ArrangeRow
            entryKey={entry.key}
            name={name}
            hasUp={up != null}
            hasDown={down != null}
            showHandle={!large}
            onMove={(by) => {
              const to = by < 0 ? up : down;
              if (to != null) moveEntry(entry, to, name);
            }}
            onDragStart={startDrag}
            onDragEnd={endDrag}
            onDragMove={trackFinger}
            onDrop={(dy) => dropEntry(entry, slot, name, dy)}
            scrollShift={listShift}
          >
            {row()}
          </ArrangeRow>
        </View>
      );
    }
    // Only a line of the athlete's own moves, copies or goes; a source's entry has none.
    const line = entry.line;
    if (!line) return row();
    const holdEntries: MenuPopupAction[] = [
      ...(line.day != null
        ? [
            {
              key: 'tomorrow',
              label: t('weekPlan.tomorrow'),
              onPress: () => quickChange('tomorrow', line),
            },
          ]
        : []),
      {
        key: 'next-week',
        label: t('weekPlan.nextWeek'),
        onPress: () => quickChange('next-week', line),
      },
      { key: 'pick', label: t('weekPlan.pickDay'), onPress: () => void openMove('move', line) },
      { key: 'copy', label: t('weekPlan.copyTitle'), onPress: () => void openMove('copy', line) },
      {
        key: 'remove',
        label: t('weekPlan.remove'),
        destructive: true,
        onPress: () => quickChange('remove', line),
      },
    ];
    return (
      <EntryMenu key={entry.key} entries={holdEntries}>
        {row}
      </EntryMenu>
    );
  };

  // The engine lists Any day first, the screen draws it last, as the card does.
  const shown = arrange?.base ?? week?.days;
  const arranged = arrange ? arrangedEntries(arrange.base, arrange.moved) : null;
  const days = shown
    ? [...shown.slice(1), ...shown.slice(0, 1)].map((day) => ({
        ...day,
        entries: arranged?.get(slotOf(day.day)) ?? day.entries,
      }))
    : [];
  const dayRows = days.map((day) => {
    const slot = slotOf(day.day);
    // A day is a fixed place to drop on, empty or not, so its box is measured.
    if (day.entries.length > 0) {
      return (
        <View
          key={slot}
          onLayout={(e: LayoutChangeEvent) => blockAt.set(slot, e.nativeEvent.layout)}
        >
          {day.entries.map((entry, i) => entryRow(day, entry, i))}
        </View>
      );
    }
    const dayDate = day.day ?? null;
    const dayLong = dayDate == null ? t('weekPlan.anyDay') : formatWeekdayName(dayDate);
    const empty = (
      <PlanRow
        dayText={dayShort(dayDate)}
        testID={`plan-day-${dayDate ?? 'any'}`}
        accessibilityLabel={t('weekPlan.addTo', { day: dayLong })}
        onPress={arranging ? noop : () => void openLine(null, dayDate ?? undefined)}
        trailing={arranging ? undefined : <Icon name="plus" size={iconSize.sm} color={ink} />}
        stacked={large}
      />
    );
    return arranging ? (
      <View
        key={slot}
        style={styles.fixedRow}
        onLayout={(e: LayoutChangeEvent) => blockAt.set(slot, e.nativeEvent.layout)}
      >
        {empty}
      </View>
    ) : (
      <View key={slot}>{empty}</View>
    );
  });

  const list = (
    <Stack gap="xs" style={styles.list}>
      <Stack
        row
        justify="end"
        gap="sm"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {figureCell(t('plan.columnPlanned'))}
        {figureCell(t('plan.columnDone'))}
      </Stack>
      <Divider />
      {dayRows}
      <NavRow
        testID="plan-other-activities"
        title={t('plan.otherActivities')}
        subtitle={String(head?.unplannedActivities ?? 0)}
        inset="none"
        disabled={unplanned.length === 0}
        onPress={() => void openActivities(unplanned.map(dayActivityOf))}
      />
      <Stack row>
        <Button
          testID="plan-copy"
          label={t('weekPlan.copy')}
          variant="ghost"
          onPress={() => void openCopy()}
        />
      </Stack>
    </Stack>
  );

  // The menu holds the share action always, and the Undo of the last change while there is one.
  const menuEntries: MenuPopupAction[] = [
    {
      key: 'share',
      label: t('plan.share.title'),
      ...chromeMenuIcon('share'),
      testID: 'plan-menu-share',
      onPress: () => void openSheet('sheets/plan-share', { first: monday, today }),
    },
    ...(week && !arranging
      ? [
          {
            key: 'arrange',
            label: t('plan.arrange.menu'),
            icon: 'drag' as const,
            testID: 'plan-menu-arrange',
            onPress: () => setArrange({ base: week.days, moved: {} }),
          },
        ]
      : []),
    {
      key: 'add-race',
      label: t('weekPlan.addRace'),
      icon: 'flag-checkered',
      testID: 'plan-menu-add-race',
      onPress: () => void openLine(null, today, true),
    },
    {
      key: 'move-week',
      label: t('weekPlan.moveWeekTitle'),
      icon: 'calendar-arrow-right',
      testID: 'plan-menu-move-week',
      onPress: () => void openMoveWeek(),
    },
    {
      key: 'assign',
      label: t('weekPlan.assignTitle'),
      icon: 'playlist-check',
      testID: 'plan-menu-assign',
      onPress: () => navigateTo('/plan-assign'),
    },
    {
      key: 'library',
      label: t('planLibrary.title'),
      icon: 'bookshelf',
      testID: 'plan-menu-library',
      onPress: () => navigateTo('/plan-library'),
    },
    ...(last
      ? [
          {
            key: 'undo',
            label: t('plan.undoLast', { change: last.label }),
            icon: 'undo' as const,
            testID: 'plan-menu-undo',
            onPress: undoLast,
          },
        ]
      : []),
  ];

  const switcher = (
    <View style={styles.switcher}>
      <SegmentedSwitch
        testID="plan-view-switch"
        value={view}
        onChange={(next) => {
          setFootWeek(null);
          setView(next);
        }}
        options={[
          { value: 'week', label: t('plan.weeks.switchWeek') },
          { value: 'weeks', label: t('plan.weeks.switchWeeks') },
        ]}
      />
    </View>
  );

  if (view === 'weeks') {
    return (
      <ScreenSafeAreaView testID="plan-screen">
        <RouterStack.Screen options={{ headerRight: () => <PlanMenu entries={menuEntries} /> }} />
        {switcher}
        <PlanWeeksView
          key={footWeek ?? 'this-week'}
          footWeek={footWeek}
          onOpenRace={(race) =>
            void showRace(race.owner, race.key, weekOf(race.day).monday, race.day)
          }
          today={today}
          thisMonday={thisMonday}
          version={version}
          onOpenWeek={(week) => {
            setMonday(week);
            setView('week');
          }}
          onAddRace={() => void openLine(null, today, true)}
          onRelocate={openWeeks}
          onSaveAsPlan={saveAsPlan}
        />
      </ScreenSafeAreaView>
    );
  }

  return (
    <ScreenSafeAreaView testID="plan-screen">
      <RouterStack.Screen
        options={{
          headerRight: () => <PlanMenu entries={menuEntries} />,
        }}
      />
      {switcher}
      {large ? null : top}
      <View ref={viewportRef} style={styles.fill}>
        <ScrollView
          ref={listRef}
          style={styles.fill}
          scrollEnabled={!dragging}
          scrollEventThrottle={16}
          onScroll={(e) => {
            listOffset.current = e.nativeEvent.contentOffset.y;
          }}
          onContentSizeChange={(_width, height) => {
            listSpan.current = height;
          }}
          contentContainerStyle={{ paddingBottom: spacing.md + (large ? scrollEnd : 0) }}
          testID="plan-scroll"
        >
          {large ? top : null}
          {list}
          {large ? (arranging ? arrangeBar : bar) : null}
        </ScrollView>
      </View>
      {large ? null : arranging ? arrangeBar : bar}
    </ScreenSafeAreaView>
  );
}

/** A row's hold menu: the same choices as its screen reader actions, one list for both. */
function EntryMenu({
  entries,
  children,
}: {
  entries: MenuPopupAction[];
  children: (hold: () => void, actions: AccessibleAction[]) => React.ReactElement;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const actions = entries.map((e) => ({ name: e.key, label: e.label, run: e.onPress }));
  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      {children(() => setOpen(true), actions)}
    </MenuPopup>
  );
}

/** The Plan header's overflow menu. */
function PlanMenu({ entries }: { entries: MenuPopupAction[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      <IconButton
        testID="plan-overflow-menu"
        accessibilityLabel={t('activity.moreActions')}
        onPress={() => setOpen(true)}
      >
        <IconButton.Glyph name="dots-vertical" size={iconSize.lg} />
      </IconButton>
    </MenuPopup>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  switcher: { paddingHorizontal: layout.screenPadding, paddingTop: spacing.sm },
  top: { paddingHorizontal: layout.screenPadding, paddingTop: spacing.sm },
  figure: { flex: 1 },
  noteRow: { minHeight: layout.minTapTarget, alignItems: 'center' },
  list: { paddingHorizontal: layout.screenPadding, paddingTop: spacing.sm },
  fixedRow: { paddingLeft: layout.minTapTarget, paddingRight: layout.minTapTarget * 2 },
  cell: { width: layout.minTapTarget + spacing.sm, textAlign: 'right' },
  bar: {
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.xs,
  },
});

export default withScreenBoundary(PlanScreen, 'Plan');
