import React, { useMemo, useCallback, useState, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { type Palette, spacing, themedStyles, typography } from '@/theme';
import { CurveChart, useChartColors, type PlacedLabel } from '@/shared/charts';
import { CurveStates, curveStateOf } from './CurveStates';
import { ChartReadout, Row, SwitchRow, textStyle } from '@/shared/ui';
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
import { phoneWorkedNote } from '../lib/curveRecords';
import {
  formatDistance,
  formatMinSec,
  paceSecondsForUnit,
  paceUnitLabel,
  formatDuration,
  swimPaceUnitLabel,
} from '@/shared/format/format';
import { navigateTo } from '@/shared/app/navigation';
import { formatDecimal } from '@/shared/format';
import { NameText } from '@/shared/ui/NameText';

interface PaceCurveChartProps {
  /** `Run` draws the run curve with its grade adjusted switch; `Swim` draws the swim curve. */
  sport?: 'Run' | 'Swim';
  days?: number;
  /** The plot's own height; the toggle, values row and footer take their own rows. */
  plotHeight?: number;
}

// Pool distances, which stay in metres in every unit setting.
const SWIM_X_LABELS: PlacedLabel[] = [
  { label: '100m', value: Math.log10(100) },
  { label: '200m', value: Math.log10(200) },
  { label: '400m', value: Math.log10(400) },
  { label: '800m', value: Math.log10(800) },
  { label: '1.5K', value: Math.log10(1500) },
];

/** What differs between the sports: the pace's distance, its empty-curve fallback and its names. */
const SPORTS = {
  Run: {
    perMetres: 1000,
    testIDPrefix: 'pace-curve',
    yFallback: [240, 480] as [number, number],
    xFallback: [Math.log10(400), Math.log10(21000)] as [number, number],
    unitSystem: 'run' as const,
  },
  Swim: {
    perMetres: 100,
    testIDPrefix: 'swim-pace-curve',
    yFallback: [90, 180] as [number, number],
    xFallback: [Math.log10(100), Math.log10(1500)] as [number, number],
    unitSystem: 'swim' as const,
  },
};

interface ChartPoint {
  x: number; // log10(distance) for chart positioning
  y: number; // pace in seconds/km
  distance: number; // actual distance in meters
  time: number; // time in seconds to cover this distance
  paceSecsPerUnit: number;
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
  const { perMetres, testIDPrefix, yFallback, xFallback, unitSystem } = SPORTS[sport];
  const unitLabel = isRunning ? paceUnitLabel(isMetric) : swimPaceUnitLabel(isMetric);
  // Pool distances print in metres whatever the unit setting.
  const distanceInMetric = isRunning ? isMetric : true;
  const formatPaceAxis = useCallback(
    (secsPerUnit: number) => formatMinSec(paceSecondsForUnit(secsPerUnit, unitSystem, isMetric)),
    [isMetric, unitSystem]
  );
  // GAP toggle state (only for running)
  const [showGap, setShowGap] = useState(false);

  const {
    data: curve,
    isPlaceholderData,
    ...query
  } = usePaceCurve({
    sport,
    days,
    gap: isRunning && showGap,
  });
  const phoneNote = phoneWorkedNote(curve);

  const reading = useMemo(
    () => ({
      title: isRunning ? t('stats.paceCurve') : t('stats.swimPaceCurve'),
      xHeader: t('charts.column.distance'),
      unit: unitLabel,
      formatX: (x: number) => formatDistance(10 ** x, distanceInMetric),
      formatValue: (secsPerUnit: number) => `${formatPaceAxis(secsPerUnit)}${unitLabel}`,
      lowerIsBetter: true,
      shape: 'curve' as const,
      notes: [
        curve?.dPrime ? `D' ${formatDecimal(curve.dPrime, 0)} ${t('units.metres')}` : null,
        curve?.r2 ? `R² ${formatDecimal(curve.r2, 4)}` : null,
      ].filter((note): note is string => note !== null),
    }),
    [t, isRunning, unitLabel, distanceInMetric, formatPaceAxis, curve]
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
        yDomain: yFallback,
        xDomain: xFallback,
      };
    }

    const series = paceChartSeries(curve, (speed) => paceCoordinate(speed, perMetres));
    if (!series) {
      return {
        chartData: [],
        criticalSpeedPace: null,
        yDomain: yFallback,
        xDomain: xFallback,
      };
    }

    const points: ChartPoint[] = series.points.map(
      ({ distance, time, pace, paceText, activityId }) => ({
        x: Math.log10(distance),
        y: pace,
        distance,
        time,
        paceSecsPerUnit: pace,
        paceText,
        activityId,
      })
    );

    // Critical speed in seconds/km
    const csSecsPerKm = curve.criticalSpeed ? paceCoordinate(curve.criticalSpeed, perMetres) : null;

    return {
      chartData: points,
      criticalSpeedPace: csSecsPerKm,
      yDomain: series.yDomain,
      xDomain: series.xDomain,
    };
  }, [curve, perMetres, yFallback, xFallback]);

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
            label: `${isRunning ? t('statsScreen.criticalSpeed') : t('statsScreen.criticalSwimSpeed')} ${curvePaceText(curve?.criticalPace, isMetric)}${unitLabel}`,
            testID: `${testIDPrefix}-${isRunning ? 'cs' : 'css'}-label`,
          }
        : null,
    [criticalSpeedPace, curve?.criticalPace, isMetric, isRunning, unitLabel, testIDPrefix, t]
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

  const curveState = curveStateOf(query, chartData.length > 0);
  if (curveState) {
    return (
      <CurveStates
        state={curveState}
        query={query}
        plotHeight={plotHeight}
        testIDPrefix={testIDPrefix}
        emptyTitle={isRunning ? t('stats.noPaceData') : t('stats.noSwimPaceData')}
      />
    );
  }

  return (
    <View style={styles.container}>
      {/* The GAP toggle, which only running has; the section names the curve. */}
      {isRunning ? (
        <SwitchRow
          testID="pace-curve-gap-toggle"
          inset="none"
          title={t('stats.gradeAdjustedPace')}
          value={showGap}
          onValueChange={setShowGap}
        />
      ) : null}

      {/* The scrubbed point, or the resting effort. */}
      <ChartReadout
        testID={`${testIDPrefix}-readout`}
        align="spread"
        items={[
          {
            key: 'distance',
            label: t('activity.distance'),
            value: formatDistance(displayData.distance, distanceInMetric),
            testID: `${testIDPrefix}-distance`,
          },
          {
            key: 'time',
            label: t('stats.time'),
            value: formatDuration(displayData.time),
            testID: `${testIDPrefix}-time`,
          },
          {
            key: 'pace',
            label: t('metrics.pace'),
            // The pace keeps its suffix joined, as every pace in the app prints.
            value: `${curvePaceText(displayData.paceText, isMetric)}${unitLabel}`,
            testID: `${testIDPrefix}-pace`,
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
          <NameText style={textStyle('captionBold', 'primary', isDark)}>
            {selectedActivity.name}
          </NameText>
        </Row>
      ) : null}

      {phoneNote ? (
        <Text testID={`${testIDPrefix}-source`} style={styles.sourceNote}>
          {t(
            phoneNote === 'whole' ? 'stats.curveWorkedOutOnPhone' : 'stats.curveSomePointsOnPhone'
          )}
        </Text>
      ) : null}

      <CurveChart
        data={chartData}
        xDomain={xDomain}
        yDomain={yDomain}
        color={isRunning ? chartColors.paceCurve : chartColors.swimCurve}
        referenceLine={referenceLine}
        xLabels={isRunning ? paceCurveAxisLabels(isMetric) : SWIM_X_LABELS}
        formatY={formatPaceAxis}
        yAxisUnit={paceAxisUnit(unitLabel)}
        plotHeight={plotHeight}
        testID={`${testIDPrefix}-plot`}
        reading={reading}
        crosshairMode="finger"
        describePoint={(p) =>
          [
            formatDistance(p.distance, distanceInMetric),
            formatDuration(p.time),
            `${curvePaceText(p.paceText, isMetric)}${unitLabel}`,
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
    sourceNote: {
      ...typography.caption,
      color: palette.textSecondary,
      marginBottom: spacing.xs,
    },
  });
