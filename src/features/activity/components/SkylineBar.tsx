import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiSkylineBasis, type FfiSkyline } from 'veloqrs';
import { skylineColours } from '@/features/activity/lib/skylineColours';
import { skylineSegmentHeight } from '@/features/activity/lib/skylineIntensity';
import { ZONE_STRIP_HEIGHT } from '@/features/activity/lib/cardLayout';
import { DEFAULT_ZONE_NAME_KEYS } from '@/shared/app/zoneNameKeys';
import { formatDurationHuman } from '@/shared/format/format';
import { ChartSurface, partsSummary, partsTable } from '@/shared/charts';
import { colors, darkColors, spacing, layout } from '@/theme';

interface SkylineBarProps {
  skyline: FfiSkyline;
  isDark: boolean;
  /** Height of the top zone's segments; lower zones stand shorter. */
  height?: number;
}

export const SkylineBar = React.memo(function SkylineBar({
  skyline,
  isDark,
  height = ZONE_STRIP_HEIGHT,
}: SkylineBarProps) {
  const { t } = useTranslation();
  // What a screen reader hears and the Show data sheet lists: the time in each zone.
  const reading = useMemo(() => {
    const basis = skyline.basis === FfiSkylineBasis.HeartRate ? 'hr' : 'power';
    const parts = skyline.zones.map(({ zone, seconds }) => {
      const key = DEFAULT_ZONE_NAME_KEYS[basis][zone - 1];
      return {
        label: key ? `Z${zone} ${t(key)}` : `Z${zone}`,
        value: formatDurationHuman(seconds),
      };
    });
    const title = basis === 'hr' ? t('activity.timeInHRZones') : t('activity.timeInPowerZones');
    return {
      summary: partsSummary(title, parts, t),
      table: partsTable(title, t('charts.column.zone'), t('charts.column.time'), parts),
    };
  }, [skyline, t]);

  if (skyline.intervals.length === 0) return null;

  const fills = skylineColours(skyline, isDark);
  const dividerColor = isDark ? darkColors.surface : colors.surface;

  return (
    <ChartSurface
      summary={reading.summary}
      table={reading.table}
      style={[styles.container, { height }]}
      showDataButton={false}
    >
      {skyline.intervals.map((interval, i) => {
        const prevZone = i > 0 ? skyline.intervals[i - 1].zone : interval.zone;
        const showDivider = i > 0 && prevZone !== interval.zone;
        return (
          <React.Fragment key={i}>
            {showDivider ? (
              <View style={[styles.divider, { backgroundColor: dividerColor }]} />
            ) : null}
            <View
              testID={`skyline-segment-${i}`}
              style={{
                flex: interval.seconds,
                height: skylineSegmentHeight(interval.zone, height),
                backgroundColor: fills[i],
              }}
            />
          </React.Fragment>
        );
      })}
    </ChartSurface>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginHorizontal: spacing.smPlus,
    borderRadius: layout.borderRadiusXs,
    overflow: 'hidden',
  },
  divider: {
    width: 1,
    alignSelf: 'stretch',
  },
});
