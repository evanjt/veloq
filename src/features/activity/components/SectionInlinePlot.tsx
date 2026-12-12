import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ViewInstance,
} from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { GestureDetector } from 'react-native-gesture-handler';
import {
  scrubRowPressProps,
  useSectionScrubGesture,
  type SectionScrubHandlers,
} from '@/features/activity/lib/sectionScrubGesture';
import type { SharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  themePalette,
  colors,
  darkColors,
  iconSize,
  layout,
  sectionPalette,
  sectionPaletteIndex,
  spacing,
  typography,
  stroke,
} from '@/theme';
import { readsAsPace } from '@/shared/activity/activityUtils';
import {
  formatDistance,
  formatDuration,
  formatShortDate,
  formatSportSpeedText,
} from '@/shared/format/format';
import {
  accessibleActions,
  type AccessibleAction,
  composeAccessibilityLabel,
  PressTarget,
  Row,
  Txt,
} from '@/shared/ui';
import { markedRowStyle } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { RankRing } from '@/shared/charts/RankRing';
import { seriesSummary, type SparklinePoint } from '@/shared/charts';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { toActivityType } from '@/types';
import { SectionSparkline } from '@/features/routes';
import type { SectionEncounter } from 'veloqrs';
import type { SectionEncounterGroup } from '@/features/activity/lib/groupSectionEncounters';
import { rowIsUnchanged } from '@/shared/ui/rowMemo';
import { NameText } from '@/shared/ui/NameText';
import { FitText } from '@/shared/ui/FitText';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { labelWords } from '@/shared/ui/buttonRowLayout';
import {
  DIRECTION_BADGE_WIDTH,
  DIRECTION_LABEL_WIDTH,
  DIRECTION_ROW_GAP,
  MARKER_SLOT_WIDTH,
  PACE_TYPE,
  SECTION_KEY_SIZE,
  SECTION_PLOT_HEIGHT,
  SECTION_PLOT_WIDTH,
  sectionMetaStacks,
  sectionRowHeight,
  sectionRowShowsRange,
  SECTION_ROW_PADDING,
} from '@/features/activity/lib/sectionInlineRowLayout';

interface SectionInlinePlotProps {
  group: SectionEncounterGroup;
  activityId: string;
  sportType?: string | undefined;
  index: number;
  isHighlighted: boolean;
  isDark: boolean;
  isMetric: boolean;
  onPress: (sectionId: string) => void;
  /** Opens the section's card, from the chevron whether or not the row is marked. */
  onOpen?: ((sectionId: string) => void) | undefined;
  onSwipeableOpen: (sectionId: string) => void;
  /** Report the outer row's measured height so the parent can compute
   *  finger-Y → row-index arithmetically instead of querying per-row layouts. */
  onRowHeight?: ((index: number, height: number) => void) | undefined;
  /** Expose the first row's outer View ref to the parent. Only row 0 needs
   *  to be measured - subsequent rows' positions are pure arithmetic. */
  firstRowRef?: ((ref: ViewInstance | null) => void) | undefined;
  /**
   * The swipe actions for this row. It takes the group rather than closing over
   * it, so the list passes one function for every row and the memo above holds
   * through a scrub that only moved the highlight.
   */
  renderRightActions: (
    group: SectionEncounterGroup,
    progress: SharedValue<number>,
    drag: SharedValue<number>
  ) => React.ReactNode;
  /**
   * What the swipe actions do, offered to a screen reader on the card, which
   * takes the swipe for itself. One function for every row, as above.
   */
  actionsFor: (group: SectionEncounterGroup) => readonly AccessibleAction[];
  swipeableRefs: React.MutableRefObject<Map<string, SwipeableMethods | null>>;
  /** The hold-to-scrub, attached to the plot so the rest of the card scrolls and swipes. */
  scrubHandlers?: SectionScrubHandlers | undefined;
}

