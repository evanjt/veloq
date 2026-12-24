/**
 * The performance block of the section and route detail pages: one row of the
 * sport, view and range menus, the panel with the timing method under
 * the plot, or what stands in for it while the time streams load, after they
 * failed, or when nothing is left.
 */

import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ExcludedAttemptsLink } from './ExcludedAttemptsLink';
import { useExperimental } from '@/features/settings/light';
import { gradeAdjustedInfoKey } from '@/features/routes/lib/gradeAdjusted';
import { PerformanceControlsRow, PerformanceViewTabs } from './PerformanceControlsRow';
import { availablePlots } from '@/features/routes/lib/performancePanel';
import { PerformanceChartPanel, type ShowAttemptRequest } from './PerformanceChartPanel';
import { SectionStreamsNotice } from './SectionStreamsNotice';
import { SportSelectButton, type SportTypeOption } from '../SportSelectButton';
import type {
  DirectionBestRecord,
  DirectionSummaryStats,
} from '@/features/routes/lib/performanceTypes';
import { SECTION_TIME_RANGES, type SectionTimeRange } from '@/features/routes/constants';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { PERFORMANCE_PLACEHOLDER_HEIGHT, spacing } from '@/theme';
import type {
  FfiAttemptHistograms,
  FfiGradeAdjusted,
  FfiGradeAdjustedWithheld,
  FfiRecordProgressions,
  FfiScatterFocus,
  FfiSectionProgress,
  FfiSectionLapCurves,
  FfiSectionTrendCurves,
} from 'veloqrs';
import type { SectionDeltaLine } from '@/features/routes/lib/deltaLayout';
import type { ChartDirection } from '@/features/routes/lib/scatterData';
import type { RoutePoint, PerformanceDataPoint } from '@/types';
import { toActivityType } from '@/types';
import { EmptyState, ErrorState, InfoButton, SelectButton, Shimmer } from '@/shared/ui';
import { attemptBasis, readsPace } from '@/features/routes/lib/attemptBasis';
import { FLOW_EXPAND, completeFlowAfterFrame, markFlow } from '@/shared/debug/flowTiming';
import type { UseSectionTimeStreamSyncResult } from '@/features/routes/hooks/useSectionPerformances';

/** Where the time streams the section's lap times depend on stand. */
export type SectionStreamsState =
  | { status: 'ready'; onRetry: () => void }
  | { status: 'loading'; onRetry: () => void }
  /** The wait ended with streams missing: the efforts read are a partial set. */
  | { status: 'partial'; outstanding: number; onRetry: () => void }
  | { status: 'failed'; error: unknown; onRetry: () => void };

/** The stream state a section screen draws from its time-stream sync. */
export function sectionStreamsState(
  sync: Pick<UseSectionTimeStreamSyncResult, 'ready' | 'error' | 'outstanding' | 'refetch'>
): SectionStreamsState {
  const onRetry = sync.refetch;
  if (sync.error) return { status: 'failed', error: sync.error, onRetry };
  if (!sync.ready) return { status: 'loading', onRetry };
  if (sync.outstanding > 0) return { status: 'partial', outstanding: sync.outstanding, onRetry };
  return { status: 'ready', onRetry };
}

/**
 * What the chart's attempts are: a section's laps, timed over the section, or
 * a route's whole activities, timed on moving time and plotted as times.
 */
export type PerformanceSubject = 'section' | 'route';

