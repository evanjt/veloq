/**
 * Calendar performance history for a section.
 * Shows a collapsible year > month breakdown of traversal times and PRs.
 */

import { useMetricSystem } from '@/shared/app';
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiPaceText } from 'veloqrs';
import { getIntlLocale } from '@/shared/format/format';
import { formatAttemptFigure, type AttemptBasis } from '@/features/routes/lib/attemptBasis';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { markedRowStyle } from '@/shared/ui/Card';
import { Card, CardHeader, CollapsibleSection, GoldTrophy, PressTarget, Stack } from '@/shared/ui';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { rowIsMarked, rowPressAction, useRowPress } from '@/shared/app/rowFocus';
import type { MapSelection } from '@/shared/app/mapSelection';
import { directionColour } from '@/features/routes/lib/directionColour';
import { attemptCountKeys } from '@/features/routes/lib/detailPeek';
import { DirectionArrow, directionWord } from './DirectionCue';

interface CalendarDirectionBest {
  count: number;
  bestTime: number;
  bestPace: number;
  /** `bestPace` as the engine's pace text, for a sport read as a pace. */
  bestPaceText?: FfiPaceText | null | undefined;
  bestActivityId: string;
  bestActivityName: string;
}

interface CalendarMonthSummary {
  month: number;
  /** Laps, both directions. */
  traversalCount: number;
  /** Distinct activities those laps came from. */
  activityCount: number;
  forward?: CalendarDirectionBest;
  reverse?: CalendarDirectionBest;
}

interface CalendarYearSummary {
  year: number;
  /** Laps, both directions. */
  traversalCount: number;
  /** Distinct activities those laps came from. */
  activityCount: number;
  forward?: CalendarDirectionBest;
  reverse?: CalendarDirectionBest;
  months: CalendarMonthSummary[];
}

export interface CalendarSummary {
  years: CalendarYearSummary[];
  forwardPr?: CalendarDirectionBest;
  reversePr?: CalendarDirectionBest;
  /** The forward record's outing started no more than the recent record window before now. */
  forwardPrIsRecent?: boolean | undefined;
  /** The reverse record's outing started no more than the recent record window before now. */
  reversePrIsRecent?: boolean | undefined;
  sectionDistance: number;
}

interface SectionStatsCardsProps {
  calendarSummary: CalendarSummary;
  isDark: boolean;
  /** Whose calendar it is: a route's rows count its activities, a section's its traversals. */
  subject?: 'route' | 'section' | undefined;
  /** What the year and month bests read as, the basis the chart plots on. */
  basis: AttemptBasis;
  referenceActivityId?: string | undefined;
  /** The attempts the card's Peek counts for the range and sport on show. */
  rangeCount?: number | undefined;
  /**
   * Every activity's time stream is read, so the overall bests are the
   * record. Until then they draw no record mark. Absent means settled.
   */
  recordsSettled?: boolean | undefined;
  /** The scroll the calendar sits in, which moves to the month row a selection marks. */
  scrollRef?: React.RefObject<ScrollViewInstance | null> | undefined;
}

/** The month row whose entry is the selected effort, or null when no month entry is that effort. */
function markedMonthOf(
  summary: CalendarSummary,
  selection: MapSelection | null
): { year: number; month: number; activityId: string } | null {
  if (selection === null || selection.kind !== 'effort') return null;
  for (const year of summary.years) {
    for (const month of year.months) {
      const entries = [month.forward, month.reverse];
      const marked = entries.some(
        (entry) =>
          entry !== undefined &&
          rowIsMarked(selection, { kind: 'effort', id: entry.bestActivityId })
      );
      if (marked) return { year: year.year, month: month.month, activityId: selection.id };
    }
  }
  return null;
}

function monthRowKey(marked: { year: number; month: number; activityId: string }): string {
  return `${marked.year}-${marked.month}-${marked.activityId}`;
}

