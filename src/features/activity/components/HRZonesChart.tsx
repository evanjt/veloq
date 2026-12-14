import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiMaxHrSource, type HrZoneBand } from 'veloqrs';
import { EmptyState } from '@/shared/ui';
import { formatHeartRateRange } from '@/shared/format/format';
import { navigateTo } from '@/shared/app/navigation';
import { ZoneTimeCard, type ZoneTimeNote } from './ZoneTimeCard';

interface HRZonesChartProps {
  /** The bands and time in each, resolved by the engine with the live classifier */
  hrZones?: HrZoneBand[] | undefined;
  /** The max HR from the detail screen read, the one the heart rate stat card divides by */
  maxHR?: number | undefined;
  /** Where `maxHR` came from, from the same read */
  maxHrSource?: FfiMaxHrSource | undefined;
  /** The seconds the engine totals across the bands */
  hrZoneSeconds?: number | undefined;
  /** Whether this chart opens the card, so its header keeps the close control's room */
  leadsCard?: boolean | undefined;
}

export function HRZonesChart({
  hrZones,
  maxHR,
  maxHrSource,
  hrZoneSeconds,
  leadsCard,
}: HRZonesChartProps) {
  const { t } = useTranslation();

  if (!hrZones || hrZones.length === 0) {
    return (
      <View style={styles.placeholder}>
        <EmptyState variant="inline" title={t('activity.noHeartRateData')} />
      </View>
    );
  }

  let headerLabel: string | undefined;
  let notes: ZoneTimeNote[] | undefined;
  if (maxHR !== undefined && maxHrSource === FfiMaxHrSource.ActivityZones) {
    headerLabel = t('activity.zoneMaxFromActivity', { value: maxHR });
  } else if (maxHR !== undefined && maxHrSource === FfiMaxHrSource.SportSettings) {
    headerLabel = t('activity.zoneMaxFromSettings', { value: maxHR });
  } else if (maxHR !== undefined && maxHrSource === FfiMaxHrSource.Default) {
    notes = [
      t('activity.zoneMaxDefault', { value: maxHR }),
      {
        text: t('activity.zoneMaxDefaultHint'),
        onPress: () => navigateTo('/athlete-thresholds'),
      },
    ];
  }

  return (
    <ZoneTimeCard
      blockId="hr-zones"
      title={t('activity.timeInHRZones')}
      headerLabel={headerLabel}
      zoneSeconds={hrZoneSeconds}
      leadsCard={leadsCard}
      notes={notes}
      zoneTotalLabel={(duration) => t('activity.hrZoneTotal', { duration })}
      bands={hrZones.map((band) => ({
        zone: band.zone,
        min: band.minBpm,
        max: band.maxBpm,
        seconds: band.seconds,
        share: band.share,
      }))}
      formatRange={formatHeartRateRange}
      chartName="Heart Rate Zones"
    />
  );
}

const styles = StyleSheet.create({
  placeholder: {
    minHeight: 100,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
