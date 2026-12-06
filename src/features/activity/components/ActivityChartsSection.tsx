import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  ScrollView,
  Platform,
  useWindowDimensions,
  StyleSheet,
  type LayoutChangeEvent,
} from 'react-native';
import { FullscreenSurface } from '@/shared/ui/FullscreenSurface';
import { Text } from 'react-native-paper';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { ActivityStreams } from './ActivityStreams';
import { ChartTypeSelector } from './ChartTypeSelector';
import { ChartXAxisSwitch, type ChartXAxisMode } from './ChartXAxisSwitch';
import { IntervalsTable } from './IntervalsTable';
import { ActivityProvenanceLine } from './ActivityProvenance';
import { InsightfulStats } from './stats';
import {
  BodyNotDownloaded,
  Card,
  CardHeader,
  ComponentErrorBoundary,
  Button,
  DeviceAttribution,
  IconButton,
  RowDivider,
} from '@/shared/ui';
import { Txt, textStyle } from '@/shared/ui/Txt';
import { Icon } from '@/shared/ui/Icon';
import { DebugInfoPanel, DebugWarningBanner } from '@/features/routes';
import { intervalChips } from '../lib/intervalChips';
import { intervalsAreLaps } from '../lib/intervalTypeLabel';
import { useFFITimer } from '@/shared/debug/useFFITimer';
import { measuresPower, isSwimmingActivity } from '@/shared/activity/activityUtils';
import type {
  FfiActivityHeldBack,
  HrZoneBand,
  PowerZoneBand,
  ActivityFitnessImpact,
  ActivityRecord,
  FfiActivityProvenance,
  ActivitySummary,
  FfiMaxHrSource,
  FfiLayoutBlock,
} from 'veloqrs';
import { settings } from 'veloqrs';
import type { EngineBodyStatus } from '@/shared/native/engineBodies';
import type { IntervalsOutcome } from '../hooks/useActivities';
import type { ActivityNewGround } from '../hooks/useActivitySectionHighlights';
import {
  getAvailableCharts,
  chartConfigsFor,
  CHART_CONFIGS,
} from '@/features/activity/lib/chartConfig';
import { engineLaneAverages } from '@/features/activity/lib/laneAverages';
import { fullscreenPlotFrame } from '@/features/activity/lib/fullscreenPlotFrame';
import { fullscreenPlotOrientation } from '@/features/activity/lib/fullscreenPlotOrientation';
import { formatDurationHuman } from '@/shared/format/format';
import { type ChartTypeId } from '@/features/activity/lib/chartConfig';
import {
  toActivityType,
  type ActivityStreams as StreamsData,
  type ActivityInterval,
  type ActivityType,
  type WellnessData,
} from '@/types';
import {
  colorWithOpacity,
  colors,
  controlHeight,
  darkColors,
  iconSize,
  layers,
  layout,
  opacity,
  spacing,
  typography,
} from '@/theme';
import { ABSENT } from '@/shared/format/absent';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { Row } from '@/shared/ui/Row';
import { usePagerPageScrollProps } from '@/shared/ui/pagerPageScroll';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import {
  ACTIVITY_LAYOUT_SCREEN,
  activityCardShown,
  activityLaneLabels,
  chosenLanes,
  hiddenCards,
  inLaneOrder,
  layoutWithLanes,
} from '@/features/activity/lib/activityLayout';
import { ActivityGarminSwap } from './ActivityGarminSwap';

const KNOWN_LANES: ReadonlySet<string> = new Set(Object.keys(CHART_CONFIGS));
const NO_BLOCKS: readonly FfiLayoutBlock[] = [];

/** The chart an activity opens on: power where the sport measures it, pace for a swim. */
function defaultChartFor(type: ActivityType): ChartTypeId {
  if (measuresPower(type)) return 'power';
  if (isSwimmingActivity(type)) return 'pace';
  return 'heartrate';
}

