import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { fitness, type FfiPlanNextRace, type FfiPlanWeeks, type FfiPlanWeeksRow } from 'veloqrs';

import { raceLabel, weekRange } from '@/features/fitness';
import { useTheme } from '@/shared/app';
import { ABSENT } from '@/shared/format/absent';
import { formatDurationHuman, formatMonthYear, formatShortDate } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { Button, IconButton, PressTarget, Stack, Txt } from '@/shared/ui';
import { useLargeText } from '@/shared/ui/useLargeText';
import { iconSize, layout, spacing, surface } from '@/theme';

import {
  barShare,
  earlierRunStart,
  lastWeekShown,
  monthOfWeek,
  runStarts,
  WEEKS_RUN,
  weeksBetween,
} from '../lib/weeksView';

type Item =
  | { kind: 'month'; key: string; month: string }
  | { kind: 'week'; key: string; row: FfiPlanWeeksRow };

interface PlanWeeksViewProps {
  today: string;
  thisMonday: string;
  /** Moves a read on, such as after a change of the plan. */
  version: number;
  /** Opens the Week view on this Monday. */
  onOpenWeek: (monday: string) => void;
  /** Adds a line to the plan, from the race line's Add. */
  onAddRace: () => void;
  /** Opens the next race's own sheet, from a tap on the race line. */
  onOpenRace: (race: FfiPlanNextRace) => void;
  /** A Monday the list opens with at its foot, such as a race's, else it opens on this week. */
  footWeek?: string | null;
  /** Moves or copies the ticked Mondays, and answers whether it was done. */
  onRelocate: (mode: 'move' | 'copy', weeks: readonly string[]) => Promise<boolean>;
  /** Saves the ticked Mondays as a plan for reuse, and answers whether it was saved. */
  onSaveAsPlan: (weeks: readonly string[]) => Promise<boolean>;
}

/**
 * The Plan screen's Weeks view: past and ahead in one list, planned beside done. Every row has one
 * height at a text size, so loading older weeks and a sync move nothing on screen, and the bar is
 * scaled once, to the longest week of the first run, so no row on screen redraws as others arrive.
 */
