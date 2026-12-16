import React from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type {
  ActivityRecord,
  FfiSourceKind,
  FfiMaxHrSource,
  HrZoneBand,
  PowerZoneBand,
} from 'veloqrs';
import { SheetCardScroll, type CardScrollProps } from '@/features/routes';
import { ComponentErrorBoundary, Divider, DeviceAttribution } from '@/shared/ui';
import { MetaLine } from '@/shared/ui/Txt';
import { spacing } from '@/theme';
import { useActivity } from '../hooks';
import { useActivityDetailData } from '../hooks/useActivityDetailData';
import { ActivityGarminSwap } from './ActivityGarminSwap';
import { ActivityProvenanceLine } from './ActivityProvenance';
import { HRZonesChart } from './HRZonesChart';
import { PowerZonesChart } from './PowerZonesChart';

interface ActivityZonesContentProps {
  activity: ActivityRecord;
  activityId: string;
  /** The engine-resolved heart rate bands and time in each, from the detail screen read. */
  hrZones?: HrZoneBand[] | undefined;
  /** The engine-resolved power bands and time in each, from the detail screen read. */
  powerZones?: PowerZoneBand[] | undefined;
  /** The seconds the engine totals across each set of bands. */
  hrZoneSeconds?: number | undefined;
  powerZoneSeconds?: number | undefined;
  /** The max heart rate the bands divide, and where it came from. */
  maxHR?: number | undefined;
  maxHrSource?: FfiMaxHrSource | undefined;
  provenance?: FfiSourceKind | null | undefined;
  /** Whether Veloq worked out the time in each zone, from the detail screen read. */
  zonesComputedHere?: boolean | undefined;
}

/**
 * Both zone charts of an activity, then the device it was recorded on, where its data was filled
 * from, and the Garmin file swap. The device, provenance and swap close this card, and the charts
 * tab shows them only for an activity with no zones.
 */
export function ActivityZonesContent({
  activity,
  activityId,
  hrZones,
  powerZones,
  hrZoneSeconds,
  powerZoneSeconds,
  maxHR,
  maxHrSource,
  provenance,
  zonesComputedHere = false,
}: ActivityZonesContentProps) {
  const { t } = useTranslation();
  const hasZones = (hrZones?.length ?? 0) > 0 || (powerZones?.length ?? 0) > 0;
  return (
    <>
      {hrZones && hrZones.length > 0 ? (
        <View style={styles.chart}>
          <ComponentErrorBoundary part="hrZonesChart" debugName="HR Zones Chart">
            <HRZonesChart
              hrZones={hrZones}
              maxHR={maxHR}
              maxHrSource={maxHrSource}
              hrZoneSeconds={hrZoneSeconds}
              leadsCard
            />
          </ComponentErrorBoundary>
        </View>
      ) : null}
      {hrZones && hrZones.length > 0 && powerZones && powerZones.length > 0 ? (
        <Divider space="lg" />
      ) : null}
      {powerZones && powerZones.length > 0 ? (
        <View style={styles.chart}>
          <ComponentErrorBoundary part="powerZonesChart" debugName="Power Zones Chart">
            <PowerZonesChart
              powerZones={powerZones}
              ftp={activity.ftp}
              powerZoneSeconds={powerZoneSeconds}
              leadsCard={!(hrZones && hrZones.length > 0)}
            />
          </ComponentErrorBoundary>
        </View>
      ) : null}
      {zonesComputedHere && hasZones ? (
        <MetaLine testID="zones-computed-here" style={styles.computedHere}>
          {t('activity.provenance.veloqNumbers')}
        </MetaLine>
      ) : null}
      {activity.deviceName ? (
        <View style={styles.device}>
          <DeviceAttribution deviceName={activity.deviceName} />
        </View>
      ) : null}
      <ActivityProvenanceLine provenance={provenance} />
      <ActivityGarminSwap activityId={activityId} />
    </>
  );
}

interface ActivityZonesCardProps {
  /** The activity's id. */
  id: string;
  /** The scroll the body sits in: the sheet's, unless the route passes its screen's. */
  Scroll?: React.ComponentType<CardScrollProps>;
}

/** An activity's zones, read from the same detail read as the card it opened from. */
export function ActivityZonesCard({ id, Scroll = SheetCardScroll }: ActivityZonesCardProps) {
  const { data: activity } = useActivity(id);
  const { data: detail } = useActivityDetailData(id);
  if (!activity) return null;
  return (
    <Scroll>
      <ActivityZonesContent
        activity={activity}
        activityId={id}
        hrZones={detail?.hrZones}
        powerZones={detail?.powerZones}
        hrZoneSeconds={detail?.hrZoneSeconds}
        powerZoneSeconds={detail?.powerZoneSeconds}
        maxHR={detail?.maxHR}
        maxHrSource={detail?.maxHrSource}
        provenance={detail?.provenance}
        zonesComputedHere={detail?.zonesComputedHere}
      />
    </Scroll>
  );
}

const styles = StyleSheet.create({
  chart: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    minHeight: 180,
  },
  computedHere: { alignSelf: 'center', marginTop: spacing.sm },
  device: { alignItems: 'center', marginTop: spacing.lg, paddingVertical: spacing.sm },
});