interface ActivityChartsSectionProps {
  activity: ActivityRecord;
  activityId: string;
  streams: StreamsData | undefined;
  streamsDownloaded?: boolean | undefined;
  streamsStatus?: EngineBodyStatus | undefined;
  onRetryStreams?: (() => void) | undefined;
  intervalsData: ActivityInterval[] | undefined;
  /**
   * Why `intervalsData` is empty. An empty lap list is either a steady ride
   * with no laps or a body the sync has not reached, and only the second of
   * those is worth a line on screen.
   */
  intervalsOutcome?: IntervalsOutcome | undefined;
  /** The wait for the interval body, which offers a Retry once it ends without one. */
  intervalsStatus?: EngineBodyStatus | undefined;
  onRetryIntervals?: (() => void) | undefined;
  activityWellness: WellnessData | null | undefined;
  isDark: boolean;
  isMetric: boolean;
  debugEnabled: boolean;
  chartInteracting: boolean;
  engineSectionCount: number;
  customSectionCount: number;
  /** The max HR from the detail screen read, for the zones chart and the stat card */
  maxHR?: number | undefined;
  /** Where `maxHR` came from, from the same read */
  maxHrSource?: FfiMaxHrSource | undefined;
  fitnessImpact?: ActivityFitnessImpact | null | undefined;
  /** Tile coverage against earlier activities, for the new ground stat */
  newGround?: ActivityNewGround | undefined;
  /** The speed, times and cadence stored with the activity, from the detail screen read */
  summary?: ActivitySummary | undefined;
  /** The engine-resolved zone bands and time in each, from the detail screen read */
  hrZones?: HrZoneBand[] | undefined;
  /** The engine-resolved power zone bands in watts and time in each, from the detail screen read */
  powerZones?: PowerZoneBand[] | undefined;
  provenance?: FfiActivityProvenance | null | undefined;
  /** The hold on the ride, from the detail screen read: its laps are not shared */
  heldBack?: FfiActivityHeldBack | null | undefined;
  /** The cards and lanes in the athlete's order, from the detail screen read; hidden ones included */
  blocks?: readonly FfiLayoutBlock[] | undefined;
  /** The layout was changed in the editor, so the detail screen reads it again */
  onLayoutChanged?: (() => void) | undefined;
  /** The screen's opening transition has ended, so the content below the top chart may mount */
  transitionSettled: boolean;
  onPointSelect: (index: number | null) => void;
  onInteractionChange: (isInteracting: boolean) => void;
  /**
   * A block drawn above the first card, inside the page's scroll body. The section is memoised,
   * so the caller passes a node that keeps its identity between renders.
   */
  leading?: React.ReactNode | undefined;
}