export function SectionStatsCards({
  calendarSummary,
  isDark,
  subject = 'section',
  basis,
  referenceActivityId,
  rangeCount,
  recordsSettled = true,
  scrollRef,
}: SectionStatsCardsProps) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const { selection, press } = useRowPress();
  const isMetric = useMetricSystem();
  const [expandedYears, setExpandedYears] = useState<Set<number>>(() => new Set());
  const marked = useMemo(
    () => markedMonthOf(calendarSummary, selection),
    [calendarSummary, selection]
  );
  const markedKey = marked ? monthRowKey(marked) : null;
  const markedYear = marked?.year ?? null;
  const markedRow = useRef<ViewInstance>(null);
  // The month row a press on this card just focused. It is on the screen already, so it stays put.
  const ownPressKey = useRef<string | null>(null);

  // A selection that marks a row of a collapsed year opens the year, so the row exists to scroll to.
  // It is set while rendering, once per selection, so the row is in the commit that shows it.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (markedKey !== openedFor) {
    setOpenedFor(markedKey);
    if (markedYear !== null && !expandedYears.has(markedYear)) {
      setExpandedYears(new Set(expandedYears).add(markedYear));
    }
  }

  const markedYearOpen = markedYear !== null && expandedYears.has(markedYear);
  useEffect(() => {
    const row = markedRow.current;
    const scroll = scrollRef?.current;
    const content = scroll?.getInnerViewRef?.();
    if (markedKey === null || !row || !scroll || !content) return;
    if (ownPressKey.current === markedKey) {
      ownPressKey.current = null;
      return;
    }
    row.measureLayout(content, (_x: number, y: number) => {
      requestAnimationFrame(() =>
        scroll.scrollTo({ y: Math.max(0, y - spacing.sm), animated: false })
      );
    });
  }, [markedKey, markedYearOpen, scrollRef]);

  const pressMonthEntry = (year: number, month: number, activityId: string, open: () => void) => {
    const subject = { kind: 'effort', id: activityId } as const;
    if (rowPressAction(selection, subject) === 'focus') {
      ownPressKey.current = monthRowKey({ year, month, activityId });
    }
    press(subject, open);
  };

  const toggleYear = useCallback((year: number) => {
    setExpandedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) {
        next.delete(year);
      } else {
        next.add(year);
      }
      return next;
    });
  }, []);

  const monthNames = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(getIntlLocale(), { month: 'short' });
    return Array.from({ length: 12 }, (_, i) => formatter.format(new Date(2024, i, 1)));
  }, []);

  const formatBest = (entry: CalendarDirectionBest) =>
    formatAttemptFigure(basis, entry.bestTime, entry.bestPaceText, isMetric);
  const countWords = attemptCountKeys(subject);
  const countOf = (entry: { traversalCount: number; activityCount: number }) =>
    subject === 'route' ? entry.activityCount : entry.traversalCount;

  if (calendarSummary.years.length < 1) {
    return null;
  }

  const forwardPr = recordsSettled ? calendarSummary.forwardPr : undefined;
  const reversePr = recordsSettled ? calendarSummary.reversePr : undefined;
  const forwardPrIsRecent = recordsSettled && calendarSummary.forwardPrIsRecent === true;
  const reversePrIsRecent = recordsSettled && calendarSummary.reversePrIsRecent === true;
  // The trophy marks the record and nothing else, in the one gold on every
  // row. A year's best that is not the record is told by its bold time.
  const forwardColour = directionColour('forward', isDark);
  const reverseColour = directionColour('reverse', isDark);
  // A lone year holding every attempt the Peek counts states the Peek's count and best again.
  // The calendar can count laps the Peek does not, and then the year's figures are its own.
  const [onlyYear, ...otherYears] = calendarSummary.years;
  const isWholeRange =
    otherYears.length === 0 &&
    rangeCount !== undefined &&
    onlyYear !== undefined &&
    countOf(onlyYear) === rangeCount;

  return (
    <Card variant="flat" padding="none" testID="section-calendar">
      {/* The rows run to the card's edge, so the title takes the row inset. */}
      <View style={styles.calendarHeader}>
        <CardHeader title={t('sections.allEfforts')} testID="section-calendar-header" />
      </View>
      <View style={styles.calendarSection}>
        {calendarSummary.years.map((yearData) => {
          const isYearExpanded = expandedYears.has(yearData.year);
          const yearFwd = yearData.forward;
          const yearRev = yearData.reverse;
          const formatYearBest = (entry: CalendarDirectionBest | undefined) =>
            entry ? formatBest(entry) : '';
          const isYearFwdPr =
            yearFwd && forwardPr && yearFwd.bestActivityId === forwardPr.bestActivityId;
          const isYearRevPr =
            yearRev && reversePr && yearRev.bestActivityId === reversePr.bestActivityId;

          return (
            <View key={yearData.year}>
              <CollapsibleSection
                testID={`calendar-year-${yearData.year}`}
                title={String(yearData.year)}
                accessibilityLabel={`${t('stats.year')} ${yearData.year}`}
                expanded={isYearExpanded}
                onToggle={() => toggleYear(yearData.year)}
                headerRight={
                  <View style={styles.calendarYearFigures}>
                    {isWholeRange ? null : (
                      <Text style={[styles.calendarYearSubtitle, isDark && styles.textSecondary]}>
                        {yearFwd && yearRev ? (
                          <>
                            {`${t(countWords.count, { count: countOf(yearData) })} · `}
                            <DirectionArrow
                              direction="forward"
                              color={forwardColour}
                              size={iconSize.xs}
                            />
                            {` ${directionWord(t, 'forward')} `}
                            <Text testID={`year-best-forward-${yearData.year}`}>
                              {formatYearBest(yearFwd)}
                            </Text>
                            {'  '}
                            <DirectionArrow
                              direction="reverse"
                              color={reverseColour}
                              size={iconSize.xs}
                            />
                            {` ${directionWord(t, 'reverse')} `}
                            <Text testID={`year-best-reverse-${yearData.year}`}>
                              {formatYearBest(yearRev)}
                            </Text>
                          </>
                        ) : (
                          t(countWords.summary, {
                            count: countOf(yearData),
                            time: formatYearBest(yearFwd ?? yearRev),
                          })
                        )}
                      </Text>
                    )}
                    {isYearFwdPr ? (
                      <View style={styles.calendarTrophy}>
                        <GoldTrophy
                          size={iconSize.sm}
                          shine={forwardPrIsRecent}
                          label={t(
                            forwardPrIsRecent ? 'a11y.newPersonalRecord' : 'a11y.personalRecord'
                          )}
                        />
                        {yearRev ? (
                          <DirectionArrow
                            direction="forward"
                            color={forwardColour}
                            size={iconSize.xs}
                          />
                        ) : null}
                      </View>
                    ) : null}
                    {isYearRevPr ? (
                      <View style={styles.calendarTrophy}>
                        <GoldTrophy
                          size={iconSize.sm}
                          shine={reversePrIsRecent}
                          label={t(
                            reversePrIsRecent ? 'a11y.newPersonalRecord' : 'a11y.personalRecord'
                          )}
                        />
                        {yearFwd ? (
                          <DirectionArrow
                            direction="reverse"
                            color={reverseColour}
                            size={iconSize.xs}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                }
              >
                {yearData.months.map((monthData) => {
                  const fwd = monthData.forward;
                  const rev = monthData.reverse;
                  const isMonthFwdYearBest =
                    fwd && yearFwd && fwd.bestActivityId === yearFwd.bestActivityId;
                  const isMonthRevYearBest =
                    rev && yearRev && rev.bestActivityId === yearRev.bestActivityId;
                  const isMonthFwdOverallPr =
                    fwd && forwardPr && fwd.bestActivityId === forwardPr.bestActivityId;
                  const isMonthRevOverallPr =
                    rev && reversePr && rev.bestActivityId === reversePr.bestActivityId;

                  const isMarkedMonth =
                    marked?.year === yearData.year && marked.month === monthData.month;

                  return (
                    <View
                      key={monthData.month}
                      ref={isMarkedMonth ? markedRow : undefined}
                      testID={`calendar-month-${yearData.year}-${monthData.month}`}
                      style={[styles.calendarMonthRow, isDark && styles.calendarMonthRowDark]}
                    >
                      <Text style={[styles.calendarMonthName, isDark && styles.textSecondary]}>
                        {monthNames[monthData.month - 1]}
                      </Text>
                      <Text
                        style={[styles.calendarMonthCount, isDark && styles.textSecondary]}
                        numberOfLines={2}
                      >
                        {t(countWords.count, { count: countOf(monthData) })}
                      </Text>
                      <View style={styles.calendarMonthEntries}>
                        {fwd ? (
                          <Stack row>
                            {/* press-area: a table cell that selects an effort */}
                            <PressTarget
                              style={[
                                styles.calendarMonthEntry,
                                rowIsMarked(selection, {
                                  kind: 'effort',
                                  id: fwd.bestActivityId,
                                }) && markedRowStyle,
                              ]}
                              accessibilityRole="button"
                              accessibilityState={{
                                selected: rowIsMarked(selection, {
                                  kind: 'effort',
                                  id: fwd.bestActivityId,
                                }),
                              }}
                              accessibilityLabel={`${directionWord(t, 'forward')}, ${formatBest(fwd)}, ${fwd.bestActivityName}`}
                              onPress={() =>
                                pressMonthEntry(
                                  yearData.year,
                                  monthData.month,
                                  fwd.bestActivityId,
                                  () => openDetail({ kind: 'activity', id: fwd.bestActivityId })
                                )
                              }
                            >
                              <DirectionArrow
                                direction="forward"
                                color={forwardColour}
                                size={iconSize.xs}
                              />
                              <Text
                                testID="calendar-month-time"
                                style={[
                                  styles.calendarMonthTime,
                                  isDark && styles.textLight,
                                  isMonthFwdYearBest && styles.calendarMonthTimeBest,
                                ]}
                              >
                                {formatBest(fwd)}
                              </Text>
                              {isMonthFwdOverallPr ? (
                                <GoldTrophy
                                  size={iconSize.xs}
                                  shine={forwardPrIsRecent}
                                  label={t(
                                    forwardPrIsRecent
                                      ? 'a11y.newPersonalRecord'
                                      : 'a11y.personalRecord'
                                  )}
                                />
                              ) : null}
                              {isMonthFwdOverallPr ? (
                                <Text style={[styles.prTag, isDark && styles.prTagDark]}>
                                  {t('sections.legendPr')}
                                </Text>
                              ) : null}
                              {fwd.bestActivityId === referenceActivityId ? (
                                <Text style={[styles.referenceTag, isDark && styles.textSecondary]}>
                                  {t('sections.legendReference')}
                                </Text>
                              ) : null}
                            </PressTarget>
                          </Stack>
                        ) : null}
                        {rev ? (
                          <Stack row>
                            {/* press-area: a table cell that selects an effort */}
                            <PressTarget
                              style={[
                                styles.calendarMonthEntry,
                                rowIsMarked(selection, {
                                  kind: 'effort',
                                  id: rev.bestActivityId,
                                }) && markedRowStyle,
                              ]}
                              accessibilityRole="button"
                              accessibilityState={{
                                selected: rowIsMarked(selection, {
                                  kind: 'effort',
                                  id: rev.bestActivityId,
                                }),
                              }}
                              accessibilityLabel={`${directionWord(t, 'reverse')}, ${formatBest(rev)}, ${rev.bestActivityName}`}
                              onPress={() =>
                                pressMonthEntry(
                                  yearData.year,
                                  monthData.month,
                                  rev.bestActivityId,
                                  () => openDetail({ kind: 'activity', id: rev.bestActivityId })
                                )
                              }
                            >
                              <DirectionArrow
                                direction="reverse"
                                color={reverseColour}
                                size={iconSize.xs}
                              />
                              <Text
                                testID="calendar-month-time"
                                style={[
                                  styles.calendarMonthTime,
                                  isDark && styles.textLight,
                                  isMonthRevYearBest && styles.calendarMonthTimeBest,
                                ]}
                              >
                                {formatBest(rev)}
                              </Text>
                              {isMonthRevOverallPr ? (
                                <GoldTrophy
                                  size={iconSize.xs}
                                  shine={reversePrIsRecent}
                                  label={t(
                                    reversePrIsRecent
                                      ? 'a11y.newPersonalRecord'
                                      : 'a11y.personalRecord'
                                  )}
                                />
                              ) : null}
                              {isMonthRevOverallPr ? (
                                <Text style={[styles.prTag, isDark && styles.prTagDark]}>
                                  {t('sections.legendPr')}
                                </Text>
                              ) : null}
                              {rev.bestActivityId === referenceActivityId ? (
                                <Text style={[styles.referenceTag, isDark && styles.textSecondary]}>
                                  {t('sections.legendReference')}
                                </Text>
                              ) : null}
                            </PressTarget>
                          </Stack>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </CollapsibleSection>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

// Room for "12 traversals" on one line; a longer word wraps to a second.
const MONTH_COUNT_WIDTH = 72;
const STATS_LABEL_INSET = spacing.md + iconSize.md + spacing.xs;

const styles = StyleSheet.create({
  textLight: {
    color: colors.textOnFill,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
  calendarHeader: {
    paddingTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  calendarSection: {},
  calendarYearFigures: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: spacing.xs,
    marginRight: spacing.xs,
  },
  calendarYearSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
    flexShrink: 1,
    textAlign: 'right',
  },
  calendarTrophy: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: spacing.xs,
  },
  calendarMonthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    paddingLeft: STATS_LABEL_INSET,
    paddingRight: spacing.md,
    gap: spacing.sm,
  },
  calendarMonthRowDark: {},
  calendarMonthName: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    width: 36,
  },
  calendarMonthCount: {
    ...typography.caption,
    color: colors.textSecondary,
    width: MONTH_COUNT_WIDTH,
  },
  calendarMonthEntries: {
    flex: 1,
    gap: spacing.xxs,
  },
  calendarMonthEntry: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: layout.minTapTarget,
  },
  // The time fills the entry but never shrinks below its own width; the tags
  // after it give way first.
  calendarMonthTime: {
    ...typography.bodySmall,
    color: colors.textPrimary,
    flexGrow: 1,
    flexShrink: 0,
  },
  calendarMonthTimeBest: {
    ...typography.bodySmallBold,
  },
  // The word beside the trophy. The trophy alone told an overall best from a
  // year's best by hue, which is the one thing a mark may not do on its own.
  prTag: {
    ...typography.captionBold,
    color: colors.achievementText,
    marginLeft: spacing.xs,
  },
  prTagDark: {
    color: darkColors.achievementText,
  },
  referenceTag: {
    ...typography.captionBold,
    color: colors.textSecondary,
    flexShrink: 1,
  },
});
