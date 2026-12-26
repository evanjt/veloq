import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card, Stack, StatTile } from '@/shared/ui';
import { FTPTrendChart, DecouplingChart } from '@/features/stats';
import { type DecouplingSource } from '@/features/activity';
import { useTheme } from '@/shared/app';
import { type PrimarySport } from '@/features/fitness/stores';
import { epochDayKeyUtc } from '@/shared/format/format';
import { paceUnitLabel, swimPaceUnitLabel } from '@/shared/format/paceUnits';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { chartHeight, opacity, spacing, themePalette } from '@/theme';
import type { FtpSeriesPoint, FtpTrendView } from '../../lib/ftpTrendView';
import {
  FfiThresholdPaceSource,
  type FfiPaceSeriesPoint,
  type RangeCoverage,
  type ThresholdPace,
} from 'veloqrs';
import { ABSENT } from '@/shared/format/absent';
import { ChartCardSlotProvider, OfferedAction, useOfferedSlot } from '@/shared/ui/chartCardSlot';

const NO_SERIES: readonly FfiPaceSeriesPoint[] = [];

interface FitnessThresholdSectionsProps {
  sportMode: PrimarySport;
  // eFTP trend (cycling)
  eftpTrend: FtpTrendView | undefined;
  /** Whether the wellness the eFTP trend is read from was downloaded. */
  eftpCoverage: RangeCoverage;
  // Running thresholds
  /** The running threshold pace the engine chose, with its text. */
  thresholdPace: ThresholdPace | undefined;
  /** The stored critical speeds of the sport in view inside the range, oldest first. */
  thresholdSeries?: readonly FfiPaceSeriesPoint[] | undefined;
  runLthr: number | undefined;
  /** The day pinned on the screen, which the eFTP trend reads and sets as the fitness charts do. */
  selectedDate?: string | null | undefined;
  onDateSelect?: ((date: string | null) => void) | undefined;
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
}

/**
 * The Performance page's one Threshold over time card: the eFTP for cycling, the critical speed or
 * set pace for running and swimming, with the threshold pace and heart rate as two fixed cells.
 */
export const FitnessThresholdSections = React.memo(function FitnessThresholdSections({
  sportMode,
  eftpTrend,
  eftpCoverage,
  thresholdPace,
  thresholdSeries = NO_SERIES,
  runLthr,
  selectedDate,
  onDateSelect,
  onInteractionChange,
}: FitnessThresholdSectionsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  // A headline number is text, so it takes the primary ink rather than a sport colour.
  const valueInk = themePalette(isDark).textPrimary;
  // The card's one chart offers Show data to the card's header.
  const slot = useOfferedSlot();

  const isPace = sportMode === 'Running' || sportMode === 'Swimming';
  const paceSeries = useMemo<FtpSeriesPoint[]>(
    () =>
      thresholdSeries.map((point) => ({
        date: epochDayKeyUtc(Number(point.date)),
        eftp: point.speed,
      })),
    [thresholdSeries]
  );
  const swim = sportMode === 'Swimming';
  const paceUnit = swim ? swimPaceUnitLabel(isMetric) : paceUnitLabel(isMetric);
  // The figure is named for its source: a set pace is the athlete's word, a stored one a measurement.
  const paceLabel =
    thresholdPace?.source === FfiThresholdPaceSource.Set
      ? t('statsScreen.thresholdPace')
      : t(swim ? 'statsScreen.criticalSwimSpeed' : 'statsScreen.criticalSpeed');

  return (
    <View style={styles.frame}>
      <Card
        variant="flat"
        testID={sportMode === 'Cycling' ? 'fitness-section-trends' : 'fitness-section-threshold'}
        title={t('statsScreen.thresholdOverTime')}
        titleAccessory={<OfferedAction action={slot.action} />}
      >
        {isPace ? (
          // Two fixed cells, so a missing figure leaves its place and the chart does not move.
          <Stack row justify="center">
            <View style={styles.thresholdItem}>
              <StatTile
                testID="fitness-threshold-pace"
                align="center"
                label={paceLabel}
                value={
                  thresholdPace
                    ? `${isMetric ? thresholdPace.metricText : thresholdPace.imperialText}${paceUnit}`
                    : ABSENT
                }
                valueColor={valueInk}
              />
            </View>
            <View style={styles.thresholdDivider} />
            <View style={styles.thresholdItem}>
              <StatTile
                testID="fitness-threshold-hr"
                align="center"
                label={t('statsScreen.lthr')}
                value={sportMode === 'Running' && runLthr ? runLthr : ABSENT}
                unit={sportMode === 'Running' && runLthr ? t('units.bpm') : undefined}
                valueColor={valueInk}
              />
            </View>
          </Stack>
        ) : null}
        <ChartCardSlotProvider value={slot.slot}>
          <FTPTrendChart
            measure={sportMode === 'Cycling' ? 'power' : swim ? 'swim' : 'run'}
            label={isPace ? paceLabel : undefined}
            data={isPace ? paceSeries : eftpTrend?.series}
            change={eftpTrend?.change}
            glyph={eftpTrend?.glyph}
            lookbackDays={eftpTrend?.lookbackDays}
            height={chartHeight.detail}
            coverage={eftpCoverage}
            selectedDate={selectedDate}
            onDateSelect={onDateSelect}
            onInteractionChange={onInteractionChange}
          />
        </ChartCardSlotProvider>
      </Card>
    </View>
  );
});

interface FitnessDecouplingSectionProps {
  sportMode: PrimarySport;
  periodCoverage: RangeCoverage;
  /** The stored value of the ride it names. */
  decouplingSource: DecouplingSource | null;
}

/** The Performance page's decoupling card, drawn for cycling only. */
export const FitnessDecouplingSection = React.memo(function FitnessDecouplingSection({
  sportMode,
  periodCoverage,
  decouplingSource,
}: FitnessDecouplingSectionProps) {
  const { t } = useTranslation();

  return (
    <>
      {/* Efficiency Section - Decoupling (Cycling only) */}
      {sportMode === 'Cycling' && (
        <View style={styles.frame}>
          <Card
            variant="flat"
            testID="fitness-section-efficiency"
            title={t('stats.aerobicDecoupling')}
          >
            <DecouplingChart source={decouplingSource} coverage={periodCoverage} />
          </Card>
        </View>
      )}
    </>
  );
});

const styles = StyleSheet.create({
  frame: {
    marginBottom: spacing.sm,
  },
  thresholdItem: {
    flex: 1,
  },
  thresholdDivider: {
    width: 1,
    height: 40,
    backgroundColor: opacity.overlay.medium,
    marginHorizontal: spacing.md,
  },
});
