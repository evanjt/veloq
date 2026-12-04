import React, { useMemo, useCallback, useState, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { type Palette, spacing, themedStyles, typography } from '@/theme';
import { CurveChart, useChartColors } from '@/shared/charts';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { CurveEmptyState } from './CurveEmptyState';
import { ChartReadout, ErrorState, Row, Switch } from '@/shared/ui';
import { CurveLoadingPlaceholder } from './CurveLoadingPlaceholder';
import {
  CURVE_PLOT_HEIGHT,
  paceAxisUnit,
  paceChartSeries,
  paceCoordinate,
  paceCurveAxisLabels,
  curvePaceText,
} from '../lib/curveChartSeries';
import type { FfiPaceText } from 'veloqrs';
import { usePaceCurve } from '../hooks/usePaceCurve';
import {
  formatDistance,
  formatMinSec,
  paceSecondsForUnit,
  paceUnitLabel,
  formatDuration,
} from '@/shared/format/format';
import { navigateTo } from '@/shared/app/navigation';
import { formatDecimal } from '@/shared/format';
import { NameText } from '@/shared/ui/NameText';

interface PaceCurveChartProps {
  sport?: string;
  days?: number;
  /** The plot's own height; the toggle, values row and footer take their own rows. */
  plotHeight?: number;
}

interface ChartPoint {
  x: number; // log10(distance) for chart positioning
  y: number; // pace in seconds/km
  distance: number; // actual distance in meters
  time: number; // time in seconds to cover this distance
  paceSecsPerKm: number;
  /** The engine's text for this point's pace. */
  paceText: FfiPaceText | undefined;
  activityId?: string | undefined; // Activity that achieved this best effort
}

/** A scrubbed point, with the plotted curve it was taken from. */
interface HeldPoint {
  point: ChartPoint;
  of: readonly ChartPoint[];
}

export function PaceCurveChart({
  sport = 'Run',
  days = 42,
  plotHeight = CURVE_PLOT_HEIGHT,
}: PaceCurveChartProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const styles = themedStyles(makeStyles, isDark);
  const chartColors = useChartColors();
  const isMetric = useMetricSystem();
  const isRunning = sport === 'Run';
  const formatPaceAxis = useCallback(
    (secsPerKm: number) => formatMinSec(paceSecondsForUnit(secsPerKm, 'run', isMetric)),
    [isMetric]
  );
  // GAP toggle state (only for running)
  const [showGap, setShowGap] = useState(false);

  const {
    data: curve,
    isLoading,
    isPlaceholderData,
    error,
    coverage,
    bodyStatus,
    retryBody,
    refetch,
  } = usePaceCurve({
    sport,
    days,
    gap: isRunning && showGap,
  });

  const reading = useMemo(
    () => ({
      title: t('stats.paceCurve'),
      xHeader: t('charts.column.distance'),
      unit: paceUnitLabel(isMetric),
      formatX: (x: number) => formatDistance(10 ** x, isMetric),
      formatValue: (secsPerKm: number) =>
        `${formatMinSec(paceSecondsForUnit(secsPerKm, 'run', isMetric))}${paceUnitLabel(isMetric)}`,
      lowerIsBetter: true,
      shape: 'curve' as const,
      notes: [
        curve?.dPrime ? `D' ${formatDecimal(curve.dPrime, 0)} ${t('units.metres')}` : null,
        curve?.r2 ? `R² ${formatDecimal(curve.r2, 4)}` : null,
      ].filter((note): note is string => note !== null),
    }),
    [t, isMetric, curve]
  );

  const [tooltipData, setTooltipData] = useState<HeldPoint | null>(null);
  const [persistedTooltip, setPersistedTooltip] = useState<HeldPoint | null>(null);

  const lastPointRef = useRef<HeldPoint | null>(null);

  // Process curve data - use distances directly from API
  const { chartData, criticalSpeedPace, yDomain, xDomain } = useMemo(() => {
    if (!curve?.distances || !curve?.times || curve.distances.length === 0) {
      return {
        chartData: [],
        criticalSpeedPace: null,
        yDomain: [240, 480] as [number, number],
        xDomain: [Math.log10(400), Math.log10(21000)] as [number, number],
      };
    }

    const series = paceChartSeries(curve, (speed) => paceCoordinate(speed, 1000));
    if (!series) {
      return {
        chartData: [],
        criticalSpeedPace: null,
        yDomain: [240, 480] as [number, number],
        xDomain: [Math.log10(400), Math.log10(21000)] as [number, number],
      };
    }

    const points: ChartPoint[] = series.points.map(
      ({ distance, time, pace, paceText, activityId }) => ({
        x: Math.log10(distance),
        y: pace,
        distance,
        time,
        paceSecsPerKm: pace,
        paceText,
        activityId,
      })
    );

    // Critical speed in seconds/km
    const csSecsPerKm = curve.criticalSpeed ? paceCoordinate(curve.criticalSpeed, 1000) : null;

    return {
      chartData: points,
      criticalSpeedPace: csSecsPerKm,
      yDomain: series.yDomain,
      xDomain: series.xDomain,
    };
  }, [curve]);

  const handleSelect = useCallback(
    (point: ChartPoint) => {
      const held = { point, of: chartData };
      lastPointRef.current = held;
      setTooltipData(held);
    },
    [chartData]
  );

  // The last scrubbed point stays on screen after release, so the reader can
  // let go and still see what they landed on.
  const handleInteractionChange = useCallback((active: boolean) => {
    if (active) {
      setPersistedTooltip(null);
      return;
    }
    if (lastPointRef.current) setPersistedTooltip(lastPointRef.current);
    setTooltipData(null);
  }, []);

  const referenceLine = useMemo(
    () =>
      criticalSpeedPace
        ? {
            value: criticalSpeedPace,
            label: `${t('metrics.cs')} ${curvePaceText(curve?.criticalPace, isMetric)}${paceUnitLabel(isMetric)}`,
            testID: 'pace-curve-cs-label',
          }
        : null,
    [criticalSpeedPace, curve?.criticalPace, isMetric, t]
  );

  // A point scrubbed on another curve, before GAP or the range changed, names
  // a figure no longer drawn, so the header falls back to this curve's longest
  // effort instead.
  const heldOnThisCurve = (held: HeldPoint | null) => (held?.of === chartData ? held.point : null);
  const displayData =
    heldOnThisCurve(tooltipData) ??
    heldOnThisCurve(persistedTooltip) ??
    chartData[chartData.length - 1];

  // The curve read names every activity its points came from.
  const selectedActivity = displayData?.activityId
    ? curve.activities?.[displayData.activityId]
    : undefined;

  // Navigate to activity when tapped
  const handleActivityTap = useCallback(() => {
    if (displayData?.activityId) {
      navigateTo(`/activity/${displayData.activityId}`);
    }
  }, [displayData]);

  const awaitingBody = bodyStatus === 'waiting' && chartData.length === 0;

  if (isLoading || awaitingBody) {
    return (
      <View style={styles.container}>
        <CurveLoadingPlaceholder plotHeight={plotHeight} />
      </View>
    );
  }

  if (error) {
    return (
      <View style={[styles.container, { minHeight: plotHeight }]}>
        <ErrorState
          variant="inline"
          error={error}
          onRetry={() => void refetch()}
          testID="pace-curve-failed"
        />
      </View>
    );
  }

  if (chartData.length === 0) {
    return (
      <View style={styles.container}>
        <CurveEmptyState
          coverage={coverage}
          bodyStatus={bodyStatus}
          onRetry={retryBody}
          testIDPrefix="pace-curve"
          emptyTitle={t('stats.noPaceData')}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* The GAP toggle, which only running has; the section names the curve. */}
      {isRunning ? (
        <View style={styles.gapToggle}>
          <Text maxFontSizeMultiplier={DENSE_TEXT_SCALE} style={styles.gapLabel}>
            {t('stats.gap')}
          </Text>
          <Switch
            value={showGap}
            onValueChange={setShowGap}
            accessibilityLabel={t('stats.gradeAdjustedPace')}
          />
        </View>
      ) : null}

      {/* The scrubbed point, or the resting effort. */}
      <ChartReadout
        testID="pace-curve-readout"
        align="spread"
        items={[
          {
            key: 'distance',
            label: t('activity.distance'),
            value: formatDistance(displayData.distance, isMetric),
            testID: 'pace-curve-distance',
          },
          {
            key: 'time',
            label: t('stats.time'),
            value: formatDuration(displayData.time),
            testID: 'pace-curve-time',
          },
          {
            key: 'pace',
            label: t('metrics.pace'),
            // The pace keeps its suffix joined, as every pace in the app prints.
            value: `${curvePaceText(displayData.paceText, isMetric)}${paceUnitLabel(isMetric)}`,
            testID: 'pace-curve-pace',
          },
        ]}
      />

      {/* The activity that set the effort the header shows. */}
      {selectedActivity ? (
        <Row
          inset="none"
          behaviour="navigate"
          accessibilityLabel={selectedActivity.name}
          onPress={handleActivityTap}
        >
          <NameText style={styles.activityLabel}>{selectedActivity.name}</NameText>
        </Row>
      ) : null}

      {curve?.source === 'veloq' ? (
        <Text testID="pace-curve-source" style={styles.sourceNote}>
          {t('stats.curveWorkedOutOnPhone')}
        </Text>
      ) : null}

      <CurveChart
        data={chartData}
        xDomain={xDomain}
        yDomain={yDomain}
        color={chartColors.paceCurve}
        referenceLine={referenceLine}
        xLabels={paceCurveAxisLabels(isMetric)}
        formatY={formatPaceAxis}
        yAxisUnit={paceAxisUnit(paceUnitLabel(isMetric))}
        plotHeight={plotHeight}
        testID="pace-curve-plot"
        reading={reading}
        crosshairMode="finger"
        describePoint={(p) =>
          [
            formatDistance(p.distance, isMetric),
            formatDuration(p.time),
            `${curvePaceText(p.paceText, isMetric)}${paceUnitLabel(isMetric)}`,
          ].join(', ')
        }
        onSelect={handleSelect}
        onInteractionChange={handleInteractionChange}
        held={isPlaceholderData}
      />
    </View>
  );
}

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    container: {},
    gapToggle: {
      flexDirection: 'row',
      alignSelf: 'flex-end',
      alignItems: 'center',
      gap: spacing.xsPlus,
      marginBottom: spacing.sm,
    },
    gapLabel: {
      ...typography.caption,
      color: palette.textSecondary,
    },
    sourceNote: {
      ...typography.caption,
      color: palette.textSecondary,
      marginBottom: spacing.xs,
    },

    activityLabel: {
      ...typography.captionBold,
      color: palette.textPrimary,
    },
  });
