/**
 * The section and route performance panel: one controls row (the sport, the
 * view named by the question it answers, the range), then the plot with the
 * direction as a chip in its top corner, its legend and the selected
 * attempt's card. Compare with joins the plot's header under Ahead or behind.
 *
 * The panel owns the shown direction so every view draws the same one, the
 * selected attempt so the card under the chart describes it and the delta
 * view emphasises it, and "Compare with" so the map line is measured against
 * the reference the chart shows.
 */

import { useMapSheetCard } from '@/shared/app/MapSheetHost';
import {
  clearMapSelection,
  focusOnMap,
  selectOnMap,
  useHostSelection,
} from '@/shared/app/mapSelection';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { Button, SelectButton, Stack, TextLink, Txt } from '@/shared/ui';
import {
  ChartCardSlotProvider,
  type ChartCardAction,
  type ChartCardSlot,
} from '@/shared/ui/chartCardSlot';
import { duration, spacing } from '@/theme';
import {
  attemptComparable,
  deltasAgainst,
  deltasAgainstAttempt,
  pickEmphasisedLap,
  referenceChoices,
  referenceSplitSecs,
  resolveReference,
  splitPercents,
  type SectionDeltaLine,
} from '@/features/routes/lib/deltaLayout';
import { ATTEMPT_NAME_KEY, referenceNameKey } from '@/features/routes/lib/deltaReference';
import {
  pickRequestedAttempt,
  resolveChartDirection,
  splitAndPositionChartData,
  type ChartDirection,
  type ScatterChartPoint,
} from '@/features/routes/lib/scatterData';
import {
  availablePlots,
  initialAttempt,
  isCountedAttempt,
  performanceViewKind,
  visibleAttempts,
  type PerformancePlotType,
} from '@/features/routes/lib/performancePanel';
import { chosenAttemptPoint, effortSelection } from '@/features/routes/lib/sectionFocusSubject';
import { attemptBasis } from '@/features/routes/lib/attemptBasis';
import type { RoutePoint } from '@/types';
import type { DirectionBestRecord } from '@/features/routes/lib/performanceTypes';
import type {
  FfiAttemptHistograms,
  FfiRecordProgressions,
  FfiReferenceSource,
  FfiSectionLapCurves,
  FfiSectionProgress,
} from 'veloqrs';
import { formatEffortProgress } from '@/features/routes/lib/sectionProgress';
import { AttemptHistogramChart } from './AttemptHistogramChart';
import { ScatterLegend } from './ScatterLegend';
import { SectionDeltaChart } from './SectionDeltaChart';
import { SectionDeltaSummaryChart } from './SectionDeltaSummaryChart';
import { ExcludedAttemptsLink } from './ExcludedAttemptsLink';
import { SelectedAttemptCard } from './SelectedAttemptCard';
import { PerformanceAttemptRows } from './PerformanceAttemptRows';
import { PerformanceControlsRow, PerformanceViewSelect } from './PerformanceControlsRow';
import { SectionScatterChart, type SectionScatterChartProps } from './SectionScatterChart';

/**
 * The height change of the panel animates only when the athlete's own view switch (the view
 * menu, Compare) armed it, so a fallback, a range load, a direction flip or a scrub never
 * animates. A Reanimated layout transition follows the system reduce-motion setting.
 */
const HEIGHT_TRANSITION = LinearTransition.duration(duration.exit);

const NO_HISTOGRAMS: FfiAttemptHistograms = {};
const NO_PROGRESSION: FfiRecordProgressions = { forward: [], reverse: [] };

/** An attempt a screen asks the chart to select. The nonce makes the same ride a new request. */
export interface ShowAttemptRequest {
  activityId: string;
  /** The traversal the record was set in, since one ride can run the section both ways. */
  direction: ChartDirection;
  /** The lap to select when the ride ran the section more than once; absent takes its best lap. */
  lapId?: string | undefined;
  nonce: number;
}

interface PerformanceChartPanelProps extends Omit<
  SectionScatterChartProps,
  'selectedDirection' | 'selectedPointId' | 'onSelectPoint'
