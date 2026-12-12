import React from 'react';
import { useTranslation } from 'react-i18next';
import type { PowerZoneBand } from 'veloqrs';
import { formatPower, formatPowerRange } from '@/shared/format/format';
import { ZoneTimeCard } from './ZoneTimeCard';

interface PowerZonesChartProps {
  /** The bands in watts and the time in each, resolved by the engine from the activity's FTP */
  powerZones: PowerZoneBand[];
  /** The FTP the bands were drawn against */
  ftp?: number | null | undefined;
  /** The seconds the engine totals across the bands */
  powerZoneSeconds?: number | undefined;
  /** Whether this chart opens the card, so its header keeps the close control's room */
  leadsCard?: boolean | undefined;
}

export function PowerZonesChart({
  powerZones,
  ftp,
  powerZoneSeconds,
  leadsCard,
}: PowerZonesChartProps) {
  const { t } = useTranslation();

  return (
    <ZoneTimeCard
      blockId="power-zones"
      title={t('activity.timeInPowerZones')}
      headerLabel={ftp ? t('activity.ftp', { value: formatPower(ftp) }) : undefined}
      zoneSeconds={powerZoneSeconds}
      leadsCard={leadsCard}
      zoneTotalLabel={(duration) => t('activity.powerZoneTotal', { duration })}
      bands={powerZones.map((band) => ({
        zone: band.zone,
        min: band.minWatts,
        max: band.maxWatts,
        seconds: band.seconds,
        share: band.share,
      }))}
      formatRange={formatPowerRange}
      chartName="Power Zones"
    />
  );
}
