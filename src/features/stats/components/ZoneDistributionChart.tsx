import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '@/shared/app';
import { Text } from 'react-native-paper';
import { Txt } from '@/shared/ui/Txt';
import { Divider } from '@/shared/ui/Divider';
import { Stack } from '@/shared/ui/Stack';
import { RangeCoverage } from 'veloqrs';
import { useTranslation } from 'react-i18next';
import { colors, darkColors, typography, spacing } from '@/theme';
import { ZoneHistogram, type ZoneBand } from '@/shared/charts';

import type { ZoneDistribution } from '@/types';
import { formatDurationHuman } from '@/shared/format/format';
import { CardHeader } from '@/shared/ui/CardHeader';
import { ChartCardSlotProvider, OfferedAction, useOfferedSlot } from '@/shared/ui/chartCardSlot';
import { EmptyState } from '@/shared/ui/EmptyState';
import { RangePartlyDownloadedNote } from './RangePartlyDownloadedNote';

interface ZoneDistributionChartProps {
  /** Zone distribution data */
  data?: ZoneDistribution[] | undefined;
  /** Type of zones to display */
  type?: 'power' | 'hr' | undefined;
  /** Title override */
  title?: string | undefined;
  /** Time period label */
  periodLabel?: string | undefined;
  /**
   * The census answer for the period the caption names. `NotFetched` turns the
   * empty state into "not downloaded", and under bars adds a line saying part
   * of the period is missing. Absent, the card claims nothing either way.
   */
  coverage?: RangeCoverage | undefined;
  /** Names the chart's header, which carries the test id `${testID}-header`. */
  testID?: string | undefined;
}

export const ZoneDistributionChart = React.memo(function ZoneDistributionChart({
  data,
  type = 'power',
  title,
  periodLabel,
  coverage,
  testID,
}: ZoneDistributionChartProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  const displayTitle =
    title || (type === 'power' ? t('stats.powerZones') : t('stats.heartRateZones'));
  const displayPeriodLabel = periodLabel || t('stats.last30Days');

  // All hooks must be called before any conditional returns
  const bands = useMemo<ZoneBand[]>(
    () =>
      (data ?? []).map((zone) => ({
        key: zone.zone,
        label: `Z${zone.zone}`,
        zone: zone.zone,
        seconds: zone.seconds,
        share: zone.share,
        primary: formatDurationHuman(zone.seconds),
        secondary: zone.name,
      })),
    [data]
  );

  // The header is drawn here, so its trailing edge offers Show data beside the period.
  const { slot, action } = useOfferedSlot();
  const notDownloaded = coverage === RangeCoverage.NotFetched;

  // Show empty state if no data
  if (!data || data.length === 0) {
    return (
      <View style={styles.container}>
        <CardHeader
          testID={testID ? `${testID}-header` : undefined}
          title={displayTitle}
          accessory={
            <Text style={[styles.subtitle, isDark && styles.textDark]}>{displayPeriodLabel}</Text>
          }
        />
        <EmptyState
          variant="chart"
          title={notDownloaded ? t('stats.rangeNotDownloaded') : t('stats.noZoneData')}
          description={
            notDownloaded
              ? undefined
              : type === 'power'
                ? t('stats.completeActivitiesPower')
                : t('stats.completeActivitiesHr')
          }
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Header */}
      <CardHeader
        testID={testID ? `${testID}-header` : undefined}
        title={displayTitle}
        accessory={
          <Stack row gap="sm" align="center">
            <Text style={[styles.subtitle, isDark && styles.textDark]}>{displayPeriodLabel}</Text>
            <OfferedAction action={action} />
          </Stack>
        }
      />

      <ChartCardSlotProvider value={slot}>
        <View style={styles.bars}>
          <ZoneHistogram title={displayTitle} period={displayPeriodLabel} bands={bands} />
        </View>
      </ChartCardSlotProvider>

      {/* Total time */}
      <Divider space="md" />
      <Stack row justify="between" align="center">
        <Txt role="caption" tone="secondary">
          {t('stats.totalTime')}
        </Txt>
        <Txt role="bodySmallBold">
          {formatDurationHuman(data.reduce((sum, d) => sum + d.seconds, 0))}
        </Txt>
      </Stack>

      {notDownloaded ? (
        <RangePartlyDownloadedNote testID="zone-distribution-partial" style={styles.partial} />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {},
  subtitle: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.xxs,
  },
  textDark: {
    color: darkColors.textSecondary,
  },
  bars: {
    marginBottom: spacing.sm,
  },
  partial: {
    marginTop: spacing.sm,
  },
});