> {
  bestForwardRecord: DirectionBestRecord | null;
  bestReverseRecord: DirectionBestRecord | null;
  /** Called with the attempt chosen on the plot, and with null when the choice is cleared. */
  onActivitySelect?:
    ((activityId: string | null, activityPoints?: RoutePoint[], date?: Date) => void) | undefined;
  /** An attempt to select, such as a record ride. It is taken once the plot holds the attempt. */
  showAttempt?: ShowAttemptRequest | null | undefined;
  /** Called once the requested attempt is selected. */
  onShowAttemptDone?: (() => void) | undefined;
  onExcludeActivity?: ((activityId: string) => void) | undefined;
  onIncludeActivity?: ((activityId: string) => void) | undefined;
  /** Opens the section's laps at an activity that lapped it. */
  onOpenLaps?: ((activityId: string) => void) | undefined;
  onSetAsReference?: ((activityId: string) => void) | undefined;
  referenceActivityId?: string | undefined;
  /** The excluded attempts the engine holds back for the range and sport on screen. */
  excludedCount?: number | undefined;
  showExcluded?: boolean | undefined;
  onToggleShowExcluded?: (() => void) | undefined;
  /** The engine's improvement and record falls per direction over the range. Absent on a route. */
  progress?: FfiSectionProgress | undefined;
  /** The engine's attempt-time bins per direction. */
  histograms?: FfiAttemptHistograms | undefined;
  /** The engine's lap delta curves. Absent where the screen has none, which offers no delta plot. */
  curves?: FfiSectionLapCurves | undefined;
  /**
   * Called with what the delta plot shows per split while that plot is shown,
   * the chosen attempt or else the typical one, and with null otherwise, so the
   * section map can colour its line by it.
   */
  onDeltaLineChange?: ((line: SectionDeltaLine | null) => void) | undefined;
  /**
   * Called with the direction on show while both directions are drawn, and
   * with null otherwise, so the section map reads the panel's one direction.
   */
  onShownDirectionChange?: ((direction: ChartDirection | null) => void) | undefined;
  /** Called with the metres along the section the delta chart is scrubbed to, null when it ends. */
  onScrubDistanceChange?: ((distanceM: number | null) => void) | undefined;
  /** The sport menu, drawn first in the controls row. */
  sportMenu?: React.ReactNode;
  /** The range menu and what sits beside it, drawn last in the controls row. */
  rangeMenu?: React.ReactNode;
  /** What sits under the controls row, such as a notice about the attempts read. */
  belowControls?: React.ReactNode;
}