export interface SectionPerformanceSectionProps {
  /** Absent means a section. */
  subject?: PerformanceSubject | undefined;
  isDark: boolean;
  /** The sport whose efforts are plotted. Decides pace against speed units. */
  /** The sport on screen, absent until the engine has answered. */
  sportType: string | undefined;
  chartData: (PerformanceDataPoint & { x: number })[];
  /** The engine's trend curves for the range and sport on screen. */
  trendCurves: FfiSectionTrendCurves;
  /** The engine's attempt-time bins for the range and sport on screen. */
  histograms?: FfiAttemptHistograms | undefined;
  /** The engine's attempts of both directions on one grade-adjusted scale. */
  gradeAdjusted?: FfiGradeAdjusted | undefined;
  /** Why the read offers no grade-adjusted scale. */
  gradeAdjustedWithheld?: FfiGradeAdjustedWithheld | undefined;
  /** The engine's scatter range per direction, with the attempts past it counted. */
  scatterFocus?: FfiScatterFocus | undefined;
  /** The engine's record progression per direction. */
  recordProgression?: FfiRecordProgressions | undefined;
  /** The engine's improvement and record falls per direction over the range. */
  progress?: FfiSectionProgress | undefined;
  /** The engine's lap delta curves for the range and sport on screen. */
  curves?: FfiSectionLapCurves | undefined;
  /** Called with the attempt the delta plot emphasises while it is shown, else null. */
  onDeltaLineChange?: ((line: SectionDeltaLine | null) => void) | undefined;
  /** Called with the direction the chart is on while both are drawn, else null. */
  onShownDirectionChange?: ((direction: ChartDirection | null) => void) | undefined;
  /** Called with the metres along the section the delta chart is scrubbed to, null when it ends. */
  onScrubDistanceChange?: ((distanceM: number | null) => void) | undefined;
  forwardStats: DirectionSummaryStats | null;
  reverseStats: DirectionSummaryStats | null;
  bestForwardRecord: DirectionBestRecord | null;
  bestReverseRecord: DirectionBestRecord | null;
  bestForwardIsRecord: boolean;
  bestReverseIsRecord: boolean;
  /**
   * Every activity's time stream is read, so the bests on screen are the
   * record. Until then no record mark is drawn. Absent means settled.
   */
  recordsSettled?: boolean | undefined;
  onActivitySelect: (activityId: string | null, activityPoints?: RoutePoint[], date?: Date) => void;
  onExcludeActivity?: ((activityId: string) => void) | undefined;
  onIncludeActivity?: ((activityId: string) => void) | undefined;
  /** Opens the section's laps at an activity that lapped it. */
  onOpenLaps?: ((activityId: string) => void) | undefined;
  onSetAsReference?: ((activityId: string) => void) | undefined;
  referenceActivityId?: string | undefined;
  referenceChosen?: boolean | undefined;
  showExcluded?: boolean | undefined;
  /** The excluded attempts the engine holds back for the range and sport on screen. */
  excludedCount?: number | undefined;
  onToggleShowExcluded?: (() => void) | undefined;
  highlightedActivityId?: string | undefined;
  /** An attempt the chart is asked to select, and the call that spends the request. */
  showAttempt?: ShowAttemptRequest | null | undefined;
  onShowAttemptDone?: (() => void) | undefined;
  sectionTimeRange: SectionTimeRange;
  onTimeRangeChange: (range: SectionTimeRange) => void;
  /** Absent means settled. While streams load or failed, an empty chart is not a result. */
  streams?: SectionStreamsState | undefined;
  /** The sports the read offers, as a menu beside the range; empty or absent draws none. */
  sportOptions?: readonly SportTypeOption[] | undefined;
  /** Called with the sport chosen. */
  onSelectSport?: ((sport: string) => void) | undefined;
}

// The menu is disabled when no attempts are in the range, so it never picks.
const keepView = () => undefined;