/** Pace for foot and water sports, elapsed time otherwise, as the section charts do. */
function formatLap(
  encounter: Pick<
    SectionEncounter,
    'lapPace' | 'lapTime' | 'lapPaceMetricText' | 'lapPaceImperialText'
  >,
  sportType: string | undefined,
  isMetric: boolean
): string {
  const type = toActivityType(sportType);
  if (readsAsPace(type)) {
    return formatSportSpeedText(encounter.lapPace, type, isMetric, {
      metricText: encounter.lapPaceMetricText,
      imperialText: encounter.lapPaceImperialText,
    });
  }
  return formatDuration(encounter.lapTime);
}

/**
 * The best on the section, printed beside the distance: the elapsed time for a time sport, the
 * engine's pace text for a pace sport. A pace sport the engine sent no text for prints none,
 * since no pace is divided out here.
 */
function bestTimeText(
  encounter: Pick<SectionEncounter, 'bestTime' | 'bestPaceMetricText' | 'bestPaceImperialText'>,
  sportType: string | undefined,
  isMetric: boolean,
  t: TFunction
): string | null {
  const best = encounter.bestTime;
  if (!best) return null;
  const type = toActivityType(sportType);
  if (!readsAsPace(type)) return t('sections.bestTime', { time: formatDuration(best) });
  const text = isMetric ? encounter.bestPaceMetricText : encounter.bestPaceImperialText;
  if (!text) return null;
  return t('sections.bestTime', {
    time: formatSportSpeedText(
      0,
      type,
      isMetric,
      isMetric ? { metricText: text } : { imperialText: text }
    ),
  });
}

/** The place word a medal marks, for ranks two and three of a complete pass. */
function placeKey(
  encounter: SectionEncounter
): 'sections.placeSecond' | 'sections.placeThird' | null {
  if (!encounter.isComplete) return null;
  if (encounter.rank === 2) return 'sections.placeSecond';
  if (encounter.rank === 3) return 'sections.placeThird';
  return null;
}

/**
 * The name a screen reader speaks for a section card, which is one element.
 *
 * The section name, then each direction in the order the card draws it: the
 * direction word where the card marks one, the distance, the visits, the lap,
 * the partial word, the record, the place and the sparkline's summary, which
 * speaks its range. Each direction is composed on its own so a distance both
 * directions share is spoken for each.
 */
function sectionCardAccessibilityLabel(
  group: SectionEncounterGroup,
  sportType: string | undefined,
  isMetric: boolean,
  t: TFunction,
  sparklines: readonly (SectionSparklineData | undefined)[] = []
): string {
  const directions = group.encounters.map((encounter, i) => {
    const isReverse = encounter.direction === 'reverse';
    const isPartialDirection = encounter.direction === 'partial';
    const showDirection = !isPartialDirection && (group.hasBothDirections || isReverse);
    const place = placeKey(encounter);
    return composeAccessibilityLabel(
      isPartialDirection
        ? t('sections.partial')
        : showDirection && t(isReverse ? 'sections.reverse' : 'sections.forward'),
      formatDistance(encounter.distanceMeters, isMetric),
      encounter.historyTimes.length > 0 &&
        t('sections.traversalsCount', { count: encounter.visitCount }),
      bestTimeText(encounter, sportType, isMetric, t),
      encounter.lapTime > 0 && formatLap(encounter, sportType, isMetric),
      !encounter.isComplete && !isPartialDirection && t('sections.partial'),
      encounter.isComplete && encounter.isPr && t('a11y.personalRecord'),
      place && t(place),
      sparklines[i]?.summary
    );
  });
  return composeAccessibilityLabel(group.sectionName, ...directions);
}

/** One direction's sparkline: its points, this activity's place among them, and what it speaks. */
interface SectionSparklineData {
  points: SparklinePoint[];
  highlightIndex: number | undefined;
  name: string;
  format: (value: number) => string;
  /** Whether the faster attempt is drawn higher, as it is for a time. */
  invert: boolean;
  summary: string;
}

/**
 * The sparkline for one encounter's history, at the quantity the row's headline
 * reads: speed for a pace sport, whose pace the row prints, and the attempt time
 * otherwise, which the row prints as its elapsed time. Each attempt sits at its date.
 *
 * Show a window of up to 5 points centred on the current activity (2 before +
 * current + 2 after), shifted to stay inside the history near either end. If
 * the current activity isn't in the history, fall back to the last 5.
 */
