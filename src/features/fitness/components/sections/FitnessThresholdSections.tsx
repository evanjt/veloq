import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Button } from '@/shared/ui/Button';
import { useTranslation } from 'react-i18next';
import { Card, Stack, StatTile } from '@/shared/ui';
import { FTPTrendChart, DecouplingChart } from '@/features/stats';
import { type DecouplingSource } from '@/features/activity';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { type PrimarySport } from '@/features/fitness/stores';
import { paceUnitLabel } from '@/shared/format/format';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { chartHeight, opacity, spacing, themePalette } from '@/theme';
import type { FtpTrendView } from '../../lib/ftpTrendView';
import { FfiThresholdPaceSource, type RangeCoverage, type ThresholdPace } from 'veloqrs';
import { ABSENT } from '@/shared/format/absent';
import { ChartCardSlotProvider, OfferedAction, useOfferedSlot } from '@/shared/ui/chartCardSlot';

interface FitnessThresholdSectionsProps {
  sportMode: PrimarySport;
  // eFTP trend (cycling)
  eftpTrend: FtpTrendView | undefined;
  /** Whether the wellness the eFTP trend is read from was downloaded. */
  eftpCoverage: RangeCoverage;
  // Running thresholds
  /** The running threshold pace the engine chose, with its text. */
  thresholdPace: ThresholdPace | undefined;
  runLthr: number | undefined;
  /** The day pinned on the screen, which the eFTP trend reads and sets as the fitness charts do. */
  selectedDate?: string | null | undefined;
  onDateSelect?: ((date: string | null) => void) | undefined;
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
}

/**
 * The Performance page's thresholds card: the eFTP trend for cycling, the threshold pace and
 * heart rate for running. Each figure is printed once, by the chart or tile in its body.
 */
export const FitnessThresholdSections = React.memo(function FitnessThresholdSections({
  sportMode,
  eftpTrend,
  eftpCoverage,
  thresholdPace,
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
  // The eFTP card's one chart offers Show data to the card's header.
  const eftpSlot = useOfferedSlot();

  return (
    <>
      {/* Trends Section - eFTP (Cycling only) */}
      {sportMode === 'Cycling' && (
        <View style={styles.frame}>
          <Card
            variant="flat"
            testID="fitness-section-trends"
            title={t('statsScreen.eFTPTrend')}
            titleAccessory={<OfferedAction action={eftpSlot.action} />}
          >
            <ChartCardSlotProvider value={eftpSlot.slot}>
              <FTPTrendChart
                data={eftpTrend?.series}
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
      )}

      {/* Running Threshold Stats */}
      {sportMode === 'Running' && (
        <View style={styles.frame}>
          <Card
            variant="flat"
            testID="fitness-section-threshold"
            title={t('statsScreen.threshold')}
          >
            {!thresholdPace && !runLthr ? (
              <Button
                testID="fitness-threshold-empty"
                variant="ghost"
                label={t('statsScreen.thresholdInputsMissing')}
                onPress={() => navigateTo('/athlete-thresholds')}
              />
            ) : (
              <Stack row justify="center">
                <View style={styles.thresholdItem}>
                  <StatTile
                    testID="fitness-threshold-pace"
                    align="center"
                    label={
                      thresholdPace?.source === FfiThresholdPaceSource.Set
                        ? t('statsScreen.thresholdPace')
                        : t('statsScreen.criticalSpeed')
                    }
                    value={
                      thresholdPace
                        ? `${isMetric ? thresholdPace.metricText : thresholdPace.imperialText}${paceUnitLabel(isMetric)}`
                        : ABSENT
                    }
                    valueColor={valueInk}
                  />
                </View>
                {runLthr ? (
                  <>
                    <View style={styles.thresholdDivider} />
                    <View style={styles.thresholdItem}>
                      <StatTile
                        testID="fitness-threshold-hr"
                        align="center"
                        label={t('statsScreen.lthr')}
                        value={runLthr}
                        unit={t('units.bpm')}
                        valueColor={valueInk}
                      />
                    </View>
                  </>
                ) : null}
              </Stack>
            )}
          </Card>
        </View>
      )}
    </>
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
