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
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { ActivityStreams } from './ActivityStreams';
import { ChartTypeSelector } from './ChartTypeSelector';
import { ChartXAxisSwitch, type ChartXAxisMode } from './ChartXAxisSwitch';
import { IntervalsTable } from './IntervalsTable';
import { ActivityPlacesRow } from './ActivityPlaces';
import { ActivityNotificationClaim } from './ActivityNotificationClaim';
import { ActivityBestEfforts } from './ActivityBestEfforts';
import { ActivityPlanSteps, ActivityPlannedSteps } from './ActivityPlanSteps';
import { useActivityLayoutEditor } from '../hooks/useActivityLayoutEditor';
import { InsightfulStats } from './stats';
import type { StatStream } from './stats/types';
import {
  BodyNotDownloaded,
  ComponentErrorBoundary,
  Button,
  DeviceAttribution,
  IconButton,
  RowDivider,
  SectionTitle,
} from '@/shared/ui';
import { Txt, textStyle } from '@/shared/ui/Txt';
import { Icon } from '@/shared/ui/Icon';
import { useLargeText } from '@/shared/ui/useLargeText';
import { ActivityDebugPanel } from './ActivityDebugPanel';
import { intervalChips } from '../lib/intervalChips';
import { intervalsAreLaps } from '../lib/intervalTypeLabel';
import { useFFITimer } from '@/shared/debug/useFFITimer';
import { measuresPower, isSwimmingActivity } from '@/shared/activity/activityUtils';
import type {
  FfiActivityHeldBack,
  FfiActivityWeather,
  HrZoneBand,
  PowerZoneBand,
  ActivityFitnessImpact,
  ActivityFitnessStep,
  ActivityRecord,
  NotificationClaim,
  FfiPlacesSummary,
  ActivitySummary,
  FfiMaxHrSource,
  FfiLayoutBlock,
  FfiActivityBest,
  FfiStepRow,
  FfiWeekPlanStep,
} from 'veloqrs';
import type { EngineBodyStatus } from '@/shared/native/engineBodies';
import type { IntervalsOutcome } from '../hooks/useActivities';
import type { ActivityNewGround } from '../hooks/useActivitySectionHighlights';
import {
  getAvailableCharts,
  chartConfigsFor,
  CHART_CONFIGS,
} from '@/features/activity/lib/chartConfig';
import { engineLaneAverages } from '@/features/activity/lib/laneAverages';
import { fullscreenPlotOrientation } from '@/features/activity/lib/fullscreenPlotOrientation';
import { formatDurationHuman } from '@/shared/format/format';
import { formatPercent } from '@/shared/format';
import { ZoneShareBar } from '@/shared/charts';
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
  darkColors,
  iconSize,
  layout,
  opacity,
  spacing,
  typography,
  sizes,
} from '@/theme';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { Row } from '@/shared/ui/Row';
import { ChartCardSlotProvider, OfferedAction, useOfferedSlot } from '@/shared/ui/chartCardSlot';
import { useHeroScrollProps } from '@/shared/ui/heroScroll';
import { usePagerPageScrollProps } from '@/shared/ui/pagerPageScroll';
import { saveScreenLayout } from '@/shared/app/layoutSheet';
import { sheetSurface } from '@/shared/app/screenHeaders';
import {
  ACTIVITY_LAYOUT_SCREEN,
  activityCardShown,
  chosenLanes,
  hiddenCards,
  inLaneOrder,
  layoutWithLanes,
} from '@/features/activity/lib/activityLayout';
import { ActivityGarminSwap } from './ActivityGarminSwap';
import { FullscreenPlotLayout } from './FullscreenPlotLayout';

const KNOWN_LANES: ReadonlySet<string> = new Set(Object.keys(CHART_CONFIGS));
const NO_BLOCKS: readonly FfiLayoutBlock[] = [];
const STAT_LANES: ReadonlySet<string> = new Set(['power', 'heartrate', 'speed', 'pace', 'cadence']);
const NO_STAT_LANES: readonly StatStream[] = [];

/** The control row's leading inset, and the gap between its items. */
const CONTROL_ROW_INSET = layout.screenPadding;
const CONTROL_ROW_GAP = spacing.xs;