export function sectionSparklineData(
  encounter: SectionEncounter,
  activityId: string,
  sportType: string | undefined,
  isMetric: boolean,
  t: TFunction
): SectionSparklineData | undefined {
  const total = encounter.historyTimes.length;
  if (total < 2) return undefined;

  const WINDOW_SIZE = 5;
  let startIdx = 0;
  let endIdx = total;

  if (total > WINDOW_SIZE) {
    const currentIdx = encounter.historyActivityIds.indexOf(activityId);
    if (currentIdx === -1) {
      startIdx = total - WINDOW_SIZE;
      endIdx = total;
    } else {
      const half = Math.floor(WINDOW_SIZE / 2);
      startIdx = currentIdx - half;
      endIdx = currentIdx + half + 1;
      if (startIdx < 0) {
        endIdx += -startIdx;
        startIdx = 0;
      }
      if (endIdx > total) {
        startIdx -= endIdx - total;
        endIdx = total;
      }
      if (startIdx < 0) startIdx = 0;
    }
  }

  const type = toActivityType(sportType);
  const pace = readsAsPace(type);
  // Speed is the quantity for a pace sport, whose pace the row prints. Every other sport's
  // headline is its elapsed time, so its sparkline plots the attempt times, and a lower time
  // is drawn higher.
  const name = t(pace ? 'chartTypes.pace' : 'charts.column.time');
  const points: SparklinePoint[] = [];
  // The engine writes each point's pace, and the plot prints only its points.
  const paceTexts = new Map<number, string>();
  let highlightIndex: number | undefined;
  for (let i = startIdx; i < endIdx; i++) {
    const time = encounter.historyTimes[i] ?? 0;
    const id = encounter.historyActivityIds[i] ?? '';
    const date = encounter.historyDates[i];
    if (id === activityId) highlightIndex = points.length;
    const value = pace ? (time > 0 ? encounter.distanceMeters / time : 0) : time;
    if (pace) {
      const paceText = (
        isMetric ? encounter.historyPaceMetricTexts : encounter.historyPaceImperialTexts
      )[i];
      if (paceText != null) paceTexts.set(value, paceText);
    }
    points.push({
      value,
      label:
        date !== undefined ? formatShortDate(wallClockSecondsToLocalDate(date)) : String(i + 1),
      key: `${id}-${i}`,
      ...(date !== undefined ? { date } : {}),
    });
  }
  const format = pace
    ? (speed: number) => {
        const text = paceTexts.get(speed);
        return formatSportSpeedText(
          speed,
          type,
          isMetric,
          isMetric ? { metricText: text } : { imperialText: text }
        );
      }
    : (seconds: number) => formatDuration(seconds);
  const summary = seriesSummary({ name, points, format }, t);
  return { points, highlightIndex, name, format, invert: !pace, summary };
}

/** Attaches the scrub to its child when the list gave its handlers. */
function ScrubHandle({
  handlers,
  children,
}: {
  handlers: SectionScrubHandlers | undefined;
  children: React.ReactElement;
}) {
  if (!handlers) return children;
  return <ScrubDetector handlers={handlers}>{children}</ScrubDetector>;
}