export const ActivityChartsSection = React.memo(function ActivityChartsSection({
  activity,
  activityId,
  streams,
  streamsDownloaded = true,
  streamsStatus = 'idle',
  onRetryStreams,
  intervalsData,
  intervalsOutcome = 'loaded',
  intervalsStatus = 'idle',
  onRetryIntervals,
  activityWellness,
  isDark,
  isMetric,
  debugEnabled,
  chartInteracting,
  engineSectionCount,
  customSectionCount,
  maxHR,
  maxHrSource,
  fitnessImpact,
  newGround,
  summary,
  hrZones,
  powerZones,
  provenance,
  heldBack,
  blocks = NO_BLOCKS,
  onLayoutChanged,
  transitionSettled,
  onPointSelect,
  onInteractionChange,
  leading,
}: ActivityChartsSectionProps) {
  const { t } = useTranslation();
  const pageScroll = usePagerPageScrollProps();
  const openDetail = useOpenDetail();
  const sport = toActivityType(activity.sportType);
  const { getPageMetrics } = useFFITimer();

  // Chart state
  const [selectedCharts, setSelectedCharts] = useState<ChartTypeId[]>([]);
  const [chartsInitialised, setChartsInitialised] = useState(false);
  const [isChartFullscreen, setIsChartFullscreen] = useState(false);
  const [xAxisMode, setXAxisMode] = useState<ChartXAxisMode>('distance');
  const [belowFoldMounted, setBelowFoldMounted] = useState(false);

  // The stat cards and everything under them sit below the first screen. They
  // mount a frame after the transition settles and after this tab's own first
  // commit, so neither the opening tap's frame nor a late-mounting tab carries them.
  React.useEffect(() => {
    if (belowFoldMounted || !transitionSettled) return undefined;
    const frame = requestAnimationFrame(() => setBelowFoldMounted(true));
    return () => cancelAnimationFrame(frame);
  }, [belowFoldMounted, transitionSettled]);

  const effectiveChartConfigs = useMemo(
    () => (activity ? chartConfigsFor(sport, summary?.cadenceUnit) : CHART_CONFIGS),
    [activity, sport, summary?.cadenceUnit]
  );

  const laneAverages = useMemo(() => engineLaneAverages(activity, summary), [activity, summary]);

  // The streams this activity has data for, with speed or pace as its sport reads it.
  const availableCharts = useMemo(
    () => (activity ? getAvailableCharts(streams || {}, sport, effectiveChartConfigs) : []),
    [streams, activity, sport, effectiveChartConfigs]
  );

  // Determine effective x-axis mode and whether toggle is available
  const hasDistance = (streams?.distance?.length ?? 0) > 0;
  const hasTime = (streams?.time?.length ?? 0) > 0;
  const effectiveXAxisMode = !hasDistance ? 'time' : xAxisMode;
  const canToggleXAxis = hasDistance && hasTime;

  // Initialise with single default chart when data loads. Set during render
  // rather than in an effect, so the first frame with streams already carries it.
  if (!chartsInitialised && availableCharts.length > 0 && activity) {
    const availableIds = new Set<string>(availableCharts.map((c) => c.id));
    const chosen = chosenLanes(blocks, KNOWN_LANES).filter((lane) => availableIds.has(lane));
    const defaultChart = defaultChartFor(sport);
    const isDefaultAvailable = availableCharts.some((c) => c.id === defaultChart);
    const initialChart = isDefaultAvailable ? defaultChart : availableCharts[0].id;
    setSelectedCharts(chosen.length > 0 ? chosen : [initialChart]);
    setChartsInitialised(true);
  }

  // The layout as this visit left it: the read's, until a lane toggle stores a newer one.
  const [stored, setStored] = useState<{
    from: readonly FfiLayoutBlock[];
    blocks: readonly FfiLayoutBlock[];
  } | null>(null);
  const layoutBlocks = stored?.from === blocks ? stored.blocks : blocks;

  // Toggle a chart type on/off, and keep the choice in the layout so the next visit draws it.
  const handleChartToggle = useCallback(
    (chartId: string) => {
      let next: ChartTypeId[];
      if (selectedCharts.includes(chartId as ChartTypeId)) {
        if (selectedCharts.length === 1) return;
        next = selectedCharts.filter((cid) => cid !== chartId);
      } else {
        next = [...selectedCharts, chartId as ChartTypeId];
      }
      const ordered = inLaneOrder(layoutBlocks, next, KNOWN_LANES);
      setSelectedCharts(ordered);
      if (layoutBlocks.length === 0) return;
      const available = new Set<string>(availableCharts.map((c) => c.id));
      const choices = layoutWithLanes(layoutBlocks, ordered, available, KNOWN_LANES);
      try {
        settings.setScreenLayout(ACTIVITY_LAYOUT_SCREEN, choices);
      } catch {
        // The lanes still change on screen; the choice is not kept.
        return;
      }
      setStored({
        from: blocks,
        blocks: layoutBlocks.map((block) => ({
          ...block,
          shown: choices.find((c) => c.id === block.id)?.shown ?? block.shown,
        })),
      });
    },
    [selectedCharts, layoutBlocks, blocks, availableCharts]
  );

  // The window decides whether the plot is turned, so a fold or a resize reads it again; the
  // surface takes it at open and hands the same one back.
  const windowSize = useWindowDimensions();
  const plotOrientation = fullscreenPlotOrientation({ os: Platform.OS, window: windowSize });

  const openChartFullscreen = useCallback(() => setIsChartFullscreen(true), []);
  const closeChartFullscreen = useCallback(() => setIsChartFullscreen(false), []);

  // The key above the intervals table, one chip per zone or role in its band's fill, a
  // neutral chip with no dot for an interval that has no band.
  const intervalZoneSummary = useMemo(() => {
    if (!intervalsData || !activity) return [];
    const scale = measuresPower(sport) ? 'power' : 'hr';
    return intervalChips(intervalsData, scale, isDark, t);
  }, [intervalsData, activity, sport, isDark, t]);

  // Each block is gated on the source it reads. Only the chart needs a stream;
  // the intervals are a persisted column and both zone cards are the engine's
  // bands, which come from the activity body when no stream was fetched.
  const hasIntervals = (intervalsData?.length ?? 0) > 0;
  const intervalsTitle = t(
    intervalsAreLaps(intervalsData) ? 'activityDetail.tabs.laps' : 'activityDetail.tabs.intervals'
  );
  // A held ride's laps are not shared, so no download is owed for them.
  const intervalsHeld = !hasIntervals && heldBack != null;
  const intervalsOwed = !hasIntervals && !intervalsHeld && intervalsOutcome === 'pending';
  const hasHrZones = (hrZones?.length ?? 0) > 0;
  const hasPowerZones = (powerZones?.length ?? 0) > 0;
  const hasZones = hasHrZones || hasPowerZones;
  const lanesShown = streams !== undefined && selectedCharts.length > 0;
  // Anything the card draws above the Intervals row, which a divider then separates it from.
  const chartAboveIntervals = !streamsDownloaded || availableCharts.length > 0 || lanesShown;
  const chartCardShown = chartAboveIntervals || hasIntervals || intervalsOwed;
  const showZones = activityCardShown(layoutBlocks, 'zones');
  const showStats = activityCardShown(layoutBlocks, 'stats');
  const hiddenCount = hiddenCards(layoutBlocks);
  const editLayout = useCallback(() => {
    void openLayoutSheet({
      screen: ACTIVITY_LAYOUT_SCREEN,
      title: t('layout.editTitle'),
      blocks: layoutBlocks,
      labels: layoutBlockLabels(
        ACTIVITY_LAYOUT_SCREEN,
        t,
        activityLaneLabels(effectiveChartConfigs)
      ),
    }).then((changed) => {
      if (changed) onLayoutChanged?.();
    });
  }, [layoutBlocks, effectiveChartConfigs, t, onLayoutChanged]);

  return (
    <>
      <ScrollView
        testID="activity-charts-scrollview"
        style={styles.tabScrollView}
        contentContainerStyle={styles.tabScrollContent}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!chartInteracting}
        {...pageScroll}
      >
        {leading}
        {!streamsDownloaded ||
        availableCharts.length > 0 ||
        hasIntervals ||
        intervalsOwed ||
        hasHrZones ||
        hasPowerZones ? (
          <View style={styles.chartSection}>
            {/* One card holds the chart from its toggles down to the Intervals row. */}
            {chartCardShown ? (
              <View style={styles.cardFrame}>
                <Card variant="raised" padding="none" testID="activity-chart-card">
                  {availableCharts.length > 0 && (
                    <View style={styles.chartControls}>
                      <View style={styles.chartSelectorContainer}>
                        <ChartTypeSelector
                          available={availableCharts}
                          selected={selectedCharts}
                          onToggle={handleChartToggle}
                        />
                      </View>
                      <IconButton
                        style={styles.fullscreenButton}
                        onPress={openChartFullscreen}
                        accessibilityLabel={t('maps.openFullscreen')}
                      >
                        <Icon
                          name="fullscreen"
                          size={iconSize.sm}
                          color={isDark ? colors.textOnFill : colors.textPrimary}
                        />
                      </IconButton>
                    </View>
                  )}

                  {!streamsDownloaded ? (
                    <BodyNotDownloaded
                      testID="streams-not-downloaded"
                      style={styles.chartBody}
                      message={t('statsScreen.curveNotDownloaded')}
                      status={streamsStatus}
                      onRetry={() => onRetryStreams?.()}
                    />
                  ) : null}

                  {lanesShown && streams ? (
                    <>
                      {canToggleXAxis ? (
                        <ChartXAxisSwitch
                          value={effectiveXAxisMode}
                          onValueChange={setXAxisMode}
                          style={styles.chartHeader}
                        />
                      ) : null}
                      <View style={styles.streamsBody}>
                        <ActivityStreams
                          streams={streams}
                          engineAverages={laneAverages}
                          selectedCharts={selectedCharts}
                          chartConfigs={effectiveChartConfigs}
                          onPointSelect={onPointSelect}
                          onInteractionChange={onInteractionChange}
                          xAxisMode={effectiveXAxisMode}
                          intervals={intervalsData}
                          activityType={sport}
                        />
                      </View>
                    </>
                  ) : null}

                  {/* The Intervals row. Its own source is the stored lap list, which is
                      persisted whether or not the streams were ever fetched. */}
                  {(intervalsOwed || hasIntervals) && chartAboveIntervals ? (
                    <RowDivider inset="none" />
                  ) : null}

                  {intervalsOwed ? (
                    <BodyNotDownloaded
                      testID="intervals-not-downloaded"
                      style={styles.intervalsPending}
                      textStyle={textStyle('badge', 'secondary', isDark)}
                      message={t('activityDetail.intervalsNotDownloaded')}
                      status={intervalsStatus}
                      onRetry={() => onRetryIntervals?.()}
                    />
                  ) : null}

                  {hasIntervals ? (
                    <View testID="activity-interval-table">
                      <View style={styles.intervalsBar}>
                        <CardHeader title={intervalsTitle} />
                        {intervalZoneSummary.length > 0 && (
                          <View style={styles.intervalsChips}>
                            {intervalZoneSummary.map((z, i) => (
                              <View
                                key={i}
                                style={[
                                  styles.zoneChip,
                                  {
                                    backgroundColor:
                                      z.color != null
                                        ? colorWithOpacity(z.color, opacity.tint2)
                                        : isDark
                                          ? darkColors.fillNeutral
                                          : colors.fillNeutral,
                                  },
                                ]}
                              >
                                {z.color != null ? (
                                  <View style={[styles.zoneDot, { backgroundColor: z.color }]} />
                                ) : null}
                                <Txt role="badge">
                                  {z.label} {t('units.times', { value: z.count })}{' '}
                                  {formatDurationHuman(z.totalTime)}
                                </Txt>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                      {intervalsData ? (
                        <IntervalsTable
                          intervals={intervalsData}
                          activityType={sport}
                          isMetric={isMetric}
                          isDark={isDark}
                          seconds={streams?.time}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </Card>
              </View>
            ) : null}

            {/* One row opens both zone charts. */}
            {hasZones && showZones ? (
              <View style={styles.cardFrame}>
                <Card variant="raised" padding="none">
                  <Row
                    testID="activity-zones-row"
                    behaviour="navigate"
                    accessibilityLabel={t('activityDetail.zones.title')}
                    onPress={() => openDetail({ kind: 'activity-zones', id: activityId })}
                  >
                    <Text style={[styles.zonesLabel, isDark && styles.zonesLabelDark]}>
                      {t('activityDetail.zones.title')}
                    </Text>
                  </Row>
                </Card>
              </View>
            ) : null}
          </View>
        ) : null}

        {belowFoldMounted ? (
          <>
            {/* Insightful Stats */}
            {showStats ? (
              <ComponentErrorBoundary part="activityStats" debugName="Activity Stats">
                <InsightfulStats
                  activity={activity}
                  wellness={activityWellness}
                  maxHR={maxHR}
                  maxHrSource={maxHrSource}
                  fitnessImpact={fitnessImpact}
                  newGround={newGround}
                  summary={summary}
                  heldBack={heldBack}
                />
              </ComponentErrorBoundary>
            ) : null}

            {/* With zones, the device line, provenance and the Garmin swap close the zones card. */}
            {!hasZones ? (
              <>
                {activity.deviceName ? (
                  <View style={styles.deviceAttributionContainer}>
                    <DeviceAttribution deviceName={activity.deviceName} />
                  </View>
                ) : null}
                <ActivityProvenanceLine provenance={provenance} />

                <ActivityGarminSwap activityId={activityId} />
              </>
            ) : null}

            {hiddenCount > 0 ? (
              <Button
                testID="activity-layout-hidden"
                label={t('layout.hiddenEdit', { count: hiddenCount })}
                variant="ghost"
                size="sm"
                onPress={editLayout}
                style={styles.hiddenBlocks}
              />
            ) : null}

            {debugEnabled && activity
              ? (() => {
                  const pageMetrics = getPageMetrics();
                  const ffiEntries =
                    pageMetrics.length > 0
                      ? pageMetrics.reduce<
                          Record<string, { calls: number; totalMs: number; maxMs: number }>
                        >((acc, m) => {
                          if (!acc[m.name]) acc[m.name] = { calls: 0, totalMs: 0, maxMs: 0 };
                          acc[m.name].calls++;
                          acc[m.name].totalMs += m.durationMs;
                          acc[m.name].maxMs = Math.max(acc[m.name].maxMs, m.durationMs);
                          return acc;
                        }, {})
                      : {};
                  const warnings: {
                    level: 'warn' | 'error';
                    message: string;
                  }[] = [];
                  const gpsPoints = streams?.latlng ? streams.latlng.length / 2 : 0;
                  if (gpsPoints > 2000) {
                    warnings.push({
                      level: 'warn',
                      message: `Polyline points: ${gpsPoints}`,
                    });
                  }
                  for (const [name, m] of Object.entries(ffiEntries)) {
                    if (m.maxMs > 200) {
                      warnings.push({
                        level: 'error',
                        message: `${name}: ${m.maxMs.toFixed(0)}ms (max)`,
                      });
                    }
                  }
                  return (
                    <>
                      {warnings.length > 0 && <DebugWarningBanner warnings={warnings} />}
                      <DebugInfoPanel
                        isDark={isDark}
                        entries={[
                          {
                            label: 'Activity ID',
                            value: activityId?.slice(0, 24) ?? ABSENT,
                          },
                          { label: 'Sport', value: activity.sportType ?? ABSENT },
                          {
                            label: 'GPS Points',
                            value: streams?.latlng ? String(gpsPoints) : ABSENT,
                          },
                          {
                            label: 'HR Samples',
                            value: streams?.heartrate ? String(streams.heartrate.length) : ABSENT,
                          },
                          {
                            label: 'Power Samples',
                            value: streams?.watts ? String(streams.watts.length) : ABSENT,
                          },
                          {
                            label: 'Cadence Samples',
                            value: streams?.cadence ? String(streams.cadence.length) : ABSENT,
                          },
                          {
                            label: 'Sections Matched',
                            value: String(engineSectionCount),
                          },
                          {
                            label: 'Custom Sections',
                            value: String(customSectionCount),
                          },
                          ...Object.entries(ffiEntries).map(([name, m]) => ({
                            label: name,
                            value: `${m.calls}x ${m.totalMs.toFixed(0)}ms`,
                          })),
                        ]}
                      />
                    </>
                  );
                })()
              : null}
          </>
        ) : null}
      </ScrollView>

      {/* Fullscreen Chart Modal */}
      <FullscreenSurface
        visible={isChartFullscreen}
        orientation={plotOrientation}
        navigationBarTranslucent
        onRequestClose={closeChartFullscreen}
      >
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SafeAreaProvider>
            <FullscreenPlotLayout
              isDark={isDark}
              closeLabel={t('common.close')}
              onClose={closeChartFullscreen}
              controls={
                <View style={styles.fullscreenControlStack}>
                  <ChartTypeSelector
                    available={availableCharts}
                    selected={selectedCharts}
                    onToggle={handleChartToggle}
                    ground={isDark ? darkColors.surface : colors.surface}
                    centred
                  />
                  {canToggleXAxis ? (
                    <ChartXAxisSwitch
                      value={effectiveXAxisMode}
                      onValueChange={setXAxisMode}
                      style={styles.fullscreenXAxisSwitch}
                    />
                  ) : null}
                </View>
              }
              renderPlot={(plotHeight) =>
                streams && selectedCharts.length > 0 ? (
                  <ActivityStreams
                    streams={streams}
                    engineAverages={laneAverages}
                    selectedCharts={selectedCharts}
                    chartConfigs={effectiveChartConfigs}
                    height={plotHeight}
                    onPointSelect={onPointSelect}
                    onInteractionChange={onInteractionChange}
                    xAxisMode={effectiveXAxisMode}
                    intervals={intervalsData}
                    activityType={sport}
                  />
                ) : null
              }
            />
          </SafeAreaProvider>
        </GestureHandlerRootView>
      </FullscreenSurface>
    </>
  );
});

/**
 * The full-screen plot's chrome and plot, laid out from the insets of the
 * full-screen window itself. Read here, under the Modal's own provider, they
 * belong to the Modal's window, which on Android is a separate dialog, and they
 * follow its rotation rather than the portrait screen behind it.
 */
function FullscreenPlotLayout({
  isDark,
  closeLabel,
  onClose,
  controls,
  renderPlot,
}: {
  isDark: boolean;
  closeLabel: string;
  onClose: () => void;
  controls: React.ReactNode;
  renderPlot: (plotHeight: number) => React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height: frameHeight } = useSafeAreaFrame();
  // The plot waits for the controls row to be measured: its height grows when
  // the chips wrap under a larger text size, and that height is the plot's.
  const [chromeHeight, setChromeHeight] = useState<number | null>(null);
  const frame = fullscreenPlotFrame(insets, frameHeight, chromeHeight ?? 0);
  const onControlsLayout = useCallback(
    (event: LayoutChangeEvent) => setChromeHeight(event.nativeEvent.layout.height),
    []
  );

  return (
    <View
      style={[
        styles.fullscreenContainer,
        isDark && styles.fullscreenContainerDark,
        {
          paddingTop: frame.padding.top,
          paddingRight: frame.padding.right,
          paddingBottom: frame.padding.bottom,
          paddingLeft: frame.padding.left,
        },
      ]}
    >
      <IconButton
        accessibilityLabel={closeLabel}
        style={[styles.fullscreenCloseButton, frame.closeButton]}
        onPress={onClose}
      >
        <Icon
          name="close"
          size={iconSize.lg}
          color={isDark ? colors.textOnFill : colors.textPrimary}
        />
      </IconButton>

      <View
        testID="fullscreen-chart-controls"
        style={styles.fullscreenControls}
        onLayout={onControlsLayout}
      >
        {controls}
      </View>

      {chromeHeight !== null && (
        // The lanes share the plot height down to a floor each, so many of
        // them in landscape scroll rather than clip.
        // sheet-scroll-exempt: the full-window modal is a window of its own, not the sheet's body.
        <ScrollView
          style={styles.fullscreenChartWrapper}
          contentContainerStyle={styles.fullscreenChartContent}
          showsVerticalScrollIndicator={false}
        >
          {renderPlot(frame.plotHeight)}
        </ScrollView>
      )}
    </View>
  );
}

const BOTTOM_BAR_HEIGHT = 80;

const styles = StyleSheet.create({
  hiddenBlocks: {
    alignSelf: 'flex-start',
    marginBottom: spacing.md,
  },
  tabScrollView: {
    flex: 1,
  },
  tabScrollContent: {
    paddingBottom: spacing.xl + BOTTOM_BAR_HEIGHT,
  },
  chartSection: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  chartControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingStart: spacing.sm,
    paddingTop: spacing.xs,
  },
  chartSelectorContainer: {
    flex: 1,
  },
  cardFrame: {
    marginBottom: spacing.sm,
  },
  chartHeader: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  zonesLabel: { flex: 1, ...typography.body, color: colors.textPrimary },
  zonesLabelDark: { color: darkColors.textPrimary },
  chartBody: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    minHeight: 180,
  },
  // The lanes set their own height, one lane height per selected stream.
  streamsBody: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  intervalsPending: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xsPlus,
  },
  // The card clips, so the bar is drawn at the tap target rather than reaching
  // it through slop.
  intervalsBar: {
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xsPlus,
    minHeight: layout.minTapTarget,
  },
  intervalsChips: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  zoneChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xsPlus,
    paddingVertical: spacing.xxs,
    borderRadius: layout.borderRadiusXs,
    gap: spacing.xs,
  },
  zoneDot: {
    width: 6,
    height: 6,
    borderRadius: layout.borderRadiusFull,
  },
  deviceAttributionContainer: {
    alignItems: 'center',
    marginTop: spacing.lg,
    paddingVertical: spacing.sm,
  },
  fullscreenButton: {
    marginLeft: 'auto',
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  fullscreenContainerDark: {
    backgroundColor: darkColors.surface,
  },
  fullscreenCloseButton: {
    position: 'absolute',
    width: controlHeight.button,
    height: controlHeight.button,
    borderRadius: layout.borderRadiusFull,
    backgroundColor: opacity.overlay.medium,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: layers.raised,
  },
  fullscreenControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: controlHeight.button,
    // Clears the close button on both sides, so the chips stay centred.
    paddingHorizontal: controlHeight.button + spacing.sm,
    paddingBottom: spacing.xs,
  },
  fullscreenControlStack: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
  },
  fullscreenXAxisSwitch: {
    alignSelf: 'stretch',
  },
  fullscreenChartWrapper: {
    flex: 1,
  },
  fullscreenChartContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