/**
 * Whether the Distance / Time switch sits on a line of its own under the chips. Past the dense
 * text cap the chips shrink beside the switch, and once less than two chips' width is left
 * beside it the switch moves to the trailing end of a second line. Below the cap it stays on the
 * row. Until the row, the switch, the full-screen button and a chip are measured it stays on the
 * row too.
 */
function axisSwitchOnOwnLine({
  largeText,
  rowWidth,
  switchWidth,
  trailingWidth,
  chipWidth,
}: {
  largeText: boolean;
  rowWidth: number | undefined;
  switchWidth: number | undefined;
  trailingWidth: number | undefined;
  chipWidth: number | undefined;
}): boolean {
  if (!largeText || rowWidth === undefined || switchWidth === undefined) return false;
  if (trailingWidth === undefined || chipWidth === undefined || chipWidth <= 0) return false;
  const strip = rowWidth - CONTROL_ROW_INSET - switchWidth - trailingWidth - 2 * CONTROL_ROW_GAP;
  return strip < 2 * chipWidth;
}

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
  fitnessStep?: ActivityFitnessStep | null | undefined;
  /** Tile coverage against earlier activities, for the new ground stat */
  newGround?: ActivityNewGround | undefined;
  /** The speed, times and cadence stored with the activity, from the detail screen read */
  summary?: ActivitySummary | undefined;
  /** The engine-resolved zone bands and time in each, from the detail screen read */
  hrZones?: HrZoneBand[] | undefined;
  /** The engine-resolved power zone bands in watts and time in each, from the detail screen read */
  powerZones?: PowerZoneBand[] | undefined;
  /** The "Where it is" row's line, from the detail screen read */
  placesSummary?: FfiPlacesSummary | null | undefined;
  /** The row sits on this tab: the first tab, which for a strength session is its exercises */
  showPlaces?: boolean | undefined;
  /** What the activity's notification claimed, from the detail screen read */
  notificationClaim?: NotificationClaim | null | undefined;
  /** The hold on the ride, from the detail screen read: its laps are not shared */
  heldBack?: FfiActivityHeldBack | null | undefined;
  /** Whether intervals.icu has served the ride's figures, from the detail screen read */
  origins?: { serverFigures: boolean } | null | undefined;
  /** The bounds of the stored weather series, from the detail screen read */
  weather?: FfiActivityWeather | null | undefined;
  /** The cards and lanes in the athlete's order, from the detail screen read; hidden ones included */
  blocks?: readonly FfiLayoutBlock[] | undefined;
  /** The layout was changed in the editor, so the detail screen reads it again */
  onLayoutChanged?: (() => void) | undefined;
  /** The screen's opening transition has ended, so the content below the top chart may mount */
  transitionSettled: boolean;
  onPointSelect: (index: number | null) => void;
  onInteractionChange: (isInteracting: boolean) => void;
  /**
   * A block drawn below the chart card and its zones row, inside the page's scroll body, so the
   * chart is what the page opens on. The section is memoised, so the caller passes a node that
   * keeps its identity between renders.
   */
  trailing?: React.ReactNode | undefined;
  /** The bests this activity holds or held, from the detail read. */
  bestEfforts?: readonly FfiActivityBest[] | undefined;
  /** Each step of the plan the recording followed, planned beside done, from the detail read. */
  planSteps?: readonly FfiStepRow[] | undefined;
  /** The paired entry's planned steps, drawn only when `planSteps` is empty. */
  plannedSteps?: readonly FfiWeekPlanStep[] | undefined;
}