/** The plot's own scrub gesture, built from the list's handlers. */
function ScrubDetector({
  handlers,
  children,
}: {
  handlers: SectionScrubHandlers;
  children: React.ReactElement;
}) {
  const gesture = useSectionScrubGesture(handlers);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

export const SectionInlinePlot = memo(
  function SectionInlinePlot({
    group,
    activityId,
    sportType,
    index,
    isHighlighted,
    isDark,
    isMetric,
    onPress,
    onOpen,
    onSwipeableOpen,
    onRowHeight,
    firstRowRef,
    renderRightActions,
    actionsFor,
    swipeableRefs,
    scrubHandlers,
  }: SectionInlinePlotProps) {
    const { t } = useTranslation();

    const handlePress = useCallback(() => {
      onPress?.(group.sectionId);
    }, [onPress, group.sectionId]);

    const handleOpen = useCallback(() => {
      onOpen?.(group.sectionId);
    }, [onOpen, group.sectionId]);

    const swipeActions = useCallback(
      (progress: SharedValue<number>, drag: SharedValue<number>) =>
        renderRightActions(group, progress, drag),
      [renderRightActions, group]
    );

    const cardActions = useMemo(() => actionsFor(group), [actionsFor, group]);

    // The colour key is the hue the map draws the section in, so the row matches its
    // section on the map. The palette is drawn for map lines and most of it is under
    // 3:1 on white, so the key carries an edge. The section's name is the one number.
    const numberSlot = sectionPaletteIndex(group.sectionId);

    const sparklines = useMemo(
      () =>
        group.encounters.map((encounter) =>
          sectionSparklineData(encounter, activityId, sportType, isMetric, t)
        ),
      [group.encounters, activityId, sportType, isMetric, t]
    );

    const handleLayout = useCallback(
      (e: LayoutChangeEvent) => {
        onRowHeight?.(index, e.nativeEvent.layout.height);
      },
      [onRowHeight, index]
    );

    // Every direction row is as wide as the first, so one measurement decides
    // for the card whether the range labels still fit beside the pace.
    const [rowWidth, setRowWidth] = useState<number | undefined>(undefined);
    const handleRowLayout = useCallback((e: LayoutChangeEvent) => {
      setRowWidth(e.nativeEvent.layout.width);
    }, []);
    const { fontScale } = useWindowDimensions();
    const showRange = sectionRowShowsRange(rowWidth, fontScale);

    // The drawn width of a leading badge and of each word on a direction's line, keyed by what
    // it measures. The words are drawn at the text size the line uses, so they decide the wrap.
    const [measures, setMeasures] = useState<Readonly<Record<string, number>>>({});
    const measure = useCallback((key: string, width: number) => {
      setMeasures((prev) => (prev[key] === width ? prev : { ...prev, [key]: width }));
    }, []);

    // Only row 0's ref is forwarded to the parent - it's the anchor point the
    // scrub hit-test measures at gesture start. Other rows don't need refs.
    const ownRef = useRef<ViewInstance | null>(null);
    const handleRef = useCallback(
      (r: ViewInstance | null) => {
        ownRef.current = r;
        if (index === 0) firstRowRef?.(r);
      },
      [firstRowRef, index]
    );

    return (
      <View ref={handleRef} testID={`section-inline-plot-${index}`} onLayout={handleLayout}>
        <Swipeable
          ref={(ref) => {
            if (ref) {
              swipeableRefs.current.set(group.sectionId, ref);
            } else {
              swipeableRefs.current.delete(group.sectionId);
            }
          }}
          renderRightActions={swipeActions}
          onSwipeableOpen={() => onSwipeableOpen(group.sectionId)}
          overshootRight={false}
          friction={2}
        >
          <PressTarget
            style={[
              styles.row,
              { minHeight: sectionRowHeight({ directions: group.encounters.length, fontScale }) },
              isDark && styles.rowDark,
              isHighlighted && markedRowStyle,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: isHighlighted }}
            accessibilityLabel={sectionCardAccessibilityLabel(
              group,
              sportType,
              isMetric,
              t,
              sparklines
            )}
            {...accessibleActions(cardActions)}
            {...scrubRowPressProps}
            onPress={handlePress}
          >
            {/* A screen reader reaches the card alone. Its second activation opens the card. */}
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <Row
                testID={`section-open-${index}`}
                onPress={handleOpen}
                behaviour="navigate"
                inset="none"
                accessibilityLabel={t('insights.graphic.openSection', {
                  name: group.sectionName,
                })}
              >
                <View
                  testID={`section-key-${index}`}
                  style={[
                    styles.colourKey,
                    isDark && styles.colourKeyDark,
                    { backgroundColor: sectionPalette[numberSlot] },
                  ]}
                />
                <NameText style={[styles.name, isDark && styles.textLight]}>
                  {group.sectionName}
                </NameText>
              </Row>
            </View>
            {group.encounters.map((encounter, dirIndex) => {
              const isReverse = encounter.direction === 'reverse';
              const isPartialDirection = encounter.direction === 'partial';
              // A card crossed once forward is the common case and needs no
              // marker. Anything else is labelled so the row says which way.
              const showDirection = !isPartialDirection && (group.hasBothDirections || isReverse);
              // The Maestro flows key on the card, so the first row keeps the
              // bare testID and only the extra directions carry a suffix.
              const suffix = dirIndex === 0 ? `${index}` : `${index}-${dirIndex}`;
              const sparklineData = sparklines[dirIndex];
              const metaLine = [
                formatDistance(encounter.distanceMeters, isMetric),
                encounter.historyTimes.length > 0 &&
                  t('sections.traversalsCount', { count: encounter.visitCount }),
                bestTimeText(encounter, sportType, isMetric, t),
              ]
                .filter(Boolean)
                .join(' · ');
              const metaWords = labelWords(metaLine);
              const widestWord = Math.max(
                0,
                ...metaWords.map((_, j) => measures[`word:${dirIndex}:${j}`] ?? 0)
              );
              const hasLead = isPartialDirection || showDirection;
              const metaStacked = sectionMetaStacks({
                rowWidth,
                showRange,
                leadWidth: hasLead ? (measures[`lead:${dirIndex}`] ?? 0) : 0,
                widestWord,
              });
              const meta = (
                <Txt
                  testID={`section-inline-meta-${suffix}`}
                  role="caption"
                  tone="secondary"
                  dense
                  style={metaStacked ? styles.metaOwnLine : undefined}
                >
                  {metaLine}
                </Txt>
              );
              return (
                <View
                  key={`${encounter.direction}-${dirIndex}`}
                  testID={`section-inline-row-${suffix}`}
                  onLayout={dirIndex === 0 ? handleRowLayout : undefined}
                  style={[
                    styles.directionRow,
                    dirIndex > 0 && styles.directionRowDivided,
                    dirIndex > 0 && isDark && styles.directionRowDividedDark,
                  ]}
                >
                  {isPartialDirection ? (
                    <Txt
                      testID={`section-inline-partial-${suffix}`}
                      accessibilityLabel={t('sections.partial')}
                      onLayout={(e) => measure(`lead:${dirIndex}`, e.nativeEvent.layout.width)}
                      role="caption"
                      tone="secondary"
                    >
                      {t('sections.partial')}
                    </Txt>
                  ) : (
                    showDirection && (
                      <Txt
                        accessibilityLabel={t(isReverse ? 'sections.reverse' : 'sections.forward')}
                        onLayout={(e) => measure(`lead:${dirIndex}`, e.nativeEvent.layout.width)}
                        role="caption"
                        tone="secondary"
                        style={styles.directionBadge}
                      >
                        {isReverse ? '↩' : '→'}
                      </Txt>
                    )
                  )}
                  <View testID={`section-inline-text-${suffix}`} style={styles.textColumn}>
                    {encounter.lapTime > 0 && (
                      <FitText
                        maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                        style={[styles.pace, isDark && styles.textLight]}
                      >
                        {formatLap(encounter, sportType, isMetric)}
                      </FitText>
                    )}
                    {!metaStacked && meta}
                  </View>
                  <View testID={`section-inline-markers-${suffix}`} style={styles.markerSlot}>
                    {!encounter.isComplete && !isPartialDirection && (
                      <Txt
                        testID={`section-inline-partial-${suffix}`}
                        accessibilityLabel={t('sections.partial')}
                        role="caption"
                        tone="secondary"
                        dense
                      >
                        {t('sections.partial')}
                      </Txt>
                    )}
                    {encounter.isComplete && encounter.isPr ? (
                      <View
                        testID={`section-inline-trophy-${suffix}`}
                        accessible
                        accessibilityRole="image"
                        accessibilityLabel={t('a11y.personalRecord')}
                      >
                        <Icon
                          name="trophy"
                          size={iconSize.xs}
                          color={themePalette(isDark).achievement}
                        />
                      </View>
                    ) : null}
                    {encounter.isComplete && (encounter.rank === 2 || encounter.rank === 3) ? (
                      <RankRing
                        testID={`section-inline-place-${suffix}`}
                        rank={encounter.rank}
                        isDark={isDark}
                        accessibilityLabel={t(
                          encounter.rank === 2 ? 'sections.placeSecond' : 'sections.placeThird'
                        )}
                      />
                    ) : null}
                  </View>
                  {encounter.historyTimes.length > 0 && sparklineData ? (
                    <ScrubHandle handlers={scrubHandlers}>
                      <View testID={`section-inline-sparkline-${suffix}`} style={styles.plotColumn}>
                        <SectionSparkline
                          points={sparklineData.points}
                          name={sparklineData.name}
                          format={sparklineData.format}
                          summary={sparklineData.summary}
                          highlightIndex={sparklineData.highlightIndex}
                          invert={sparklineData.invert}
                          width={SECTION_PLOT_WIDTH}
                          height={SECTION_PLOT_HEIGHT}
                          showRange={showRange}
                        />
                      </View>
                    </ScrubHandle>
                  ) : null}
                  {metaStacked ? meta : null}
                  <View
                    style={styles.measureProbe}
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    {metaWords.map((word, j) => (
                      <Txt
                        key={j}
                        testID={`section-inline-measure-${suffix}-${j}`}
                        role="caption"
                        tone="secondary"
                        dense
                        onLayout={(e) =>
                          measure(`word:${dirIndex}:${j}`, e.nativeEvent.layout.width)
                        }
                      >
                        {word}
                      </Txt>
                    ))}
                  </View>
                </View>
              );
            })}
          </PressTarget>
        </Swipeable>
      </View>
    );
  },
  (prev, next) =>
    rowIsUnchanged(
      {
        record: prev.group,
        extras: [
          prev.isHighlighted,
          prev.index,
          prev.isDark,
          prev.isMetric,
          prev.activityId,
          prev.sportType,
          prev.renderRightActions,
          prev.actionsFor,
          prev.scrubHandlers,
        ],
      },
      {
        record: next.group,
        extras: [
          next.isHighlighted,
          next.index,
          next.isDark,
          next.isMetric,
          next.activityId,
          next.sportType,
          next.renderRightActions,
          next.actionsFor,
          next.scrubHandlers,
        ],
      }
    )
);

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: spacing.md,
    paddingVertical: SECTION_ROW_PADDING,
    borderBottomWidth: stroke.hairline,
    borderBottomColor: colors.border,
  },
  rowDark: {
    borderBottomColor: darkColors.border,
  },
  // Four of the five palette hues are under 3:1 on the light ground, so the key's edge is what
  // tells it from the row. The edge takes the control boundary tone for each theme.
  colourKey: {
    width: SECTION_KEY_SIZE,
    height: SECTION_KEY_SIZE,
    borderRadius: layout.borderRadiusFull,
    marginRight: spacing.sm,
    borderWidth: stroke.one,
    borderColor: colors.controlBoundary,
  },
  colourKeyDark: {
    borderColor: darkColors.controlBoundary,
  },
  name: {
    ...typography.bodyBold,
    flex: 1,
    color: colors.textPrimary,
  },
  // The wrap exists for the distance and traversals line, which drops to a line of its own when
  // the text column cannot hold its widest word. The text column's basis is zero, so the pace,
  // the markers and the plot still share one line.
  directionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: DIRECTION_ROW_GAP,
    paddingLeft: DIRECTION_LABEL_WIDTH,
  },
  directionRowDivided: {
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
    paddingTop: spacing.xs,
  },
  directionRowDividedDark: {
    borderTopColor: darkColors.border,
  },
  directionBadge: {
    width: DIRECTION_BADGE_WIDTH,
  },
  // The text column is the one piece that narrows: minWidth 0 lets it shrink
  // below its text, so the pace shrinks to fit and the meta line wraps rather
  // than pushing the markers onto the plot.
  textColumn: {
    flex: 1,
    minWidth: 0,
  },
  markerSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexShrink: 0,
    minWidth: MARKER_SLOT_WIDTH,
    gap: spacing.xxs,
  },
  plotColumn: {
    flexShrink: 0,
  },
  textLight: {
    color: darkColors.textPrimary,
  },
  pace: {
    ...PACE_TYPE,
    color: colors.textPrimary,
  },
  metaOwnLine: {
    flexBasis: '100%',
  },
  // Out of the flow and invisible, each word on a line of its own so it reports its drawn width.
  measureProbe: {
    position: 'absolute',
    left: 0,
    top: 0,
    opacity: 0,
    alignItems: 'flex-start',
  },
});