export function PerformanceChartPanel({
  sportMenu,
  rangeMenu,
  belowControls,
  bestForwardRecord,
  bestReverseRecord,
  histograms = NO_HISTOGRAMS,
  curves,
  onDeltaLineChange,
  onShownDirectionChange,
  onScrubDistanceChange,
  onActivitySelect,
  showAttempt,
  onShowAttemptDone,
  onExcludeActivity,
  onIncludeActivity,
  onOpenLaps,
  onSetAsReference,
  referenceActivityId,
  excludedCount = 0,
  showExcluded = false,
  onToggleShowExcluded,
  progress,
  ...scatterProps
}: PerformanceChartPanelProps) {
  const {
    chartData,
    isDark,
    activityType,
    useTimeAxis,
    highlightedActivityId,
    bestForwardIsRecord,
    bestReverseIsRecord,
    forwardStats,
    reverseStats,
    recordProgression = NO_PROGRESSION,
    recordsSettled = true,
  } = scatterProps;
  const { t } = useTranslation();
  const [plotType, setPlotType] = useState<PerformancePlotType>('scatter');
  const [requestedDirection, setRequestedDirection] = useState<ChartDirection | null>(null);
  const [requestedReference, setRequestedReference] = useState<FfiReferenceSource | undefined>(
    undefined
  );
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [comparedId, setComparedId] = useState<string | null>(null);
  const [showOther, setShowOther] = useState(false);
  const [heightArmed, setHeightArmed] = useState(false);
  // The plot offers Show data to the panel, which draws it on the row under the plot beside the
  // legend, so the link takes no row of its own.
  const [showData, setShowData] = useState<ChartCardAction | null>(null);
  const slot = useMemo<ChartCardSlot>(() => ({ accessoryTaken: false, offer: setShowData }), []);
  useEffect(() => {
    if (!heightArmed) return undefined;
    const disarm = setTimeout(() => setHeightArmed(false), duration.exit);
    return () => clearTimeout(disarm);
  }, [heightArmed]);
  // A new read (another range or sport) clears the choice while rendering, so
  // the first frame drawn against it never carries the old attempt.
  const [chosenFor, setChosenFor] = useState(chartData);
  if (chartData !== chosenFor) {
    setChosenFor(chartData);
    setChosenId(null);
    setComparedId(null);
  }

  const { allPoints, drawn } = useMemo(() => splitAndPositionChartData(chartData), [chartData]);
  const hasForward = drawn.forward;
  const hasReverse = drawn.reverse;
  const linkedDirection =
    allPoints.find((point) => point.activityId === highlightedActivityId)?.direction === 'reverse'
      ? 'reverse'
      : 'forward';
  const direction = resolveChartDirection(
    requestedDirection,
    linkedDirection,
    hasForward,
    hasReverse
  );
  const histogram = histograms[direction];
  const shown = allPoints.filter(
    (point) => (point.direction === 'reverse' ? 'reverse' : 'forward') === direction
  );
  const trend =
    direction === 'reverse'
      ? useTimeAxis
        ? scatterProps.trendCurves.reverseTime
        : scatterProps.trendCurves.reverseSpeed
      : useTimeAxis
        ? scatterProps.trendCurves.forwardTime
        : scatterProps.trendCurves.forwardSpeed;

  // A pick made on the map is held by the card's host and marks the same attempt here.
  const mapCard = useMapSheetCard();
  const mapHostKey = mapCard?.hostKey;
  const mapIndex = mapCard?.index ?? 0;
  const mapSelection = useHostSelection(mapCard?.hostKey ?? '', mapCard?.index ?? 0);
  const chosen = chosenAttemptPoint(shown, mapSelection, chosenId, !!mapCard);
  const attempt = chosen ?? initialAttempt(shown, highlightedActivityId);

  const deltas = curves?.[direction];
  // The delta view draws the attempt chosen on the plot, else this activity.
  // With neither, or when that attempt has no curve, it draws the typical
  // attempt, which the engine gives only once enough laps exist, and failing
  // that the card's attempt among the rest.
  const pickedId = chosen?.activityId ?? highlightedActivityId;
  const pickedHasCurve =
    pickedId !== undefined && !!deltas?.laps.some((lap) => lap.activityId === pickedId);
  const compared =
    deltas && comparedId !== null && attemptComparable(deltas, comparedId) ? comparedId : undefined;
  // A compared attempt is the flat line the user asked for, so it replaces the typical summary
  // even when no activity is highlighted.
  const typical = pickedHasCurve || compared !== undefined ? undefined : deltas?.splitSummary;
  const emphasisedId = pickedId ?? attempt?.activityId;

  // A view whose data has gone is not shown, and the choice is kept, so the
  // view returns when its data does.
  const countedShown = shown.filter(isCountedAttempt);
  const otherCount = shown.filter((point) => point.outsideDistanceBand === true).length;
  // The plot fits the attempts it draws, so the y range follows the toggle.
  const plotData = useMemo(() => visibleAttempts(chartData, showOther), [chartData, showOther]);
  // The legend keys only what the plot draws, so the attempts it holds back add no entry.
  const drawnShown = visibleAttempts(shown, showOther);
  const showsRows = performanceViewKind(countedShown.length) === 'rows';
  const available = showsRows
    ? availablePlots({ histogram: false, curves: false })
    : availablePlots({ histogram: !!histogram, curves: !!deltas });
  const shownPlot: PerformancePlotType = available.includes(plotType) ? plotType : 'scatter';

  const highlightedTime = allPoints.find(
    (point) =>
      point.activityId === highlightedActivityId &&
      (point.direction === 'reverse' ? 'reverse' : 'forward') === direction
  )?.sectionTime;
  const recordTime = (direction === 'reverse' ? bestReverseRecord : bestForwardRecord)?.bestTime;
  const recordHeld = direction === 'reverse' ? bestReverseIsRecord : bestForwardIsRecord;
  const effortProgress = progress?.[direction];
  const progressLine = formatEffortProgress(effortProgress, t);

  const reference = deltas ? resolveReference(deltas, requestedReference) : undefined;
  const compareChoices = deltas && !typical ? referenceChoices(deltas) : [];
  const measured = useMemo(() => {
    if (!deltas) return undefined;
    if (compared !== undefined) return deltasAgainstAttempt(deltas, compared);
    return reference !== undefined ? deltasAgainst(deltas, reference) : undefined;
  }, [deltas, reference, compared]);
  const emphasisedLap =
    shownPlot === 'delta' && measured && !typical
      ? pickEmphasisedLap(measured.laps, emphasisedId)
      : undefined;
  const typicalLine = shownPlot === 'delta' && measured ? typical : undefined;
  const deltaPercents = useMemo(() => {
    // The typical lap is measured against the stored reference.
    if (typicalLine && deltas) {
      return splitPercents(typicalLine.medianSecs, referenceSplitSecs(deltas.laps));
    }
    if (emphasisedLap) {
      return splitPercents(emphasisedLap.splitDeltaSecs, referenceSplitSecs([emphasisedLap]));
    }
    return undefined;
  }, [typicalLine, deltas, emphasisedLap]);
  const deltaSplitStepM = curves?.splitStepM;
  const deltaSectionLengthM = curves?.sectionLengthM;
  useEffect(() => {
    if (!onDeltaLineChange) return;
    onDeltaLineChange(
      deltaPercents && deltaSplitStepM !== undefined && deltaSectionLengthM !== undefined
        ? {
            percents: deltaPercents,
            splitStepM: deltaSplitStepM,
            sectionLengthM: deltaSectionLengthM,
            direction,
          }
        : null
    );
  }, [onDeltaLineChange, deltaPercents, deltaSplitStepM, deltaSectionLengthM, direction]);
  // The map keeps no line of its own once the chart is gone.
  useEffect(() => () => onDeltaLineChange?.(null), [onDeltaLineChange]);

  const selectAttempt = (point: ScatterChartPoint) => {
    setChosenId(point.id);
    onActivitySelect?.(point.activityId, point.lapPoints, point.date);
    if (mapCard) {
      focusOnMap(mapCard.hostKey, mapCard.index, effortSelection(point));
    }
  };
  // The record's lap is the one rung best, so a ride that lapped the section twice selects it.
  const requested = showAttempt
    ? pickRequestedAttempt(
        allPoints,
        showAttempt.activityId,
        showAttempt.direction,
        showAttempt.lapId
      )
    : undefined;
  // The choice is taken while rendering, as a new read's clearing is, so no frame draws between.
  const [takenNonce, setTakenNonce] = useState<number | null>(null);
  if (requested && showAttempt && showAttempt.nonce !== takenNonce) {
    setTakenNonce(showAttempt.nonce);
    setRequestedDirection(requested.direction === 'reverse' ? 'reverse' : 'forward');
    setChosenId(requested.id);
  }
  useEffect(() => {
    if (!requested) return;
    onActivitySelect?.(requested.activityId, requested.lapPoints, requested.date);
    if (mapHostKey !== undefined) selectOnMap(mapHostKey, mapIndex, effortSelection(requested));
    onShowAttemptDone?.();
  }, [requested, onActivitySelect, onShowAttemptDone, mapHostKey, mapIndex]);
  const selectLap = (activityId: string) => {
    const point = shown.find((each) => each.activityId === activityId);
    if (point) selectAttempt(point);
  };
  const clearChoice = () => {
    setChosenId(null);
    onActivitySelect?.(null);
    if (mapCard) clearMapSelection(mapCard.hostKey, mapCard.index);
  };
  const excludedLink =
    excludedCount > 0 && onToggleShowExcluded ? (
      <ExcludedAttemptsLink
        count={excludedCount}
        shown={showExcluded}
        onToggle={onToggleShowExcluded}
      />
    ) : null;
  // The line holds its height in the delta view; with nothing to choose between, its select is disabled.
  const showsCompare = shownPlot === 'delta' && reference !== undefined;
  const compareDisabled = compareChoices.length < 2 && compared === undefined;
  const attemptValue = 'attempt';
  const compareOptions = [
    ...(compareChoices.length === 0 && reference !== undefined ? [reference] : compareChoices).map(
      (source) => ({
        value: String(source),
        label: t(referenceNameKey(source)),
      })
    ),
    ...(compared !== undefined ? [{ value: attemptValue, label: t(ATTEMPT_NAME_KEY) }] : []),
  ];
  const compareAttempt = (activityId: string) => {
    setHeightArmed(true);
    setComparedId(activityId);
    setPlotType('delta');
  };
  const chooseView = (view: PerformancePlotType) => {
    setHeightArmed(true);
    setPlotType(view);
  };
  // The scatter and its legend are the view drawn when neither delta nor histogram is.
  const showsScatter =
    !showsRows &&
    !(shownPlot === 'delta' && deltas && curves) &&
    !(shownPlot === 'histogram' && histogram);
  const dataLinks =
    (showsScatter && excludedLink) || showData ? (
      <>
        {showsScatter ? excludedLink : null}
        {showData ? (
          <TextLink
            label={showData.label}
            onPress={showData.onPress}
            size="caption"
            accessibilityRole="button"
            {...(showData.testID ? { testID: showData.testID } : {})}
          />
        ) : null}
      </>
    ) : null;
  const showsDirection = hasForward && hasReverse;
  const mapDirection = showsDirection ? direction : null;
  useEffect(() => {
    onShownDirectionChange?.(mapDirection);
  }, [onShownDirectionChange, mapDirection]);
  useEffect(() => () => onShownDirectionChange?.(null), [onShownDirectionChange]);

  return (
    <ChartCardSlotProvider value={slot}>
      <Animated.View
        testID="performance-chart-panel"
        {...(heightArmed ? { layout: HEIGHT_TRANSITION } : {})}
      >
        <PerformanceControlsRow
          sport={sportMenu}
          view={
            <PerformanceViewSelect available={available} value={shownPlot} onChange={chooseView} />
          }
          direction={
            showsDirection && (forwardStats?.count ?? 0) > 0 && (reverseStats?.count ?? 0) > 0 ? (
              <Button
                testID="section-chart-direction"
                variant="secondary"
                size="sm"
                icon="swap-horizontal"
                label={t(direction === 'reverse' ? 'sections.reverse' : 'sections.forward')}
                onPress={() => {
                  setRequestedDirection(direction === 'reverse' ? 'forward' : 'reverse');
                  setComparedId(null);
                  clearChoice();
                }}
              />
            ) : null
          }
          range={rangeMenu}
        />
        {belowControls}
        {/* No minHeight: each view takes its own height under the one plot height. A line a gesture mounts is laid out always, so the region never moves under a scrub. */}
        <View testID="performance-plot-region">
          {showsCompare ? (
            <View style={styles.compareRow}>
              <SelectButton
                testID="delta-compare"
                size="compact"
                disabled={compareDisabled}
                accessibilityLabel={t('sections.deltaCompareWith')}
                options={compareOptions}
                value={compared !== undefined ? attemptValue : String(reference)}
                onChange={(value) => {
                  if (value === attemptValue) return;
                  setComparedId(null);
                  setRequestedReference(Number(value) as FfiReferenceSource);
                }}
              />
            </View>
          ) : null}
          <View style={styles.plot}>
            {shownPlot === 'delta' && deltas && curves && typical ? (
              <>
                <SectionDeltaSummaryChart
                  summary={typical}
                  referenceSource={deltas.referenceSource}
                  splitStepM={curves.splitStepM}
                  sectionLengthM={curves.sectionLengthM}
                  isDark={isDark}
                />
              </>
            ) : shownPlot === 'delta' && deltas && curves ? (
              <>
                <SectionDeltaChart
                  deltas={deltas}
                  gridStepM={curves.gridStepM}
                  sectionLengthM={curves.sectionLengthM}
                  isDark={isDark}
                  highlightedActivityId={emphasisedId}
                  reference={reference}
                  comparedActivityId={compared}
                  onScrubDistanceChange={onScrubDistanceChange}
                  onSelectLap={selectLap}
                />
              </>
            ) : shownPlot === 'histogram' && histogram ? (
              <>
                <AttemptHistogramChart
                  histogram={histogram}
                  activityType={activityType}
                  isDark={isDark}
                  useTimeAxis={useTimeAxis}
                  highlightedTime={highlightedTime}
                  recordTime={recordTime}
                  recordHeld={recordHeld}
                />
              </>
            ) : showsRows ? (
              <PerformanceAttemptRows
                attempts={countedShown}
                activityType={activityType}
                basis={attemptBasis(activityType, !!useTimeAxis)}
                thisActivityId={highlightedActivityId}
                progression={recordProgression[direction]}
                recordsSettled={recordsSettled}
              />
            ) : (
              <>
                <SectionScatterChart
                  {...scatterProps}
                  chartData={plotData}
                  selectedDirection={direction}
                  selectedPointId={attempt?.id}
                  onSelectPoint={selectAttempt}
                />
              </>
            )}
          </View>
          <View testID="performance-below-plot">
            {showsScatter && otherCount > 0 ? (
              <Stack row gap="sm" align="center" style={styles.otherRow}>
                <Txt role="caption" style={styles.otherText}>
                  {t('sections.histogramOutsideBand', { count: otherCount })}
                </Txt>
                <Button
                  testID="performance-other-distance-toggle"
                  variant="secondary"
                  size="sm"
                  label={
                    showOther ? t('sections.hideOtherDistances') : t('sections.showOtherDistances')
                  }
                  onPress={() => setShowOther((on) => !on)}
                />
              </Stack>
            ) : null}
            {showsScatter ? (
              <ScatterLegend
                isDark={isDark}
                direction={direction}
                showTrend={!!trend && trend.length >= 2}
                showRecord={
                  !!recordsSettled && drawnShown.some((d) => d.isBest === true && !d.isExcluded)
                }
                showThisActivity={drawnShown.some((d) => d.activityId === highlightedActivityId)}
                showOutsideBand={drawnShown.some((d) => d.outsideDistanceBand === true)}
                showEstimated={drawnShown.some((d) => d.estimated === true && !d.isExcluded)}
                fastCount={scatterProps.scatterFocus?.[direction]?.fastCount ?? 0}
                slowCount={scatterProps.scatterFocus?.[direction]?.slowCount ?? 0}
                trailing={dataLinks}
              />
            ) : dataLinks ? (
              <View style={styles.dataLinks}>{dataLinks}</View>
            ) : null}
            {progressLine ? (
              <Txt testID="performance-progress" role="caption" tone="secondary">
                {progressLine}
              </Txt>
            ) : null}
          </View>
        </View>
        {attempt ? (
          <View style={styles.card}>
            <SelectedAttemptCard
              attempt={attempt}
              isDark={isDark}
              activityType={activityType}
              basis={attemptBasis(activityType, !!useTimeAxis)}
              thisActivityId={highlightedActivityId}
              progression={recordProgression[direction]}
              recordsSettled={recordsSettled}
              referenceActivityId={referenceActivityId}
              onSetAsReference={onSetAsReference}
              onOpenLaps={onOpenLaps}
              onCompare={
                deltas && attemptComparable(deltas, attempt.activityId) ? compareAttempt : undefined
              }
              comparedActivityId={compared}
              rankTotal={effortProgress?.effortCount}
              onExcludeActivity={
                onExcludeActivity
                  ? (id) => {
                      onExcludeActivity(id);
                      clearChoice();
                    }
                  : undefined
              }
              onIncludeActivity={
                onIncludeActivity
                  ? (id) => {
                      onIncludeActivity(id);
                      clearChoice();
                    }
                  : undefined
              }
            />
          </View>
        ) : null}
      </Animated.View>
    </ChartCardSlotProvider>
  );
}

const styles = StyleSheet.create({
  compareRow: {
    alignItems: 'flex-end',
    marginBottom: spacing.xs,
  },
  plot: {
    position: 'relative',
  },
  dataLinks: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    columnGap: spacing.md,
    paddingTop: spacing.xs,
  },
  otherRow: {
    paddingVertical: spacing.xs,
  },
  otherText: {
    flexShrink: 1,
  },
  card: {
    marginTop: spacing.sm,
  },
});
