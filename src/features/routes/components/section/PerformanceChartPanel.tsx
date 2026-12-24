/**
 * The section and route performance panel: one controls row (the sport, the
 * view named by the question it answers, the range), then the plot with the
 * direction as a chip in its top corner, its legend and the selected
 * attempt's card. Compare with joins the plot's header under Ahead or behind.
 *
 * The panel owns the shown direction so every view draws the same one, or both
 * directions on the grade-adjusted scale, the
 * selected attempt so the card under the chart describes it and the delta
 * view emphasises it, and "Compare with" so the map line is measured against
 * the reference the chart shows.
 */

import { useMapSheetCard } from '@/shared/app/MapSheetHost';
import { clearMapSelection, selectOnMap, useHostSelection } from '@/shared/app/mapSelection';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { Button, SegmentedSwitch, SelectButton, Stack, TextLink, Txt } from '@/shared/ui';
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
import { directionColour } from '@/features/routes/lib/directionColour';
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
  FfiGradeAdjusted,
  FfiGradeAdjustedWithheld,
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
import { useExperimental } from '@/features/settings/light';
import { gradeAdjustedPoints, gradeAdjustedSegment } from '@/features/routes/lib/gradeAdjusted';
import { ExcludedAttemptsLink } from './ExcludedAttemptsLink';
import { SelectedAttemptCard } from './SelectedAttemptCard';
import { PerformanceAttemptRows } from './PerformanceAttemptRows';
import { PerformanceControlsRow, PerformanceViewTabs } from './PerformanceControlsRow';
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
  referenceChosen?: boolean | undefined;
  /** The excluded attempts the engine holds back for the range and sport on screen. */
  excludedCount?: number | undefined;
  showExcluded?: boolean | undefined;
  onToggleShowExcluded?: (() => void) | undefined;
  /** The engine's improvement and record falls per direction over the range. Absent on a route. */
  progress?: FfiSectionProgress | undefined;
  /** The engine's attempt-time bins per direction. */
  histograms?: FfiAttemptHistograms | undefined;
  /** The engine's attempts of both directions on one grade-adjusted scale. */
  gradeAdjusted?: FfiGradeAdjusted | undefined;
  /** Why the read offers no grade-adjusted scale. */
  gradeAdjustedWithheld?: FfiGradeAdjustedWithheld | undefined;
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
  gradeAdjusted,
  gradeAdjustedWithheld,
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
  referenceChosen,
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
  // Chosen on the screen and never stored, so every screen opens on a direction.
  const [adjustedChosen, setAdjustedChosen] = useState(false);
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
  const segment = gradeAdjustedSegment(
    useExperimental('gradeAdjusted'),
    gradeAdjusted,
    gradeAdjustedWithheld
  );
  // Both directions' attempts at the engine's adjusted figures, while chosen and offered.
  const adjusted = adjustedChosen && segment === 'offered' ? gradeAdjusted : undefined;
  const adjustedData = useMemo(
    () => (adjusted ? gradeAdjustedPoints(chartData, adjusted) : null),
    [chartData, adjusted]
  );
  const adjustedPoints = useMemo(
    () => (adjustedData ? splitAndPositionChartData(adjustedData).allPoints : null),
    [adjustedData]
  );
  const histogram = adjusted ? adjusted.histogram : histograms[direction];
  const shown =
    adjustedPoints ??
    allPoints.filter(
      (point) => (point.direction === 'reverse' ? 'reverse' : 'forward') === direction
    );
  const trend = adjusted
    ? adjusted.trend
    : direction === 'reverse'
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

  // The two directions cover the ground in opposite order, so their splits do not compare.
  const deltas = adjusted ? undefined : curves?.[direction];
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
  const plotData = useMemo(
    () => visibleAttempts(adjustedData ?? chartData, showOther),
    [adjustedData, chartData, showOther]
  );
  // The legend keys only what the plot draws, so the attempts it holds back add no entry.
  const drawnShown = visibleAttempts(shown, showOther);
  // The rows list what the plot would draw: the counted attempts, and those at other distances
  // while that toggle is on.
  const rowAttempts = drawnShown.filter((point) => point.isExcluded !== true);
  const showsRows = !adjusted && performanceViewKind(countedShown.length) === 'rows';
  const available = showsRows
    ? availablePlots({ histogram: false, curves: false })
    : availablePlots({ histogram: !!histogram, curves: !!deltas });
  const shownPlot: PerformancePlotType = available.includes(plotType) ? plotType : 'scatter';

  // A section's adjusted bins hold times the read does not give per attempt, and a record
  // belongs to one direction, so the adjusted histogram marks only a route's own attempt.
  const highlightedTime =
    adjusted && !useTimeAxis
      ? undefined
      : shown.find((point) => point.activityId === highlightedActivityId)?.sectionTime;
  const recordTime = adjusted
    ? undefined
    : (direction === 'reverse' ? bestReverseRecord : bestForwardRecord)?.bestTime;
  const recordHeld = direction === 'reverse' ? bestReverseIsRecord : bestForwardIsRecord;
  const progressLine = adjusted ? null : formatEffortProgress(progress?.[direction], t);
  // The card keeps the attempt's real figures, whatever scale the plot is on.
  const realAttempt =
    attempt && adjusted
      ? allPoints.find(
          (point) => point.id === attempt.id && point.activityId === attempt.activityId
        )
      : attempt;
  const cardDirection = realAttempt?.direction === 'reverse' ? 'reverse' : 'forward';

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

  // A pick on the plot is a selection: a scrub crosses attempts one after another, so the sheet and
  // the camera stay where they are and the card under the plot follows.
  const selectAttempt = (point: ScatterChartPoint) => {
    setChosenId(point.id);
    onActivitySelect?.(point.activityId, point.lapPoints, point.date);
    if (mapCard) {
      selectOnMap(mapCard.hostKey, mapCard.index, effortSelection(point));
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
    setAdjustedChosen(false);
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
  // The scatter and the rows both list attempts, so both offer the excluded ones and the others.
  const listsAttempts = showsScatter || showsRows;
  const offersExcluded = listsAttempts && !adjusted;
  const dataLinks =
    (offersExcluded && excludedLink) || showData ? (
      <>
        {offersExcluded ? excludedLink : null}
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
  // Both directions are on the adjusted plot, so the map keeps its one neutral line.
  const mapDirection = showsDirection && !adjusted ? direction : null;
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
            <PerformanceViewTabs available={available} value={shownPlot} onChange={chooseView} />
          }
          direction={
            segment !== 'none' ||
            (showsDirection && (forwardStats?.count ?? 0) > 0 && (reverseStats?.count ?? 0) > 0) ? (
              <SegmentedSwitch<ChartDirection | 'adjusted'>
                testID="section-chart-direction"
                value={adjusted ? 'adjusted' : direction}
                onChange={(next) => {
                  setAdjustedChosen(next === 'adjusted');
                  if (next !== 'adjusted') setRequestedDirection(next);
                  setComparedId(null);
                  clearChoice();
                }}
                options={[
                  {
                    value: 'forward',
                    label: t('sections.forward'),
                    count: forwardStats?.count ?? 0,
                    mark: directionColour('forward', isDark),
                    disabled: !hasForward,
                  },
                  {
                    value: 'reverse',
                    label: t('sections.reverse'),
                    count: reverseStats?.count ?? 0,
                    mark: directionColour('reverse', isDark),
                    disabled: !hasReverse,
                  },
                  ...(segment === 'none'
                    ? []
                    : [
                        {
                          value: 'adjusted' as const,
                          label: t('sections.gradeAdjusted'),
                          badge: t('experimental.beta'),
                          disabled: segment === 'withheld',
                        },
                      ]),
                ]}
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
                attempts={rowAttempts}
                excluded={shown.filter((point) => point.isExcluded === true)}
                selectedId={attempt?.id}
                onSelectExcluded={selectAttempt}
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
                  {...(adjusted && {
                    bothDirections: true,
                    trendCurves: adjusted.trend
                      ? useTimeAxis
                        ? { forwardTime: adjusted.trend }
                        : { forwardSpeed: adjusted.trend }
                      : {},
                    scatterFocus: { forward: adjusted.focus },
                    recordProgression: NO_PROGRESSION,
                  })}
                  chartData={plotData}
                  selectedDirection={adjusted ? 'forward' : direction}
                  selectedPointId={attempt?.id}
                  onSelectPoint={selectAttempt}
                />
              </>
            )}
          </View>
          <View testID="performance-below-plot">
            {listsAttempts && otherCount > 0 ? (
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
                direction={adjusted ? 'both' : direction}
                showTrend={!!trend && trend.length >= 2}
                showRecord={
                  !!recordsSettled && drawnShown.some((d) => d.isBest === true && !d.isExcluded)
                }
                showThisActivity={drawnShown.some((d) => d.activityId === highlightedActivityId)}
                showOutsideBand={drawnShown.some((d) => d.outsideDistanceBand === true)}
                showEstimated={drawnShown.some((d) => d.estimated === true && !d.isExcluded)}
                fastCount={
                  (adjusted ? adjusted.focus : scatterProps.scatterFocus?.[direction])?.fastCount ??
                  0
                }
                slowCount={
                  (adjusted ? adjusted.focus : scatterProps.scatterFocus?.[direction])?.slowCount ??
                  0
                }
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
        {realAttempt ? (
          <View style={styles.card}>
            <SelectedAttemptCard
              attempt={realAttempt}
              adjusted={adjusted ? attempt : undefined}
              isDark={isDark}
              activityType={activityType}
              basis={attemptBasis(activityType, !!useTimeAxis)}
              thisActivityId={highlightedActivityId}
              progression={recordProgression[cardDirection]}
              recordsSettled={recordsSettled}
              referenceActivityId={referenceActivityId}
              referenceChosen={referenceChosen}
              onSetAsReference={onSetAsReference}
              onOpenLaps={onOpenLaps}
              onCompare={
                deltas && attemptComparable(deltas, realAttempt.activityId)
                  ? compareAttempt
                  : undefined
              }
              comparedActivityId={compared}
              rankTotal={progress?.[cardDirection]?.effortCount}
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
