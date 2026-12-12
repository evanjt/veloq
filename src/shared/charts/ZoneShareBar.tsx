import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/app';
import { layout, zoneColour } from '@/theme';

/** One zone's slice of the bar. */
interface ZoneShare {
  /** The training zone, 1 to 7, which picks the segment's fill. */
  zone: number;
  /** The engine's whole-percent share of the time, which sets the segment's width. */
  share: number;
}

interface ZoneShareBarProps {
  bands: readonly ZoneShare[];
  testID?: string;
}

/** The bar's height in dp. */
const BAR_HEIGHT = 12;

/**
 * Time in each zone as one stacked bar, a segment per zone in its fill. Widths are the engine's
 * shares as they come, and a zone with no share draws no segment.
 */
export function ZoneShareBar({ bands, testID }: ZoneShareBarProps) {
  const { isDark } = useTheme();
  return (
    <View testID={testID} style={styles.bar}>
      {bands
        .filter((band) => band.share > 0)
        .map((band) => (
          <View
            key={band.zone}
            testID={testID != null ? `${testID}-segment-${band.zone}` : undefined}
            style={{
              flexGrow: band.share,
              flexShrink: 1,
              flexBasis: 0,
              backgroundColor: zoneColour(band.zone, isDark),
            }}
          />
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    height: BAR_HEIGHT,
    borderRadius: layout.borderRadiusXs,
    overflow: 'hidden',
  },
});