export function SectionPerformanceSection({
  subject = 'section',
  isDark,
  sportType,
  chartData,
  trendCurves,
  histograms,
  gradeAdjusted,
  gradeAdjustedWithheld,
  scatterFocus,
  recordProgression,
  progress,
  curves,
  onDeltaLineChange,
  onShownDirectionChange,
  onScrubDistanceChange,
  forwardStats,
  reverseStats,
  bestForwardRecord,
  bestReverseRecord,
  bestForwardIsRecord,
  bestReverseIsRecord,
  recordsSettled,
  onActivitySelect,
  onExcludeActivity,
  onIncludeActivity,
  onOpenLaps,
  onSetAsReference,
  referenceActivityId,
  referenceChosen,
  showExcluded,
  excludedCount = 0,
  onToggleShowExcluded,
  highlightedActivityId,
  showAttempt,
  onShowAttemptDone,
  sectionTimeRange,
  onTimeRangeChange,
  streams,
  sportOptions,
  onSelectSport,
}: SectionPerformanceSectionProps) {
  const { t } = useTranslation();
  const hasEfforts = chartData.length > 0;
  const isRoute = subject === 'route';
  const method = t(isRoute ? 'routes.timeMethod' : 'sections.timeMethod');
  // A time or a pace reads lower as faster, so the line says which way is up.
  const basis = attemptBasis(toActivityType(sportType), isRoute);
  const orientedMethod =
    basis === 'time' || readsPace(basis) ? t('sections.methodFasterAtTop', { method }) : method;
  const estimatedMethod = chartData.some((d) => d.estimated === true)
    ? t('sections.methodEstimated', { method: orientedMethod })
    : orientedMethod;
  const drawsTrend = Object.values(trendCurves).some((curve) => (curve?.length ?? 0) >= 2);
  const methodLine = drawsTrend
    ? t('sections.methodWithTrend', {
        method: estimatedMethod,
        trend: t('sections.legendTrendMethod'),
      })
    : estimatedMethod;
  const adjustedKey = gradeAdjustedInfoKey(
    useExperimental('gradeAdjusted'),
    gradeAdjusted,
    gradeAdjustedWithheld
  );

  useEffect(() => {
    completeFlowAfterFrame(FLOW_EXPAND);
  }, [sectionTimeRange, chartData]);

  const sportMenu =
    sportOptions && sportOptions.length > 1 && onSelectSport ? (
      <SportSelectButton
        options={sportOptions}
        selectedType={sportType}
        onSelect={onSelectSport}
        style={styles.sport}
        subject={subject}
        size="compact"
      />
    ) : null;
  const rangeMenu = (
    <>
      <SelectButton
        testID="section-time-range"
        size="compact"
        style={styles.timeRange}
        accessibilityLabel={t('settings.dateRange')}
        options={SECTION_TIME_RANGES.map((r) => ({
          value: r.id,
          label: t(PERIOD_LABEL_KEYS.long[r.id]),
        }))}
        value={sectionTimeRange}
        onChange={(id) => {
          markFlow(FLOW_EXPAND);
          onTimeRangeChange(id);
        }}
      />
      <InfoButton
        testID={`${subject}-time-method`}
        title={t('sections.performanceOverTime')}
        message={adjustedKey ? `${methodLine}\n\n${t(adjustedKey)}` : methodLine}
      />
    </>
  );

  const notice =
    streams?.status === 'partial' ? (
      <SectionStreamsNotice outstanding={streams.outstanding} onRetry={streams.onRetry} />
    ) : null;

  return (
    <View style={styles.chartSection}>
      {hasEfforts ? null : (
        <PerformanceControlsRow
          sport={sportMenu}
          view={
            <PerformanceViewTabs
              available={availablePlots({ histogram: false, curves: false })}
              value="scatter"
              onChange={keepView}
            />
          }
          range={rangeMenu}
        />
      )}
      {hasEfforts ? null : notice}
      {hasEfforts ? (
        <PerformanceChartPanel
          sportMenu={sportMenu}
          rangeMenu={rangeMenu}
          belowControls={notice}
          chartData={chartData}
          trendCurves={trendCurves}
          histograms={histograms}
          gradeAdjusted={gradeAdjusted}
          gradeAdjustedWithheld={gradeAdjustedWithheld}
          scatterFocus={scatterFocus}
          recordProgression={recordProgression}
          progress={progress}
          curves={curves}
          onDeltaLineChange={onDeltaLineChange}
          onShownDirectionChange={onShownDirectionChange}
          onScrubDistanceChange={onScrubDistanceChange}
          activityType={toActivityType(sportType)}
          isDark={isDark}
          useTimeAxis={isRoute}
          bestForwardRecord={bestForwardRecord}
          bestReverseRecord={bestReverseRecord}
          bestForwardIsRecord={bestForwardIsRecord}
          bestReverseIsRecord={bestReverseIsRecord}
          recordsSettled={recordsSettled}
          forwardStats={forwardStats}
          reverseStats={reverseStats}
          onActivitySelect={onActivitySelect}
          onExcludeActivity={onExcludeActivity}
          onIncludeActivity={onIncludeActivity}
          onOpenLaps={onOpenLaps}
          onSetAsReference={onSetAsReference}
          referenceActivityId={referenceActivityId}
          referenceChosen={referenceChosen}
          showExcluded={showExcluded}
          excludedCount={excludedCount}
          onToggleShowExcluded={onToggleShowExcluded}
          highlightedActivityId={highlightedActivityId}
          showAttempt={showAttempt}
          onShowAttemptDone={onShowAttemptDone}
        />
      ) : streams?.status === 'loading' ? (
        <View testID="section-performance-pending" style={styles.inset}>
          <Shimmer
            testID="section-performance-pending-shimmer"
            height={PERFORMANCE_PLACEHOLDER_HEIGHT}
          />
        </View>
      ) : streams?.status === 'failed' ? (
        <ErrorState
          variant="inline"
          testID="section-performance-stream-failure"
          error={streams.error}
          onRetry={streams.onRetry}
        />
      ) : streams?.status === 'partial' ? null : (
        <View testID="section-performance-empty" style={styles.inset}>
          {/* Every attempt excluded leaves no chart to carry the eye, so it stays here. */}
          {excludedCount > 0 && onToggleShowExcluded ? (
            <ExcludedAttemptsLink
              count={excludedCount}
              shown={!!showExcluded}
              onToggle={onToggleShowExcluded}
            />
          ) : null}
          <EmptyState variant="chart" title={t('sections.noActivitiesFound')} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chartSection: {},
  sport: {
    flexShrink: 1,
  },
  timeRange: {
    flexShrink: 0,
  },
  inset: {
    paddingHorizontal: spacing.md,
  },
});