const NO_BESTS: readonly FfiActivityBest[] = [];
const NO_STEPS: readonly FfiStepRow[] = [];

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
  fitnessStep,
  newGround,
  summary,
  hrZones,
  powerZones,
  placesSummary,
  showPlaces = true,
  notificationClaim,
  heldBack,
  origins,
  weather,
  blocks = NO_BLOCKS,
  onLayoutChanged,
  transitionSettled,
  onPointSelect,
  onInteractionChange,
  trailing,
  bestEfforts = NO_BESTS,
  planSteps = NO_STEPS,
  plannedSteps,
}: ActivityChartsSectionProps) {
  const { t } = useTranslation();
  const pageScroll = usePagerPageScrollProps();
  const heroScroll = useHeroScrollProps();
  const openDetail = useOpenDetail();
  const sport = toActivityType(activity.sportType);
  const { getPageMetrics } = useFFITimer();

  // Chart state
  const [selectedCharts, setSelectedCharts] = useState<ChartTypeId[]>([]);
  // The layout the drawn lanes were last seeded from. The chips only ever change the lanes they
  // store, so a layout that arrives from outside them (the first read, or the editor saved) seeds
  // them again.
  const [seededFrom, setSeededFrom] = useState<readonly FfiLayoutBlock[] | null>(null);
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

  const laneAverages = useMemo(
    () => engineLaneAverages(activity, summary, effectiveChartConfigs),
    [activity, summary, effectiveChartConfigs]
  );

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

  // Seed the drawn lanes from the layout when data loads, and again whenever the layout is handed
  // down anew. Set during render rather than in an effect, so the first frame with streams already
  // carries it.
  if (seededFrom !== blocks && availableCharts.length > 0 && activity) {
    const availableIds = new Set<string>(availableCharts.map((c) => c.id));
    const chosen = chosenLanes(blocks, KNOWN_LANES).filter((lane) => availableIds.has(lane));
    const defaultChart = defaultChartFor(sport);
    const isDefaultAvailable = availableCharts.some((c) => c.id === defaultChart);
    const initialChart = isDefaultAvailable ? defaultChart : availableCharts[0].id;
    setSelectedCharts(chosen.length > 0 ? chosen : [initialChart]);
    setSeededFrom(blocks);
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
        saveScreenLayout(ACTIVITY_LAYOUT_SCREEN, choices);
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

  // The control row's measures, undefined until laid out, which decide where the switch sits.
  const largeText = useLargeText();
  const [controlsWidth, setControlsWidth] = useState<number>();
  const [axisWidth, setAxisWidth] = useState<number>();
  const [trailingWidth, setTrailingWidth] = useState<number>();
  const [chipWidth, setChipWidth] = useState<number>();
  const onControlsLayout = useCallback(
    (event: LayoutChangeEvent) => setControlsWidth(event.nativeEvent.layout.width),
    []
  );
  const onAxisLayout = useCallback(
    (event: LayoutChangeEvent) => setAxisWidth(event.nativeEvent.layout.width),
    []
  );
  const onTrailingLayout = useCallback(
    (event: LayoutChangeEvent) => setTrailingWidth(event.nativeEvent.layout.width),
    []
  );
  const axisOnOwnLine = axisSwitchOnOwnLine({
    largeText,
    rowWidth: controlsWidth,
    switchWidth: axisWidth,
    trailingWidth,
    chipWidth,
  });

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
  const statLanesShown = useMemo(
    () =>
      lanesShown
        ? selectedCharts.filter((id): id is StatStream => STAT_LANES.has(id))
        : NO_STAT_LANES,
    [lanesShown, selectedCharts]
  );
  // Anything the Chart section draws, which a divider then separates from the Intervals section.
  const chartSlot = useOfferedSlot();
  const noElevation = streams?.noElevation === true;
  const elevationOwed = streams?.elevationOwed === true;
  const chartAboveIntervals =
    !streamsDownloaded || availableCharts.length > 0 || lanesShown || noElevation || elevationOwed;
  const showZones = activityCardShown(layoutBlocks, 'zones');
  const zonesPreview = useMemo(() => {
    const power = measuresPower(sport) && hasPowerZones;
    const bands = power ? powerZones : hasHrZones ? hrZones : powerZones;
    const kind = bands === hrZones ? 'previewHeartRate' : 'previewPower';
    if (bands == null || bands.length === 0) return null;
    const most = bands.reduce((top, band) => (band.share > top.share ? band : top));
    return {
      bands: bands.map(({ zone, share }) => ({ zone, share })),
      caption: t(`activityDetail.zones.${kind}`, {
        zone: most.zone,
        share: formatPercent(most.share),
      }),
    };
  }, [sport, hasPowerZones, hasHrZones, hrZones, powerZones, t]);
  const showStats = activityCardShown(layoutBlocks, 'stats');
  const hiddenCount = hiddenCards(layoutBlocks);
  const openLayoutEditor = useActivityLayoutEditor({
    configs: effectiveChartConfigs,
    onChanged: onLayoutChanged,
  });

  return (
    <>
      <ScrollView
        testID="activity-charts-scrollview"
        style={styles.tabScrollView}
        contentContainerStyle={styles.tabScrollContent}
        showsVerticalScrollIndicator={false}
        scrollEnabled={!chartInteracting}
        {...pageScroll}
        {...heroScroll}
      >
        {chartAboveIntervals || hasIntervals || intervalsOwed || hasHrZones || hasPowerZones ? (
          <View style={styles.chartSection}>
            {/* The chart: its toggles, the axis switch and the lanes, under one label. */}
            {chartAboveIntervals ? (
              <ChartCardSlotProvider value={chartSlot.slot}>
                <View testID="activity-chart-group">
                  <View style={styles.chartTitleRow}>
                    <SectionTitle
                      level="group"
                      inset={false}
                      style={styles.chartTitle}
                      testID="activity-section-chart"
                    >
                      {t('activityDetail.sections.chart')}
                    </SectionTitle>
                    <OfferedAction action={chartSlot.action} />
                  </View>
                  {availableCharts.length > 0 && (
                    <>
                      <View
                        testID="chart-controls"
                        style={styles.chartControls}
                        onLayout={onControlsLayout}
                      >
                        <View style={styles.chartSelectorContainer}>
                          <ChartTypeSelector
                            available={availableCharts}
                            selected={selectedCharts}
                            onToggle={handleChartToggle}
                            onChipWidth={setChipWidth}
                            ground={sheetSurface(Platform.OS, Platform.Version, isDark)}
                          />
                        </View>
                        {lanesShown && canToggleXAxis && !axisOnOwnLine ? (
                          <View onLayout={onAxisLayout}>
                            <ChartXAxisSwitch
                              value={effectiveXAxisMode}
                              onValueChange={setXAxisMode}
                            />
                          </View>
                        ) : null}
                        <View style={styles.fullscreenButton} onLayout={onTrailingLayout}>
                          <IconButton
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
                      </View>
                      {lanesShown && canToggleXAxis && axisOnOwnLine ? (
                        <View
                          testID="chart-controls-axis-line"
                          style={styles.chartControlsAxisLine}
                        >
                          <View onLayout={onAxisLayout}>
                            <ChartXAxisSwitch
                              value={effectiveXAxisMode}
                              onValueChange={setXAxisMode}
                            />
                          </View>
                        </View>
                      ) : null}
                    </>
                  )}

                  {noElevation ? (
                    <Txt
                      testID="activity-no-elevation"
                      role="caption"
                      tone="secondary"
                      style={styles.chartBody}
                    >
                      {t('activityDetail.noElevation')}
                    </Txt>
                  ) : null}

                  {elevationOwed ? (
                    <Txt
                      testID="activity-elevation-owed"
                      role="caption"
                      tone="secondary"
                      style={styles.chartBody}
                    >
                      {t('activityDetail.elevationOwed')}
                    </Txt>
                  ) : null}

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
                  ) : null}
                </View>
              </ChartCardSlotProvider>
            ) : null}

            {/* The Intervals section. Its own source is the stored lap list, which is persisted
                whether or not the streams were ever fetched. */}
            {intervalsOwed || hasIntervals ? (
              <View>
                {chartAboveIntervals ? <RowDivider inset="edge" /> : null}
                <SectionTitle level="group" testID="activity-section-intervals">
                  {intervalsTitle}
                </SectionTitle>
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
              </View>
            ) : null}

            {/* One row opens both zone charts, and previews the time in each zone. */}
            {hasZones && showZones ? (
              <View>
                <SectionTitle level="group" testID="activity-section-zones">
                  {t('activityDetail.zones.title')}
                </SectionTitle>
                <Row
                  testID="activity-zones-row"
                  behaviour="navigate"
                  accessibilityLabel={
                    zonesPreview != null
                      ? `${t('activityDetail.zones.title')}, ${zonesPreview.caption}`
                      : t('activityDetail.zones.title')
                  }
                  onPress={() => openDetail({ kind: 'activity-zones', id: activityId })}
                >
                  <View style={styles.zonesPreview}>
                    {zonesPreview != null ? (
                      <>
                        <ZoneShareBar testID="activity-zones-preview" bands={zonesPreview.bands} />
                        <Txt role="caption" tone="secondary">
                          {zonesPreview.caption}
                        </Txt>
                      </>
                    ) : (
                      <Text style={[styles.zonesLabel, isDark && styles.zonesLabelDark]}>
                        {t('activityDetail.zones.title')}
                      </Text>
                    )}
                  </View>
                </Row>
              </View>
            ) : null}
          </View>
        ) : null}

        {trailing}

        {belowFoldMounted ? (
          <>
            {/* Insightful Stats */}
            {showStats ? (
              <View>
                <SectionTitle level="group" testID="activity-section-stats">
                  {t('activityDetail.sections.stats')}
                </SectionTitle>
                <ComponentErrorBoundary part="activityStats" debugName="Activity Stats">
                  <InsightfulStats
                    activity={activity}
                    wellness={activityWellness}
                    maxHR={maxHR}
                    maxHrSource={maxHrSource}
                    fitnessImpact={fitnessImpact}
                    fitnessStep={fitnessStep}
                    newGround={newGround}
                    summary={summary}
                    heldBack={heldBack}
                    origins={origins}
                    weather={weather}
                    shownLanes={statLanesShown}
                  />
                </ComponentErrorBoundary>
              </View>
            ) : null}

            {/* With zones, the device line and the Garmin swap close the zones card. */}
            {!hasZones ? (
              <>
                {activity.deviceName ? (
                  <View style={styles.deviceAttributionContainer}>
                    <DeviceAttribution deviceName={activity.deviceName} />
                  </View>
                ) : null}

                <ActivityGarminSwap activityId={activityId} />
              </>
            ) : null}

            {/* Outside the zones branch, so the row never moves into the zones card. */}
            {showPlaces ? (
              <ActivityPlacesRow activityId={activityId} summary={placesSummary} />
            ) : null}

            <ActivityNotificationClaim claim={notificationClaim} />

            <ActivityPlanSteps steps={planSteps} swim={isSwimmingActivity(sport)} isDark={isDark} />
            {planSteps.length === 0 && plannedSteps ? (
              <ActivityPlannedSteps steps={plannedSteps} isDark={isDark} />
            ) : null}

            <ActivityBestEfforts bests={bestEfforts} isDark={isDark} />

            {hiddenCount > 0 ? (
              <Button
                testID="activity-layout-hidden"
                label={t('layout.hiddenEdit', { count: hiddenCount })}
                variant="ghost"
                size="sm"
                onPress={() => void openLayoutEditor(layoutBlocks)}
                style={styles.hiddenBlocks}
              />
            ) : null}

            {debugEnabled && activity ? (
              <ActivityDebugPanel
                activityId={activityId}
                sportType={activity.sportType}
                streams={streams}
                engineSectionCount={engineSectionCount}
                customSectionCount={customSectionCount}
                isDark={isDark}
                pageMetrics={getPageMetrics()}
              />
            ) : null}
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
                    <ChartXAxisSwitch value={effectiveXAxisMode} onValueChange={setXAxisMode} />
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
    paddingTop: spacing.sm,
  },
  chartTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: CONTROL_ROW_INSET,
  },
  chartTitle: {
    flexShrink: 1,
  },
  chartControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CONTROL_ROW_GAP,
    paddingHorizontal: CONTROL_ROW_INSET,
  },
  chartControlsAxisLine: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: CONTROL_ROW_INSET,
  },
  chartSelectorContainer: {
    flex: 1,
  },
  zonesPreview: { flex: 1, gap: spacing.xs },
  zonesLabel: { flex: 1, ...typography.body, color: colors.textPrimary },
  zonesLabelDark: { color: darkColors.textPrimary },
  chartBody: {
    paddingHorizontal: layout.screenPadding,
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
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.xsPlus,
  },
  intervalsBar: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: spacing.xsPlus,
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
    width: sizes.dotSm,
    height: sizes.dotSm,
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
  fullscreenControlStack: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
  },
});
