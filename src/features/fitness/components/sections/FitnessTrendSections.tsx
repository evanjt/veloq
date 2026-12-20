import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Button } from '@/shared/ui/Button';
import { useTranslation } from 'react-i18next';
import { Card, Stack, StatTile } from '@/shared/ui';
import { ZoneDistributionChart, FTPTrendChart, DecouplingChart } from '@/features/stats';
import { type DecouplingSource } from '@/features/activity';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { type PrimarySport } from '@/features/fitness/stores';
import { paceUnitLabel } from '@/shared/format/format';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { chartHeight, opacity, spacing, stroke, themePalette } from '@/theme';
import { type TimeRange } from '@/features/wellness';
import type { ZoneDistribution } from '@/types';
import type { FtpTrendView } from '../../lib/ftpTrendView';
import { FfiThresholdPaceSource, type RangeCoverage, type ThresholdPace } from 'veloqrs';
import { ABSENT } from '@/shared/format/absent';
import { ChartCardSlotProvider, OfferedAction, useOfferedSlot } from '@/shared/ui/chartCardSlot';

interface FitnessTrendSectionsProps {
  sportMode: PrimarySport;
  timeRange: TimeRange;
  powerZones: ZoneDistribution[] | undefined;
  hrZones: ZoneDistribution[] | undefined;
  /**
   * Whether the period the zone charts are captioned with was downloaded. The
   * decoupling ride is picked from the activities of the same period.
   */
  periodCoverage: RangeCoverage;
  // eFTP trend (cycling)
  eftpTrend: FtpTrendView | undefined;
  /** Whether the wellness the eFTP trend is read from was downloaded. */
  eftpCoverage: RangeCoverage;
  // Running thresholds
  /** The running threshold pace the engine chose, with its text. */
  thresholdPace: ThresholdPace | undefined;
  runLthr: number | undefined;
  // Decoupling (cycling), the stored value of the ride it names
  decouplingSource: DecouplingSource | null;
  /** The day pinned on the screen, which the eFTP trend reads and sets as the fitness charts do. */
  selectedDate?: string | null | undefined;
  onDateSelect?: ((date: string | null) => void) | undefined;
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
}

/**
 * The Trends page's sections, each an open card titled in the card title role.
 * Each figure is printed once, by the chart or tile in its body.
 */
export const FitnessTrendSections = React.memo(function FitnessTrendSections({
  sportMode,
  timeRange,
  powerZones,
  hrZones,
  periodCoverage,
  eftpTrend,
  eftpCoverage,
  thresholdPace,
  runLthr,
  decouplingSource,
  selectedDate,
  onDateSelect,
  onInteractionChange,
}: FitnessTrendSectionsProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  // A headline number is text, so it takes the primary ink rather than a sport colour.
  const valueInk = themePalette(isDark).textPrimary;
  // The eFTP card's one chart offers Show data to the card's header.
  const eftpSlot = useOfferedSlot();

  return (
    <>
      {/* Training Zones Section */}
      <View style={styles.frame}>
        <Card variant="flat" testID="fitness-section-zones" title={t('statsScreen.trainingZones')}>
          {sportMode === 'Cycling' && (
            <View style={styles.zoneSection}>
              <ZoneDistributionChart
                testID="fitness-zones-power"
                data={powerZones}
                type="power"
                periodLabel={t(PERIOD_LABEL_KEYS.short[timeRange] as never)}
                coverage={periodCoverage}
              />
            </View>
          )}
          <View style={sportMode === 'Cycling' ? styles.zoneSectionDivided : undefined}>
            <ZoneDistributionChart
              testID="fitness-zones-hr"
              data={hrZones}
              type="hr"
              periodLabel={t(PERIOD_LABEL_KEYS.short[timeRange] as never)}
              coverage={periodCoverage}
            />
          </View>
        </Card>
      </View>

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
  zoneSection: {
    marginBottom: spacing.md,
  },
  zoneSectionDivided: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: stroke.hairline,
    borderTopColor: opacity.overlay.medium,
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