export function PlanWeeksView({
  today,
  thisMonday,
  version,
  onOpenWeek,
  onAddRace,
  onOpenRace,
  footWeek,
  onRelocate,
  onSaveAsPlan,
}: PlanWeeksViewProps) {
  const { t } = useTranslation();
  const { isDark, colors: palette } = useTheme();
  const large = useLargeText();
  const { fontScale } = useWindowDimensions();
  const scale = Math.max(1, fontScale);
  const read = useEngineRead(['settings', 'calendar', 'activities'], [today, version]);

  // One week read first tells where the held weeks start and end, and the next race.
  const meta = useMemo(
    () => read(() => fitness.getPlanWeeks(thisMonday, 1, today)),
    [read, thisMonday, today]
  );
  const floor = meta?.firstWeek ?? null;
  const [loadedFrom, setLoadedFrom] = useState<string | null>(null);
  // A week asked for at the foot is read with a run before it, however far back it is.
  const anchor = footWeek && footWeek < thisMonday ? footWeek : thisMonday;
  const defaultFrom = floor ? earlierRunStart(anchor, floor) : anchor;
  const from = loadedFrom != null && loadedFrom < defaultFrom ? loadedFrom : defaultFrom;
  const shownLast = lastWeekShown(thisMonday, meta?.lastPlannedWeek);
  const last = footWeek && footWeek > shownLast ? footWeek : shownLast;

  const runs = useMemo(
    () =>
      read(() => {
        const total = weeksBetween(from, last);
        return runStarts(from, last)
          .map((start, i) =>
            fitness.getPlanWeeks(start, Math.min(WEEKS_RUN, total - i * WEEKS_RUN), today)
          )
          .filter((run): run is FfiPlanWeeks => run != null);
      }),
    [read, from, last, today]
  );
  const rows = useMemo(() => runs.flatMap((run) => run.rows), [runs]);

  // Scaled once, so a row on screen never redraws; a later longer week fills its bar.
  const [longest, setLongest] = useState(0);
  if (longest === 0 && rows.length > 0) {
    setLongest(Math.max(...rows.map((row) => Math.max(row.plannedSeconds, row.doneSeconds))));
  }

  const items = useMemo(() => {
    const out: Item[] = [];
    let month = '';
    for (const row of rows) {
      const m = monthOfWeek(row.week);
      if (m !== month) {
        month = m;
        out.push({ kind: 'month', key: `m-${m}`, month: formatMonthYear(`${m}-01`) });
      }
      out.push({ kind: 'week', key: row.week, row });
    }
    return out;
  }, [rows]);

  const rowHeight = Math.ceil((layout.minTapTarget + spacing.md) * scale * (large ? 2 : 1));
  const monthHeight = Math.ceil((spacing.lg + spacing.sm) * scale);
  const heightOf = useCallback(
    (item: Item) => (item.kind === 'month' ? monthHeight : rowHeight),
    [monthHeight, rowHeight]
  );
  const offsets = useMemo(() => {
    let at = 0;
    return items.map((item) => {
      const offset = at;
      at += heightOf(item);
      return offset;
    });
  }, [items, heightOf]);

  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const toggle = (week: string) =>
    setTicked((prev) =>
      prev.includes(week) ? prev.filter((w) => w !== week) : [...prev, week].sort()
    );

  const listRef = useRef<FlatList<Item>>(null);
  const top = useRef(0);
  const onViewable = useCallback(
    ({ viewableItems }: { viewableItems: { item: Item; index: number | null | undefined }[] }) => {
      const first = viewableItems.find((v) => v.item.kind === 'week');
      top.current = first?.index ?? 0;
    },
    []
  );
  const thisIndex = items.findIndex((i) => i.kind === 'week' && i.row.week === thisMonday);
  // A screenful: what fits in the window, a row at a time.
  const { height: windowHeight } = useWindowDimensions();
  const screenful = Math.max(1, Math.floor(windowHeight / rowHeight) - 2);
  const footIndex = footWeek
    ? items.findIndex((i) => i.kind === 'week' && i.row.week === footWeek)
    : -1;
  // The first row shown: the foot week's screenful back, else the week before this one.
  const firstIndex =
    footIndex >= 0 ? Math.max(0, footIndex - screenful + 1) : Math.max(0, thisIndex - 1);
  const stepTo = (index: number) => {
    const at = Math.min(Math.max(0, index), Math.max(0, items.length - 1));
    listRef.current?.scrollToIndex({ index: at, animated: true });
    const item = items[at];
    if (item?.kind === 'week') {
      AccessibilityInfo.announceForAccessibility(weekRange(item.row.week, t));
    }
  };

  const loadEarlier = () => {
    if (!floor || from <= floor) return;
    setLoadedFrom(earlierRunStart(from, floor));
  };

  const race = meta?.nextRace ?? null;
  const raceLine = (race: FfiPlanNextRace | null) => {
    if (!race) {
      return (
        <Stack row justify="between" gap="sm" style={styles.raceLine} testID="plan-weeks-race">
          <Txt role="body" tone="secondary" numberOfLines={1} style={styles.fill}>
            {t('plan.weeks.noRace')}
          </Txt>
          <Button
            testID="plan-weeks-add-race"
            label={t('weekPlan.add')}
            variant="ghost"
            onPress={onAddRace}
          />
        </Stack>
      );
    }
    const named = `${raceLabel(race.priority, t)} \u00B7 ${race.name}`;
    const when = `${formatShortDate(race.day)}, ${
      race.daysAway === 0 ? t('plan.race.today') : t('plan.weeks.days', { count: race.daysAway })
    }`;
    return (
      <PressTarget
        testID="plan-weeks-race-press"
        accessibilityRole="button"
        accessibilityLabel={`${named}, ${when}`}
        onPress={() => onOpenRace(race)}
      >
        <Stack row justify="between" gap="sm" style={styles.raceLine} testID="plan-weeks-race">
          <Txt role="bodyBold" numberOfLines={1} style={styles.fill}>
            {named}
          </Txt>
          <Txt role="caption" tone="secondary" numberOfLines={1}>
            {when}
          </Txt>
        </Stack>
      </PressTarget>
    );
  };

  const renderItem = ({ item }: { item: Item }) => {
    if (item.kind === 'month') {
      return (
        <View style={[styles.month, { height: monthHeight }]}>
          <Txt role="captionBold" tone="secondary" numberOfLines={1}>
            {item.month}
          </Txt>
        </View>
      );
    }
    const { row } = item;
    const words = [
      row.raceName != null ? `${raceLabel(row.racePriority, t)} \u00B7 ${row.raceName}` : '',
      row.awayDays > 0 ? t('plan.weeks.away', { count: row.awayDays }) : '',
      row.planName ?? '',
    ]
      .filter(Boolean)
      .join(' · ');
    const range = weekRange(row.week, t);
    const figures = row.held
      ? `${formatDurationHuman(row.plannedSeconds)} / ${formatDurationHuman(row.doneSeconds)}`
      : ABSENT;
    const count = t('plan.weeks.entries', { count: row.entries });
    const on = ticked.includes(row.week);
    const spoken = [
      range,
      row.thisWeek ? t('weekPlan.thisWeek') : '',
      words,
      `${t('plan.planned')} ${formatDurationHuman(row.plannedSeconds)}`,
      `${t('plan.done')} ${formatDurationHuman(row.doneSeconds)}`,
      count,
    ]
      .filter(Boolean)
      .join(', ');
    return (
      <PressTarget
        testID={`plan-weeks-row-${row.week}`}
        accessibilityRole={selecting ? 'checkbox' : 'button'}
        accessibilityState={selecting ? { checked: on } : undefined}
        accessibilityLabel={spoken}
        onPress={() => (selecting ? toggle(row.week) : onOpenWeek(row.week))}
        style={[
          styles.row,
          { height: rowHeight },
          on ? { backgroundColor: palette.divider } : null,
        ]}
      >
        <Stack row justify="between" gap="sm">
          <Txt role="bodyBold" numberOfLines={1}>
            {selecting ? `${on ? '✓ ' : '○ '}${range}` : range}
          </Txt>
          <Txt
            role="caption"
            tone="secondary"
            numberOfLines={1}
            style={styles.fill}
            testID={`plan-weeks-words-${row.week}`}
          >
            {row.thisWeek ? [t('weekPlan.thisWeek'), words].filter(Boolean).join(' · ') : words}
          </Txt>
        </Stack>
        <Stack row gap="sm" align="center" style={large ? styles.stackedFigures : undefined}>
          {large ? null : (
            <View style={[styles.track, { backgroundColor: palette.divider }]}>
              <View
                style={[
                  styles.planned,
                  {
                    width: `${barShare(row.plannedSeconds, longest) * 100}%`,
                    backgroundColor: palette.border,
                  },
                ]}
              />
              <View
                style={[
                  styles.done,
                  {
                    width: `${barShare(row.doneSeconds, longest) * 100}%`,
                    backgroundColor: palette.textSecondary,
                  },
                ]}
              />
            </View>
          )}
          <Txt role="caption" tone="secondary" numberOfLines={1}>
            {figures}
          </Txt>
          <Txt role="caption" tone="secondary" numberOfLines={1}>
            {count}
          </Txt>
        </Stack>
      </PressTarget>
    );
  };

  const held = rows.some((row) => !row.held);
  const header = (
    <>
      {raceLine(race)}
      {held && floor ? (
        <Txt role="caption" tone="secondary" style={styles.heldFrom} testID="plan-weeks-held-from">
          {t('plan.weeks.heldFrom', { date: formatShortDate(floor) })}
        </Txt>
      ) : null}
    </>
  );

  const bar = (
    <Stack row gap="sm" style={[styles.bar, surface('page', isDark)]} testID="plan-weeks-bar">
      {selecting ? (
        <>
          <Button
            testID="plan-weeks-move"
            label={t('plan.weeks.move')}
            variant="ghost"
            disabled={ticked.length === 0}
            onPress={() =>
              void onRelocate('move', ticked).then((done) => {
                if (done) {
                  setTicked([]);
                  setSelecting(false);
                }
              })
            }
          />
          <Button
            testID="plan-weeks-copy"
            label={t('plan.weeks.copy')}
            variant="ghost"
            disabled={ticked.length === 0}
            onPress={() =>
              void onRelocate('copy', ticked).then((done) => {
                if (done) {
                  setTicked([]);
                  setSelecting(false);
                }
              })
            }
          />
          <Button
            testID="plan-weeks-save-plan"
            label={t('planLibrary.saveAsPlan')}
            variant="ghost"
            disabled={ticked.length === 0}
            onPress={() =>
              void onSaveAsPlan(ticked).then((done) => {
                if (done) {
                  setTicked([]);
                  setSelecting(false);
                }
              })
            }
          />
          <View style={styles.fill} />
          <Button
            testID="plan-weeks-select-done"
            label={t('plan.weeks.done')}
            onPress={() => {
              setTicked([]);
              setSelecting(false);
            }}
          />
        </>
      ) : (
        <>
          <IconButton
            testID="plan-weeks-previous"
            accessibilityLabel={t('plan.weeks.previous')}
            onPress={() => stepTo(top.current - screenful)}
          >
            <IconButton.Glyph name="chevron-left" size={iconSize.md} />
          </IconButton>
          <Button
            testID="plan-weeks-this-week"
            label={t('weekPlan.thisWeek')}
            variant="ghost"
            onPress={() => stepTo(thisIndex)}
          />
          <IconButton
            testID="plan-weeks-next"
            accessibilityLabel={t('plan.weeks.next')}
            onPress={() => stepTo(top.current + screenful)}
          >
            <IconButton.Glyph name="chevron-right" size={iconSize.md} />
          </IconButton>
          <View style={styles.fill} />
          <Button
            testID="plan-weeks-select"
            label={t('plan.weeks.select')}
            onPress={() => setSelecting(true)}
          />
        </>
      )}
    </Stack>
  );

  return (
    <View style={styles.fill} testID="plan-weeks-view">
      {header}
      <FlatList
        ref={listRef}
        testID="plan-weeks-list"
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        extraData={`${selecting}|${ticked.join(',')}|${rowHeight}`}
        getItemLayout={(_, index) => ({
          length: heightOf(items[index] as Item),
          offset: offsets[index] ?? 0,
          index,
        })}
        initialScrollIndex={firstIndex}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        onStartReached={loadEarlier}
        onStartReachedThreshold={1}
        onViewableItemsChanged={onViewable}
        onScrollToIndexFailed={() => undefined}
        style={styles.fill}
      />
      {bar}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  raceLine: {
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.xs,
    minHeight: layout.minTapTarget,
    alignItems: 'center',
  },
  heldFrom: { paddingHorizontal: layout.screenPadding },
  month: { justifyContent: 'flex-end', paddingHorizontal: layout.screenPadding },
  row: { paddingHorizontal: layout.screenPadding, justifyContent: 'center', gap: spacing.xs },
  stackedFigures: { flexWrap: 'wrap' },
  track: {
    flex: 1,
    height: spacing.sm,
    borderRadius: layout.borderRadiusXs,
    overflow: 'hidden',
  },
  planned: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  done: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  bar: {
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.xs,
  },
});
