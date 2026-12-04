import React from 'react';
import { StyleSheet, View } from 'react-native';
import type {
  ActivityRecord,
  FfiActivityProvenance,
  FfiMaxHrSource,
  HrZoneBand,
  PowerZoneBand,
} from 'veloqrs';
import { SheetCardScroll, type CardScrollProps } from '@/features/routes';
import { Card, ComponentErrorBoundary, DeviceAttribution } from '@/shared/ui';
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
  /** The max heart rate the bands divide, and where it came from. */
  maxHR?: number | undefined;
  maxHrSource?: FfiMaxHrSource | undefined;
  provenance?: FfiActivityProvenance | null | undefined;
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
  maxHR,
  maxHrSource,
  provenance,
}: ActivityZonesContentProps) {
  return (
    <>
      {hrZones && hrZones.length > 0 ? (
        <View style={styles.card}>
          <Card variant="raised" padding="none">
            <View style={styles.chartBody}>
              <ComponentErrorBoundary part="hrZonesChart" debugName="HR Zones Chart">
                <HRZonesChart hrZones={hrZones} maxHR={maxHR} maxHrSource={maxHrSource} />
              </ComponentErrorBoundary>
            </View>
          </Card>
        </View>
      ) : null}
      {powerZones && powerZones.length > 0 ? (
        <View style={styles.card}>
          <Card variant="raised" padding="none">
            <View style={styles.chartBody}>
              <ComponentErrorBoundary part="powerZonesChart" debugName="Power Zones Chart">
                <PowerZonesChart powerZones={powerZones} ftp={activity.ftp} />
              </ComponentErrorBoundary>
            </View>
          </Card>
        </View>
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
        maxHR={detail?.maxHR}
        maxHrSource={detail?.maxHrSource}
        provenance={detail?.provenance}
      />
    </Scroll>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.sm },
  chartBody: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    minHeight: 180,
  },
  device: { alignItems: 'center', marginTop: spacing.lg, paddingVertical: spacing.sm },
});
